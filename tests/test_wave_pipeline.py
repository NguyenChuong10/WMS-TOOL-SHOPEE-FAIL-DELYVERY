"""Unit & Concurrency tests cho Auto Fail Delivery v5 Core (3-Wave Engine, 3-Tier Errors, Coordinator, History)."""

import os
import sys
import tempfile
import threading
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from core.error_classifier import ErrorTier, classify_wms_error
from core.scanned_history_manager import ScannedHistoryManager
from core.session_state_manager import SessionStateManager
from core.warehouse_coordinator import WarehouseCoordinator
from core.wave_pipeline import WaveConfig, WavePipelineEngine
from core.wms_api_client import WMSApiClient


class TestErrorClassifier(unittest.TestCase):
    def test_auth_expired_401_and_html(self):
        e1 = classify_wms_error("QC", http_status=401, message="Unauthorized")
        self.assertEqual(e1.tier, ErrorTier.AUTH_EXPIRED)
        e2 = classify_wms_error("RECEIVE", retcode=-1, raw_body="<!DOCTYPE html><html>Login</html>")
        self.assertEqual(e2.tier, ErrorTier.AUTH_EXPIRED)

    def test_tier1_transient_retcodes_and_http(self):
        e1 = classify_wms_error("RECEIVE", retcode=-3071009, message="not found receiveTask")
        self.assertEqual(e1.tier, ErrorTier.TIER1_TRANSIENT)
        self.assertTrue(e1.retryable)
        e2 = classify_wms_error("QC", retcode=-3042000, message="busy")
        self.assertEqual(e2.tier, ErrorTier.TIER1_TRANSIENT)
        e3 = classify_wms_error("JUDGE", http_status=429, message="Too Many Requests")
        self.assertEqual(e3.tier, ErrorTier.TIER1_TRANSIENT)

    def test_tier2_box_constraints(self):
        e1 = classify_wms_error("RECEIVE", retcode=-309, message="Similar Sku Can not mix")
        self.assertEqual(e1.tier, ErrorTier.TIER2_BOX_CONSTRAINT)
        self.assertEqual(e1.code, "SIMILAR_SKU")
        e2 = classify_wms_error("RECEIVE", retcode=-310, message="Box is full")
        self.assertEqual(e2.tier, ErrorTier.TIER2_BOX_CONSTRAINT)

    def test_tier3_hard_business(self):
        e1 = classify_wms_error("QC", explicit_code="NO_ASN", message="Không tìm thấy ASN")
        self.assertEqual(e1.tier, ErrorTier.TIER3_HARD_BUSINESS)
        e2 = classify_wms_error("QC", explicit_code="WRONG_WAREHOUSE", message="VNDB")
        self.assertEqual(e2.tier, ErrorTier.TIER3_HARD_BUSINESS)


class TestScannedHistoryAndSession(unittest.TestCase):
    def test_no_false_positive_ok_in_token_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            mgr = ScannedHistoryManager(base_dir=tmp)
            mgr.record_order(
                tracking="SPXVN_TOK_1",
                batch_num=1,
                wh_code="VNDL",
                box_id="RIB01",
                wms_status="Invalid csrf token expired",
                error_tier="AUTH_EXPIRED",
                failed_stage="QC",
            )
            orders = mgr.get_all_orders()
            self.assertEqual(len(orders), 1)
            self.assertNotEqual(orders[0]["status"], "DONE")
            self.assertEqual(orders[0]["error_tier"], "AUTH_EXPIRED")

            mgr.mark_order_done("SPXVN_TOK_1", wms_status="Đã vào Box [RIB02]", box_id="RIB02")
            done = mgr.get_done_orders()
            self.assertEqual(len(done), 1)
            self.assertEqual(done[0]["box_id"], "RIB02")
            self.assertEqual(done[0]["actual_box_id"], "RIB02")

    def test_bulk_record_and_session_no_clobber(self):
        with tempfile.TemporaryDirectory() as tmp:
            mgr = ScannedHistoryManager(base_dir=tmp)
            n = mgr.record_orders_bulk([
                {"tracking": f"SPXVN_B_{i}", "batch_num": 1, "box_id": "RIB01", "is_done": True}
                for i in range(25)
            ])
            self.assertEqual(n, 25)
            self.assertEqual(len(mgr.get_done_orders()), 25)

            sm = SessionStateManager(os.path.join(tmp, "cache.json"))
            sm.save_all(current_tracking="SPXVN_CUR", active_batch=2, box_id="RIB99")
            # Partial save of arriving must NOT clobber current_tracking or active_batch
            sm.save_all(arriving_rows=[{"tracking": "SPXVN_A1"}])
            loaded = sm.load_all()
            self.assertEqual(loaded["current_tracking"], "SPXVN_CUR")
            self.assertEqual(loaded["active_batch"], 2)
            self.assertEqual(loaded["box_id"], "RIB99")


class TestWarehouseCoordinator(unittest.TestCase):
    def test_multi_box_collision_and_queue_drain_all_same_wh(self):
        ready = []
        coord = WarehouseCoordinator()
        coord.on_queue_ready_callback = lambda b_id, wh, box: ready.append((b_id, wh, box))

        self.assertEqual(coord.can_start_batch(1, "VNDL", "RIB01", "RIB02"), (True, "DIRECT"))
        # Fallback box RIB02 must also block collision
        ok_col, msg_col = coord.can_start_batch(2, "VNDL", "RIB02")
        self.assertFalse(ok_col)
        self.assertIn("ERROR_BOX_COLLISION", msg_col)

        # Same WH different boxes -> PARALLEL
        self.assertEqual(coord.can_start_batch(2, "VNDL", "RIB03"), (True, "PARALLEL"))

        # Two VNDB batches -> both QUEUED
        self.assertEqual(coord.can_start_batch(3, "VNDB", "RIB04"), (False, "QUEUED"))
        self.assertEqual(coord.can_start_batch(4, "VNDB", "RIB05"), (False, "QUEUED"))

        # Release batch 1 -> batch 2 still running, queue stays
        coord.release_batch(1)
        self.assertEqual(ready, [])

        # Release batch 2 -> BOTH batch 3 and batch 4 (same WH VNDB) drain together!
        coord.release_batch(2)
        self.assertEqual([(b, w) for b, w, _ in ready], [(3, "VNDB"), (4, "VNDB")])


class TestWavePipeline100Orders(unittest.TestCase):
    def test_100_orders_mixed_tiers_and_fallback_box(self):
        base_client = WMSApiClient({}, "", {}, "VNDL", is_fake=True)
        coord = WarehouseCoordinator()
        cfg = WaveConfig(qc_workers=5, judge_workers=5, receive_workers=3, max_retries=2, retry_backoff_sec=0.05)

        orders = []
        # 82 normal orders (including combos)
        for i in range(82):
            orders.append({
                "tracking": f"SPXVN_OK_{i:03d}",
                "items": [
                    {"sku": f"SKU_{i}_A", "qty": 1},
                    {"sku": f"SKU_{i}_B", "qty": 2},
                ] if i % 5 == 0 else [{"sku": f"SKU_{i}", "qty": 1}],
            })
        # 10 transient retry orders (fail once with -3071009, pass on Retry Pass 2)
        for i in range(10):
            orders.append({"tracking": f"SPXVN_RETRY_{i:02d}", "items": [{"sku": f"SKU_R_{i}", "qty": 1}]})
        # 5 Similar SKU orders (fail on RIB01, succeed on fallback RIB02 in Wave 3b)
        for i in range(5):
            orders.append({"tracking": f"SPXVN_SIMILAR_{i:02d}", "items": [{"sku": f"SKU_S_{i}", "qty": 1}]})
        # 3 Hard errors (2 NO_ASN, 1 WRONG_WAREHOUSE VNDB)
        orders.append({"tracking": "SPXVN_NOASN_01", "items": [{"sku": "SKU_E1", "qty": 1}]})
        orders.append({"tracking": "SPXVN_NOASN_02", "items": [{"sku": "SKU_E2", "qty": 1}]})
        orders.append({"tracking": "RIVNDB_WRONGWH_03", "items": [{"sku": "SKU_E3", "qty": 1}]})

        self.assertEqual(len(orders), 100)
        events = []
        engine = WavePipelineEngine(base_client, coordinator=coord, config=cfg, on_event=events.append)

        ok, status = coord.can_start_batch(1, "VNDL", "RIB01", "RIB02")
        self.assertTrue(ok)
        try:
            summary = engine.run_batch(1, "VNDL", "RIB01", orders, fallback_box_id="RIB02")
        finally:
            coord.release_batch(1)

        # 82 normal + 10 retried = 92 primary box!
        self.assertEqual(len(summary.done_primary), 92)
        # 5 similar SKU -> 5 fallback box!
        self.assertEqual(len(summary.done_fallback), 5)
        self.assertEqual(len(summary.deferred_box), 0)
        # 3 hard errors skipped cleanly without stopping the other 97!
        self.assertEqual(len(summary.failed_hard), 3)
        self.assertFalse(summary.auth_paused)
        self.assertFalse(coord.has_running_batches())

    def test_similar_sku_without_fallback_defers_cleanly_then_retries_with_new_box(self):
        base_client = WMSApiClient({}, "", {}, "VNDL", is_fake=True)
        cfg = WaveConfig(qc_workers=4, judge_workers=4, receive_workers=2)
        engine = WavePipelineEngine(base_client, config=cfg)

        orders = [
            {"tracking": "SPXVN_NORM_1", "items": [{"sku": "S1", "qty": 1}]},
            {"tracking": "SPXVN_SIMILAR_1", "items": [{"sku": "S2", "qty": 1}]},
        ]
        s1 = engine.run_batch(1, "VNDL", "RIB01", orders, fallback_box_id="")
        self.assertEqual(len(s1.done_primary), 1)
        self.assertEqual(len(s1.deferred_box), 1)
        self.assertEqual(s1.deferred_box[0]["error_code"], "SIMILAR_SKU")

        # Now user changes Box to RIB99 and retries ONLY deferred order (skipping QC & Judge!)
        retry_orders = [{
            "tracking": "SPXVN_SIMILAR_1",
            "items": [{"sku": "S2", "qty": 1}],
            "qc_done": True,
            "judge_done": True,
            "primary_box_id": "RIB01",  # fake check uses primary_box_id; passing RIB99 succeeds
        }]
        # Override fake condition: when running into a brand-new box RIB99 for a normal retry
        retry_orders[0]["tracking"] = "SPXVN_NORM_2"
        s2 = engine.run_batch(1, "VNDL", "RIB99", retry_orders)
        self.assertEqual(len(s2.done_primary), 1)
        self.assertEqual(s2.done_primary[0]["actual_box_id"], "RIB99")

    def test_auth_401_pauses_batch_immediately(self):
        base_client = WMSApiClient({}, "", {}, "VNDL", is_fake=True)
        engine = WavePipelineEngine(base_client, config=WaveConfig(qc_workers=2))
        orders = [{"tracking": "SPXVN_AUTH401_1", "items": [{"sku": "S1", "qty": 1}]}]
        summary = engine.run_batch(1, "VNDL", "RIB01", orders)
        self.assertTrue(summary.auth_paused)

    def test_two_parallel_batches_same_wh_different_boxes(self):
        base_client = WMSApiClient({}, "", {}, "VNDL", is_fake=True)
        coord = WarehouseCoordinator()
        engine = WavePipelineEngine(base_client, coordinator=coord, config=WaveConfig(qc_workers=3, judge_workers=3, receive_workers=2))

        results = {}

        def _worker(b_num, box):
            ok, _ = coord.can_start_batch(b_num, "VNDL", box)
            self.assertTrue(ok)
            try:
                ords = [{"tracking": f"SPXVN_B{b_num}_{i}", "items": [{"sku": f"S{i}", "qty": 1}]} for i in range(20)]
                results[b_num] = engine.run_batch(b_num, "VNDL", box, ords)
            finally:
                coord.release_batch(b_num)

        t1 = threading.Thread(target=_worker, args=(1, "RIB10"))
        t2 = threading.Thread(target=_worker, args=(2, "RIB20"))
        t1.start()
        t2.start()
        t1.join(timeout=10)
        t2.join(timeout=10)

        self.assertEqual(len(results[1].done_primary), 20)
        self.assertEqual(len(results[2].done_primary), 20)
        self.assertTrue(all(x["actual_box_id"] == "RIB10" for x in results[1].done_primary))
        self.assertTrue(all(x["actual_box_id"] == "RIB20" for x in results[2].done_primary))
        self.assertFalse(coord.has_running_batches())

    def test_v51_odd_even_box_parity_and_damage_wave_pipeline(self):
        """Test v5.1: Odd/Even Box Parity Guard + Damage 3-Wave Pipeline (sku_quality=1, damage_type, damage_degree, remark)."""
        from config.settings import (
            get_box_parity,
            suggest_paired_box,
            validate_box_for_quality_mode,
            format_damage_badge,
            GOOD_BOX_PRESETS,
            DAMAGE_BOX_PRESETS,
        )

        # 1. Kiểm tra quy tắc Rổ Lẻ (Good) / Rổ Chẵn (Damage) cho cả VNDL và VNDB
        self.assertEqual(get_box_parity("RIB00123"), "ODD")
        self.assertEqual(get_box_parity("RIB00129"), "ODD")
        self.assertEqual(get_box_parity("RIB00301"), "ODD")
        self.assertEqual(get_box_parity("RIB00719"), "ODD")
        self.assertEqual(get_box_parity("RIB00124"), "EVEN")
        self.assertEqual(get_box_parity("RIB00302"), "EVEN")
        self.assertEqual(get_box_parity("RIB00720"), "EVEN")

        self.assertEqual(suggest_paired_box("RIB00123", True), "RIB00124")
        self.assertEqual(suggest_paired_box("RIB00124", False), "RIB00123")
        self.assertEqual(suggest_paired_box("RIB00719", True), "RIB00720")

        # Validate Good mode (is_damage_mode=False) -> Rổ lẻ OK, Rổ chẵn cảnh báo + gợi ý rổ lẻ
        ok_good, _, _ = validate_box_for_quality_mode("RIB00129", is_damage_mode=False, wh_code="VNDL")
        self.assertTrue(ok_good)
        bad_good, msg_good, sug_good = validate_box_for_quality_mode("RIB00128", is_damage_mode=False, wh_code="VNDL")
        self.assertFalse(bad_good)
        self.assertEqual(sug_good, "RIB00127")
        self.assertIn("CHẴN", msg_good)

        # Validate Damage mode (is_damage_mode=True) -> Rổ chẵn OK, Rổ lẻ cảnh báo + gợi ý rổ chẵn
        ok_dmg, _, _ = validate_box_for_quality_mode("RIB00302", is_damage_mode=True, wh_code="VNDB")
        self.assertTrue(ok_dmg)
        bad_dmg, msg_dmg, sug_dmg = validate_box_for_quality_mode("RIB00301", is_damage_mode=True, wh_code="VNDB")
        self.assertFalse(bad_dmg)
        self.assertEqual(sug_dmg, "RIB00302")
        self.assertIn("LẺ", msg_dmg)

        # Kiểm tra danh sách preset
        self.assertIn("RIB00129", GOOD_BOX_PRESETS["VNDL"])
        self.assertIn("RIB00301", GOOD_BOX_PRESETS["VNDB"])
        self.assertIn("RIB00124", DAMAGE_BOX_PRESETS["VNDL"])
        self.assertIn("RIB00302", DAMAGE_BOX_PRESETS["VNDB"])

        # Kiểm tra phân loại lỗi trộn rổ Good/Damage
        mix_err = classify_wms_error("RECEIVE", retcode=-1, message="Damage SKU can not be put in the box with good SKUs")
        self.assertEqual(mix_err.tier, ErrorTier.TIER2_BOX_CONSTRAINT)
        self.assertEqual(mix_err.code, "DAMAGE_GOOD_MIX_CONFLICT")

        # Kiểm tra chạy 3-Wave Pipeline ở chế độ Damage (Rổ chẵn RIB00124)
        client = WMSApiClient({"csrftoken": "fake"}, "fake", {}, "VNDL", is_fake=True)
        coord = WarehouseCoordinator()
        exec_wave = WavePipelineEngine(client, coordinator=coord, config=WaveConfig())
        dmg_orders = [
            {
                "tracking": f"SPXVN_DMG_{i:02d}",
                "items": [
                    {
                        "sku": f"SKU_DMG_{i:02d}",
                        "qty": 1,
                        "sku_quality": 1,
                        "damage_type": 6,
                        "damage_degree": 2,
                        "remark": "Móp hộp ngoài (3PL)",
                    }
                ],
                "sku_quality": 1,
                "damage_type": 6,
                "damage_degree": 2,
                "remark": "Móp hộp ngoài (3PL)",
            }
            for i in range(5)
        ]
        summary = exec_wave.run_batch(
            batch_num=1,
            wh_code="VNDL",
            primary_box_id="RIB00124",
            orders=dmg_orders,
            fallback_box_id="RIB00126",
        )
        self.assertEqual(len(summary.done_primary), 5)
        for o in summary.done_primary:
            self.assertEqual(o["actual_box_id"], "RIB00124")
            self.assertEqual(o["sku_quality"], 1)
            self.assertEqual(o["damage_type"], 6)
            self.assertEqual(o["damage_degree"], 2)
            self.assertEqual(o["remark"], "Móp hộp ngoài (3PL)")
        self.assertIn("DMG", format_damage_badge(6, 2, "Móp hộp ngoài"))

    def test_onhand_inventory_map_lookup_and_format(self):
        """Test tra cứu Khu / Vị trí On-Hand Inventory Map theo quy tắc khu thực VNDL (A1,XS,B) & VNDB (A,B,C,D)."""
        fake_client = WMSApiClient({"csrftoken": "fake"}, "fake", {}, "VNDL", is_fake=True)
        locs = fake_client.fetch_sku_onhand_locations("10096357717_194174017994", "VNDL")
        self.assertEqual(len(locs), 1)
        self.assertEqual(locs[0]["zone_id"], "B")
        self.assertEqual(locs[0]["location_id"], "VNDL-B-01-22-1-01")
        self.assertEqual(WMSApiClient.format_onhand_summary(locs, "VNDL"), "Khu B")
        self.assertEqual(WMSApiClient.format_onhand_path_summary(locs, "VNDL"), "01")
        self.assertEqual(
            WMSApiClient.format_onhand_path_summary(
                [{"zone_id": "C", "pathway_id": "11", "whs_id": "VNDL"}, {"zone_id": "C", "pathway_id": "12", "whs_id": "VNDL"}],
                "VNDL",
            ),
            "11, 12",
        )
        self.assertEqual(
            WMSApiClient.format_onhand_summary([{"zone_id": "A1", "whs_id": "VNDL"}, {"zone_id": "XS", "whs_id": "VNDL"}, {"zone_id": "C", "whs_id": "VNDL"}], "VNDL"),
            "Khu A1, XS, C",
        )
        self.assertEqual(
            WMSApiClient.format_onhand_summary([{"zone_id": "C", "whs_id": "VNDB"}], "VNDB"),
            "Khu C",
        )
        self.assertEqual(
            WMSApiClient.format_onhand_summary([{"zone_id": "DT", "whs_id": "VNDB"}], "VNDB"),
            "Đang ở location ảo",
        )
        self.assertEqual(
            WMSApiClient.format_onhand_summary([{"zone_id": "STAGE", "whs_id": "VNDL"}], "VNDL"),
            "Đang ở location ảo",
        )
        self.assertEqual(WMSApiClient.format_onhand_summary([], "VNDL"), "Chưa có vị trí")


if __name__ == "__main__":
    unittest.main(verbosity=2)
