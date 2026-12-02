import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import AsyncMock, patch

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)


class TestV5PySideDesktopE2E(unittest.TestCase):
    """End-to-end headless test cho Desktop PySide6 (ModernWMSApp) v5 Turbo."""

    def test_pyside_turbo_pipeline_filter_split_and_save(self):
        os.environ["QT_QPA_PLATFORM"] = "offscreen"
        from PySide6.QtWidgets import QApplication
        from core.session_state_manager import SessionStateManager
        from core.scanned_history_manager import ScannedHistoryManager
        from desktop.pyside_app import ModernWMSApp

        app = QApplication.instance() or QApplication([])
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_session = os.path.join(tmpdir, "session_cache.json")
            tmp_cfg = os.path.join(tmpdir, "config.json")
            with patch("desktop.pyside_app.SESSION_CACHE_PATH", tmp_session), \
                 patch("desktop.pyside_app.CONFIG_PATH", tmp_cfg), \
                 patch("desktop.pyside_app.save_config_patch"):
                w = ModernWMSApp()
            try:
                # Cách ly cache & history sang thư mục tạm để không chạm dữ liệu thật
                w.state_mgr = SessionStateManager(tmp_session)
                w.history_mgr = ScannedHistoryManager(tmpdir)
                w.is_fake_mode = True
                w.ent_box.setReadOnly(False)
                w.ent_box.setText("RIB00123")
                w.ent_fallback_box.setText("RIB03309")
                w.chk_auto_fallback.setChecked(True)

                batch = w.get_active_batch()
                batch.is_box_locked = False
                batch.order_rows.clear()
                batch.scanned_trackings.clear()
                batch.error_trackings.clear()

                demo_orders = [
                    ("SPXVN_OK_01", "SKU_OK_01"),
                    ("SPXVN_RETRY_01", "SKU_RETRY_01"),
                    ("SPXVN_SIMILAR_01", "SKU_SIM_01"),
                    ("SPXVN_NOASN_01", "SKU_NOASN_01"),
                ]
                for trk, sku in demo_orders:
                    batch.scanned_trackings.add(trk)
                    batch.order_rows.append({
                        "tracking": trk,
                        "sku": sku,
                        "item_name": f"Demo {sku}",
                        "return_qty": 1,
                        "receive_qty": 1,
                        "check": "Đủ ✓",
                        "wms_status": "",
                        "is_combo": False,
                        "barcodes": [],
                    })
                w._refresh_qc_table(save_state=False)

                # Chặn modal blocking khi chạy headless (tự động kiểm tra summary object)
                summary_called = []
                with patch.object(w, "_show_batch_summary_dialog", side_effect=lambda b: summary_called.append(b.last_summary)):
                    with patch("desktop.pyside_app.SoundService.beep_physical_alert"), \
                         patch("desktop.pyside_app.SoundService.beep_success"), \
                         patch("desktop.pyside_app.SoundService.beep_error"), \
                         patch("desktop.pyside_app.save_config_patch"):
                        w._start_wms_thread()
                        deadline = time.time() + 15.0
                        while time.time() < deadline:
                            app.processEvents()
                            if not batch.is_running and batch.last_summary is not None:
                                break
                            time.sleep(0.05)

                self.assertFalse(batch.is_running, "PySide6 batch should finish within timeout")
                self.assertIsNotNone(batch.last_summary, "Summary must be populated on batch_done")
                sm = batch.last_summary
                self.assertEqual(sm["done_primary_count"], 2, f"Expected OK+RETRY in primary box, got {sm}")
                self.assertEqual(sm["done_fallback_count"], 1, f"Expected SIMILAR in fallback box, got {sm}")
                self.assertEqual(sm["failed_hard_count"], 1, f"Expected NOASN as hard fail, got {sm}")
                self.assertEqual(len(summary_called), 1)

                # Kiểm tra bộ lọc Filter Pills
                w._set_batch_filter("ok")
                self.assertEqual(w.tbl_qc.rowCount(), 2)
                w._set_batch_filter("fallback")
                self.assertEqual(w.tbl_qc.rowCount(), 1)
                w._set_batch_filter("error")
                self.assertEqual(w.tbl_qc.rowCount(), 1)
                w._set_batch_filter("all")
                self.assertEqual(w.tbl_qc.rowCount(), 4)

                # Kiểm tra Tách lỗi sang Lô mới
                w._split_failed_orders_to_new_batch(batch)
                self.assertEqual(len(w.batches), 2)
                new_b = w.get_active_batch()
                self.assertEqual(len(new_b.order_rows), 1)
                self.assertEqual(new_b.order_rows[0]["tracking"], "SPXVN_NOASN_01")
                self.assertEqual(len(batch.order_rows), 3)

                # Kiểm tra Bulk History đã ghi đủ 4 đơn (3 DONE, 1 FAILED)
                self.assertEqual(len(w.history_mgr.get_done_orders()), 3)
                self.assertGreaterEqual(len(w.history_mgr.get_failed_orders()), 1)

                # Kiểm tra _auto_save_state tạo JSON sạch
                w._auto_save_state()
                with open(os.path.join(tmpdir, "session_cache.json"), "r", encoding="utf-8") as f:
                    saved = json.load(f)
                self.assertEqual(len(saved.get("qc", {}).get("batch_states", [])), 2)

                # Kiểm tra v5.1: Chuyển sang trang riêng QC-Judge-Receive (Damage)
                w._on_main_tab_changed(2)
                self.assertEqual(w._qc_page_mode, "DAMAGE")
                dmg_batch = w.get_active_batch()
                self.assertEqual(dmg_batch.quality_mode, "DAMAGE")
                self.assertFalse(w.frm_damage_bar.isHidden())
            finally:
                w.close()


class TestV5CustomTkinterDesktopE2E(unittest.TestCase):
    """End-to-end test cho Desktop CustomTkinter (ShopeeWMSApp) v5 Turbo."""

    def test_ctk_turbo_pipeline_and_json_save(self):
        import customtkinter as ctk
        from core.session_state_manager import SessionStateManager
        from core.scanned_history_manager import ScannedHistoryManager
        from desktop.ctk_app import ShopeeWMSApp

        root = ctk.CTk()
        root.withdraw()
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_session = os.path.join(tmpdir, "session_cache.json")
            tmp_cfg = os.path.join(tmpdir, "config.json")
            with patch("desktop.ctk_app.SESSION_CACHE_PATH", tmp_session), \
                 patch("desktop.ctk_app.CONFIG_PATH", tmp_cfg), \
                 patch("desktop.ctk_app.save_config_patch"):
                app = ShopeeWMSApp(root)
            try:
                app.state_mgr = SessionStateManager(tmp_session)
                app.history_mgr = ScannedHistoryManager(tmpdir)
                app.is_fake_mode = True
                app.ent_box.configure(state="normal")
                app.ent_box.delete(0, "end")
                app.ent_box.insert(0, "RIB00123")
                app.ent_fallback_box.configure(state="normal")
                app.ent_fallback_box.delete(0, "end")
                app.ent_fallback_box.insert(0, "RIB03309")
                app.var_auto_fallback.set(True)

                st = app._batch_states[app._active_batch]
                st["is_box_locked"] = False
                st["order_rows"].clear()
                st["scanned_trackings"].clear()
                st["error_trackings"].clear()

                for idx, (trk, sku) in enumerate([
                    ("SPXVN_OK_01", "SKU_OK_01"),
                    ("SPXVN_RETRY_01", "SKU_RETRY_01"),
                    ("SPXVN_SIMILAR_01", "SKU_SIM_01"),
                    ("SPXVN_NOASN_01", "SKU_NOASN_01"),
                ], start=1):
                    st["scanned_trackings"].add(trk)
                    st["order_rows"].append({
                        "iid": f"r{idx}",
                        "tracking": trk,
                        "sku": sku,
                        "item_name": f"Demo {sku}",
                        "return_qty": 1,
                        "receive_qty": 1,
                        "check": "Đủ ✓",
                        "wms_status": "",
                        "is_combo": False,
                        "barcodes": [],
                    })
                app._refresh_table()

                summary_called = []
                with patch.object(app, "_show_batch_summary_dialog", side_effect=lambda s: summary_called.append(s.get("last_summary"))), \
                     patch("desktop.tab_qc.SoundService.beep_physical_alert"), \
                     patch("desktop.tab_qc.SoundService.beep_success"), \
                     patch("desktop.tab_qc.SoundService.beep_error"), \
                     patch("desktop.ctk_app.save_config_patch"):
                    app._start_wms_thread()
                    deadline = time.time() + 15.0
                    while time.time() < deadline:
                        root.update()
                        if not st.get("is_running") and st.get("last_summary") is not None:
                            break
                        time.sleep(0.05)

                self.assertFalse(st.get("is_running"))
                sm = st.get("last_summary")
                self.assertIsNotNone(sm)
                self.assertEqual(sm["done_primary_count"], 2)
                self.assertEqual(sm["done_fallback_count"], 1)
                self.assertEqual(sm["failed_hard_count"], 1)
                self.assertEqual(len(summary_called), 1)

                # Kiểm tra _auto_save_state KHÔNG lỗi serialize Tk widget (frame/tree)
                app._auto_save_state()
                with open(os.path.join(tmpdir, "session_cache.json"), "r", encoding="utf-8") as f:
                    saved = json.load(f)
                qc_batches = saved.get("qc", {}).get("batch_states", [])
                self.assertTrue(len(qc_batches) >= 1)
                for bs in qc_batches:
                    self.assertNotIn("frame", bs)
                    self.assertNotIn("tree", bs)

                # Kiểm tra tách đơn lỗi sang Lô mới
                with patch("desktop.tab_qc.messagebox.showinfo"):
                    app._split_failed_orders_to_new_batch(st)
                self.assertEqual(len(app._batch_states), 2)
                self.assertEqual(len(app._batch_states[1]["order_rows"]), 1)
                self.assertEqual(app._batch_states[1]["order_rows"][0]["tracking"], "SPXVN_NOASN_01")

                # Kiểm tra v5.1: Chuyển sang trang riêng QC-Judge-Receive (Damage) trên CustomTkinter
                app._on_task_change("QC-Judge-Receive (Damage)")
                self.assertEqual(app._qc_page_mode, "DAMAGE")
                dmg_st = app._batch_states[app._active_batch]
                self.assertEqual(dmg_st.get("quality_mode"), "DAMAGE")
            finally:
                try:
                    root.destroy()
                except Exception:
                    pass


class TestV5BookmarkletJSLogic(unittest.TestCase):
    """Kiểm tra cú pháp bundle JS và chạy unit test Node.js cho Error Classifier & Coordinator."""

    def test_bundle_syntax_and_core_js_logic(self):
        bundle_path = os.path.join(ROOT_DIR, "static", "autofd_bookmarklet.js")
        self.assertTrue(os.path.exists(bundle_path), "Bundled autofd_bookmarklet.js must exist")

        chk = subprocess.run(["node", "--check", bundle_path], capture_output=True, text=True)
        self.assertEqual(chk.returncode, 0, f"node --check failed: {chk.stderr}")

        # Chạy test trực tiếp logic classifyWmsError & jsWarehouseCoordinator trong Node VM
        mod01_path = os.path.join(ROOT_DIR, "static", "modules", "01_core_helpers.js")
        node_script = r"""
const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync(process.argv[1], 'utf8');

const storage = {};
const sandbox = {
  window: {},
  document: { getElementById: () => null },
  localStorage: {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
  },
  console,
  setTimeout,
  clearTimeout,
  Date,
  Math,
  JSON,
  Set,
  Map,
  Array,
  Object,
  Number,
  String,
  Boolean,
  RegExp,
  Promise,
  AudioContext: function() {},
  fetch: () => Promise.resolve({ ok: true }),
  XMLHttpRequest: function() {},
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
// 01_core_helpers.js opens the main IIFE `(function () {`, so close it after exporting helpers
vm.runInContext(
  code + '\n' +
  'window.__testExports = { AFD_ERROR_TIER, classifyWmsError, loadPipelineConfig, savePipelineConfig, jsWarehouseCoordinator, getBoxParity, suggestPairedBox, validateBoxForQualityMode, formatDamageBadge };\n' +
  '})();',
  sandbox
);

const { AFD_ERROR_TIER, classifyWmsError, loadPipelineConfig, savePipelineConfig, jsWarehouseCoordinator, getBoxParity, suggestPairedBox, validateBoxForQualityMode, formatDamageBadge } = sandbox.__testExports;
const assert = require('assert');

// 1. Error Classifier tests (Tier 0 / 1 / 2 / 3 + v5.1 DAMAGE_GOOD_MIX_CONFLICT)
assert.strictEqual(classifyWmsError('QC', { retcode: 0, httpStatus: 401 }).tier, AFD_ERROR_TIER.AUTH_EXPIRED);
assert.strictEqual(classifyWmsError('RECEIVE', { retcode: -3071009, message: 'not found receiveTask', httpStatus: 200 }).tier, AFD_ERROR_TIER.TIER1_TRANSIENT);
assert.strictEqual(classifyWmsError('JUDGE', { retcode: -3042000, message: 'system busy', httpStatus: 200 }).tier, AFD_ERROR_TIER.TIER1_TRANSIENT);
assert.strictEqual(classifyWmsError('RECEIVE', { retcode: -1, message: 'Similar Sku Can not mix in box', httpStatus: 200 }).tier, AFD_ERROR_TIER.TIER2_BOX_CONSTRAINT);
assert.strictEqual(classifyWmsError('RECEIVE', { retcode: -1, message: 'Damage SKU can not be put in the box with good SKUs', httpStatus: 200 }).code, 'DAMAGE_GOOD_MIX_CONFLICT');
assert.strictEqual(classifyWmsError('QC', { retcode: -999, message: 'Cannot find any inbound ASN', httpStatus: 200 }).tier, AFD_ERROR_TIER.TIER3_HARD_BUSINESS);

// 1b. v5.1 Odd/Even Box Parity & Damage Badge tests in JS
assert.strictEqual(getBoxParity('RIB00129'), 'ODD');
assert.strictEqual(getBoxParity('RIB00124'), 'EVEN');
assert.strictEqual(suggestPairedBox('RIB00129', true), 'RIB00130');
assert.strictEqual(validateBoxForQualityMode('RIB00129', false, 'VNDL').ok, true);
assert.strictEqual(validateBoxForQualityMode('RIB00129', true, 'VNDL').ok, false);
assert.strictEqual(validateBoxForQualityMode('RIB00302', true, 'VNDB').ok, true);
assert.strictEqual(formatDamageBadge(6, 1, 'Móp hộp').includes('T6'), true);

// 2. Pipeline Config save/load clamp
savePipelineConfig({ qcWorkers: 99, judgeWorkers: 1, receiveWorkers: 3, autoFallbackBox: false });
const cfg = loadPipelineConfig();
assert.strictEqual(cfg.qcWorkers, 12);
assert.strictEqual(cfg.judgeWorkers, 1);
assert.strictEqual(cfg.receiveWorkers, 3);
assert.strictEqual(cfg.autoFallbackBox, false);

// 3. Warehouse Coordinator: primary + fallback collision, same-WH parallel, cross-WH queue + drain all
const coord = jsWarehouseCoordinator;
assert.strictEqual(coord.canStartBatch(1, 'VNDL', 'RIB001', 'RIB009').canRun, true);
// Collision with fallback box RIB009
assert.strictEqual(coord.canStartBatch(2, 'VNDL', 'RIB009', '').status, 'ERROR_BOX_COLLISION');
// Same WH different boxes -> parallel OK
assert.strictEqual(coord.canStartBatch(2, 'VNDL', 'RIB002', 'RIB010').canRun, true);
// Cross-WH -> QUEUED (2 batches waiting for VNDB)
let readyList = [];
const q3 = coord.canStartBatch(3, 'VNDB', 'RIB101', '', () => readyList.push(3));
const q4 = coord.canStartBatch(4, 'VNDB', 'RIB102', '', () => readyList.push(4));
assert.strictEqual(q3.status, 'QUEUED');
assert.strictEqual(q4.status, 'QUEUED');
// Release batch 1 -> batch 2 still running VNDL, so nothing drained yet
const drained1 = coord.releaseBatch(1);
assert.strictEqual(drained1.length, 0);
// Release batch 2 -> VNDL empty -> BOTH batch 3 and batch 4 (same next WH VNDB) drain together!
const drained2 = coord.releaseBatch(2);
assert.strictEqual(JSON.stringify(drained2.map(x => x.batchNum).sort()), JSON.stringify([3, 4]));
coord.releaseBatch(3);
coord.releaseBatch(4);

console.log('NODE_JS_LOGIC_OK');
"""
        res = subprocess.run(["node", "-e", node_script, mod01_path], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"Node JS logic test failed:\nSTDOUT:{res.stdout}\nSTDERR:{res.stderr}")
        self.assertIn("NODE_JS_LOGIC_OK", res.stdout)


if __name__ == "__main__":
    unittest.main()
