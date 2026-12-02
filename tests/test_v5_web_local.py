import os
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import AsyncMock, patch

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)


class TestV5WebFastAPILocal(unittest.TestCase):
    """Kiểm thử toàn diện Web Local Backend (FastAPI): Routes, Bulk History, Mock 3-Tier APIs & Live Uvicorn."""

    def test_web_routes_bulk_history_and_demo_3tier_mocks(self):
        from fastapi.testclient import TestClient
        from core.scanned_history_manager import ScannedHistoryManager
        import web.app as web_app

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_hist = ScannedHistoryManager(tmpdir)
            with patch.object(web_app, "history_mgr", tmp_hist), \
                 patch.object(web_app, "forward_to_real_wms", new=AsyncMock(return_value=None)):
                client = TestClient(web_app.app)

                # 1. Core HTML pages & cached bookmarklet bundle
                r_root = client.get("/")
                self.assertEqual(r_root.status_code, 200)
                r_hub = client.get("/hub")
                self.assertEqual(r_hub.status_code, 200)
                r_preview = client.get("/preview")
                self.assertEqual(r_preview.status_code, 200)
                r_js = client.get("/static/autofd_bookmarklet.js")
                self.assertEqual(r_js.status_code, 200)
                self.assertIn("AFD_ERROR_TIER", r_js.text)
                self.assertIn("runBatchWms", r_js.text)
                self.assertIn("afd-modal-batch-summary", r_js.text)
                self.assertIn("QC-Judge-Receive (Damage)", r_js.text)
                self.assertIn("validateBoxForQualityMode", r_js.text)

                # 2. Bulk Scanned History + ?light=1 + full
                bulk_payload = {
                    "records": [
                        {
                            "tracking": "SPXVN_OK_01",
                            "batch_num": 1,
                            "wh_code": "VNDL",
                            "box_id": "RIB00123",
                            "actual_box_id": "RIB00123",
                            "is_done": True,
                            "status": "DONE",
                            "wms_status": "✅ Box [RIB00123]",
                            "skus": [{"sku": "SKU_1", "return_qty": 1, "receive_qty": 1}],
                        },
                        {
                            "tracking": "SPXVN_SIMILAR_01",
                            "batch_num": 1,
                            "wh_code": "VNDL",
                            "box_id": "RIB00123",
                            "is_done": False,
                            "status": "BOX_CONFLICT",
                            "wms_status": "🟠 Trùng Similar SKU",
                            "error_tier": "TIER2_BOX_CONSTRAINT",
                            "failed_stage": "RECEIVE",
                            "error_detail": "Similar Sku Can not mix",
                            "skus": [{"sku": "SKU_2", "return_qty": 1, "receive_qty": 1}],
                        },
                        {
                            "tracking": "SPXVN_NOASN_01",
                            "batch_num": 1,
                            "wh_code": "VNDL",
                            "box_id": "RIB00123",
                            "is_done": False,
                            "status": "FAILED",
                            "wms_status": "🔴 Không tìm thấy ASN",
                            "error_tier": "TIER3_HARD_BUSINESS",
                            "failed_stage": "QC",
                            "error_detail": "cannot find any inbound orders",
                            "skus": [{"sku": "SKU_3", "return_qty": 1, "receive_qty": 1}],
                        },
                    ]
                }
                r_bulk = client.post("/api/scanned_history/bulk_record", json=bulk_payload)
                self.assertEqual(r_bulk.status_code, 200)
                self.assertEqual(r_bulk.json().get("updated"), 3)

                r_light = client.get("/api/scanned_history?light=1")
                self.assertEqual(r_light.status_code, 200)
                ldata = r_light.json()
                self.assertEqual(ldata["done"], 1)
                self.assertEqual(ldata["failed"], 2)
                self.assertNotIn("all_orders", ldata)

                r_full = client.get("/api/scanned_history")
                self.assertEqual(r_full.status_code, 200)
                fdata = r_full.json()
                self.assertEqual(len(fdata["failed_orders"]), 2)
                self.assertEqual(len(fdata["done_orders"]), 1)

                # 3. Demo 3-Tier Mock APIs (NOASN -> Tier 3, RETRY -> Tier 1 then OK, SIMILAR -> Tier 2 then Fallback OK)
                r_noasn = client.post("/api/apps/process/returninbound/riqc/scan_sheet_id", json={"sheet_id": "SPXVN_NOASN_99"})
                self.assertEqual(r_noasn.status_code, 200)
                self.assertNotEqual(r_noasn.json()["retcode"], 0)

                retry_id = f"RIVNDL_RETRY_TEST_{int(time.time() * 1000)}"
                r_ret1 = client.post("/api/apps/process/returninbound/receiving/select_receiving_asn", json={"inbound_id": retry_id})
                self.assertEqual(r_ret1.json()["retcode"], -3071009)
                r_ret2 = client.post("/api/apps/process/returninbound/receiving/select_receiving_asn", json={"inbound_id": retry_id})
                self.assertEqual(r_ret2.json()["retcode"], 0)

                r_sim_pri = client.post(
                    "/api/apps/process/returninbound/receiving/save_received_item",
                    json={"inbound_id": "RIVNDL_SIMILAR_1001", "device_id": "RIB00123"},
                )
                self.assertNotEqual(r_sim_pri.json()["retcode"], 0)
                self.assertIn("Similar", r_sim_pri.json()["message"])

                r_sim_fb = client.post(
                    "/api/apps/process/returninbound/receiving/save_received_item",
                    json={"inbound_id": "RIVNDL_SIMILAR_1001", "device_id": "RIB03309"},
                )
                self.assertEqual(r_sim_fb.json()["retcode"], 0)

                # 4. v5.1 Damage QC Mock Validation (sku_quality=1 requires damage_type > 0 and damage_degree > 0)
                r_dmg_missing_deg = client.post(
                    "/api/apps/process/returninbound/riqc/save_qc_batch",
                    json={"task_id": "QC123", "sku_id": "SKU1", "batch_qty": 1, "sku_quality": 1, "damage_type": 6, "damage_degree": 0},
                )
                self.assertNotEqual(r_dmg_missing_deg.json()["retcode"], 0)
                self.assertIn("Damage degree is required", r_dmg_missing_deg.json()["message"])

                r_dmg_ok = client.post(
                    "/api/apps/process/returninbound/riqc/save_qc_batch",
                    json={"task_id": "QC123", "sku_id": "SKU1", "batch_qty": 1, "sku_quality": 1, "damage_type": 6, "damage_degree": 1, "remark": "Móp hộp ngoài"},
                )
                self.assertEqual(r_dmg_ok.json()["retcode"], 0)

    def test_live_uvicorn_http_server_probe(self):
        import requests
        import uvicorn
        import web.app as web_app

        cfg = uvicorn.Config(web_app.app, host="127.0.0.1", port=18005, log_level="warning")
        srv = uvicorn.Server(cfg)
        t = threading.Thread(target=srv.run, daemon=True)
        t.start()
        try:
            for _ in range(50):
                if srv.started:
                    break
                time.sleep(0.1)
            self.assertTrue(srv.started, "Live Uvicorn server must start on 127.0.0.1:18005")

            r_root = requests.get("http://127.0.0.1:18005/", timeout=5)
            self.assertEqual(r_root.status_code, 200)
            r_prev = requests.get("http://127.0.0.1:18005/preview", timeout=5)
            self.assertEqual(r_prev.status_code, 200)
            r_js = requests.get("http://127.0.0.1:18005/static/autofd_bookmarklet.js", timeout=5)
            self.assertEqual(r_js.status_code, 200)
            self.assertGreater(len(r_js.text), 400000)
        finally:
            srv.should_exit = True
            t.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
