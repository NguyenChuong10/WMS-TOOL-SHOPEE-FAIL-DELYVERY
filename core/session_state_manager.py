# =============================================================================
# SESSION STATE MANAGER – Shopee WMS Smart RPA v5
# Tự động lưu trữ và khôi phục dữ liệu tức thì (Zero Data Loss Protection)
# Hỗ trợ vá từng phần theo Lô (patch_batch_state) & lưu wave_checkpoints / order_errors
# =============================================================================

import os
import json
import time
import threading
from typing import Dict, Any, List, Set, Optional

from config.settings import SESSION_CACHE_PATH, atomic_write_text

_LOCK = threading.Lock()


class SessionStateManager:
    """Quản lý lưu trữ trạng thái phiên làm việc (Atomic & Thread-safe)."""

    def __init__(self, cache_file_path: Optional[str] = None):
        self.cache_file = cache_file_path or SESSION_CACHE_PATH
        os.makedirs(os.path.dirname(self.cache_file), exist_ok=True)
        self.temp_file = self.cache_file + ".tmp"

    def _to_serializable(self, obj: Any) -> Any:
        if isinstance(obj, dict):
            return {str(k): self._to_serializable(v) for k, v in obj.items()}
        elif isinstance(obj, (list, tuple)):
            return [self._to_serializable(x) for x in obj]
        elif isinstance(obj, set):
            return list(obj)
        return obj

    def save_all(
        self,
        arriving_rows: Optional[List[Dict]] = None,
        arriving_scanned: Optional[Set[str]] = None,
        order_rows: Optional[List[Dict]] = None,
        scanned_trackings: Optional[Set[str]] = None,
        error_trackings: Optional[Set[str]] = None,
        tracking_to_asn: Optional[Dict] = None,
        tracking_to_task_id: Optional[Dict] = None,
        tracking_to_wh: Optional[Dict] = None,
        expected_data: Optional[Dict] = None,
        upc_map: Optional[Dict] = None,
        alias_to_tracking: Optional[Dict] = None,
        current_tracking: Optional[str] = None,
        batch_states: Optional[List[Dict]] = None,
        active_batch: Optional[int] = None,
        box_id: Optional[str] = None,
        wh_code: Optional[str] = None,
        fallback_box_id: Optional[str] = None,
        wave_checkpoints: Optional[Dict] = None,
        order_errors: Optional[Dict] = None,
    ) -> bool:
        """Ghi dữ liệu nguyên tử (atomic write) vào file đệm an toàn, không ghi đè trường bỏ qua."""
        with _LOCK:
            try:
                existing = self._raw_read()
                ex_arr = existing.get("arriving", {}) if isinstance(existing.get("arriving"), dict) else {}
                ex_qc = existing.get("qc", {}) if isinstance(existing.get("qc"), dict) else {}

                data = {
                    "version": 5,
                    "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                    "box_id": box_id if box_id is not None else existing.get("box_id", ""),
                    "fallback_box_id": fallback_box_id if fallback_box_id is not None else existing.get("fallback_box_id", ""),
                    "wh_code": wh_code if wh_code is not None else existing.get("wh_code", ""),
                    "arriving": {
                        "rows": arriving_rows if arriving_rows is not None else ex_arr.get("rows", []),
                        "scanned": list(arriving_scanned) if arriving_scanned is not None else ex_arr.get("scanned", []),
                    },
                    "qc": {
                        "order_rows": order_rows if order_rows is not None else ex_qc.get("order_rows", []),
                        "scanned_trackings": list(scanned_trackings) if scanned_trackings is not None else ex_qc.get("scanned_trackings", []),
                        "error_trackings": list(error_trackings) if error_trackings is not None else ex_qc.get("error_trackings", []),
                        "current_tracking": current_tracking if current_tracking is not None else ex_qc.get("current_tracking", ""),
                        "tracking_to_asn": tracking_to_asn if tracking_to_asn is not None else ex_qc.get("tracking_to_asn", {}),
                        "tracking_to_task_id": tracking_to_task_id if tracking_to_task_id is not None else ex_qc.get("tracking_to_task_id", {}),
                        "tracking_to_wh": tracking_to_wh if tracking_to_wh is not None else ex_qc.get("tracking_to_wh", {}),
                        "expected_data": expected_data if expected_data is not None else ex_qc.get("expected_data", {}),
                        "upc_map": upc_map if upc_map is not None else ex_qc.get("upc_map", {}),
                        "alias_to_tracking": alias_to_tracking if alias_to_tracking is not None else ex_qc.get("alias_to_tracking", {}),
                        "batch_states": batch_states if batch_states is not None else ex_qc.get("batch_states", []),
                        "active_batch": active_batch if active_batch is not None else ex_qc.get("active_batch", 0),
                        "wave_checkpoints": wave_checkpoints if wave_checkpoints is not None else ex_qc.get("wave_checkpoints", {}),
                        "order_errors": order_errors if order_errors is not None else ex_qc.get("order_errors", {}),
                    },
                }

                serializable = self._to_serializable(data)
                atomic_write_text(self.cache_file, json.dumps(serializable, ensure_ascii=False, separators=(",", ":")))
                return True
            except Exception as e:
                print(f"[SessionStateManager] Lưu dữ liệu đệm thất bại: {e}")
                return False

    def patch_batch_state(self, batch_num: int, patch: Dict[str, Any]) -> bool:
        """Cập nhật nguyên tử trạng thái của đúng 1 Lô mà không ghi đè Lô khác đang chạy song song."""
        with _LOCK:
            try:
                existing = self._raw_read()
                if not existing:
                    existing = {"version": 5, "arriving": {"rows": [], "scanned": []}, "qc": {"batch_states": []}}
                qc = existing.setdefault("qc", {})
                batches = qc.setdefault("batch_states", [])
                updated = False
                for idx, b in enumerate(batches):
                    if isinstance(b, dict) and b.get("batch_num") == batch_num:
                        b.update(self._to_serializable(patch))
                        batches[idx] = b
                        updated = True
                        break
                if not updated:
                    new_b = {"batch_num": batch_num}
                    new_b.update(self._to_serializable(patch))
                    batches.append(new_b)
                existing["updated_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
                atomic_write_text(self.cache_file, json.dumps(self._to_serializable(existing), ensure_ascii=False, separators=(",", ":")))
                return True
            except Exception as e:
                print(f"[SessionStateManager] Patch batch {batch_num} thất bại: {e}")
                return False

    def _raw_read(self) -> Dict[str, Any]:
        if not os.path.exists(self.cache_file):
            return {}
        try:
            with open(self.cache_file, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}

    def load_all(self) -> Dict[str, Any]:
        """Tải toàn bộ trạng thái phiên làm việc trước đó."""
        with _LOCK:
            data = self._raw_read()
            if not data:
                return {}

            arr = data.get("arriving", {})
            qc = data.get("qc", {})

            return {
                "version": data.get("version", 5),
                "updated_at": data.get("updated_at", ""),
                "box_id": data.get("box_id", ""),
                "fallback_box_id": data.get("fallback_box_id", ""),
                "wh_code": data.get("wh_code", ""),
                "arriving_rows": arr.get("rows", []),
                "arriving_scanned": set(arr.get("scanned", [])),
                "order_rows": qc.get("order_rows", []),
                "scanned_trackings": set(qc.get("scanned_trackings", [])),
                "error_trackings": set(qc.get("error_trackings", [])),
                "current_tracking": qc.get("current_tracking", ""),
                "tracking_to_asn": qc.get("tracking_to_asn", {}),
                "tracking_to_task_id": qc.get("tracking_to_task_id", {}),
                "tracking_to_wh": qc.get("tracking_to_wh", {}),
                "expected_data": qc.get("expected_data", {}),
                "upc_map": qc.get("upc_map", {}),
                "alias_to_tracking": qc.get("alias_to_tracking", {}),
                "batch_states": qc.get("batch_states", []),
                "active_batch": qc.get("active_batch", 0),
                "wave_checkpoints": qc.get("wave_checkpoints", {}),
                "order_errors": qc.get("order_errors", {}),
            }

    def clear_arriving(self):
        """Xóa trắng cache Arriving khi người dùng chủ động bấm Xóa."""
        with _LOCK:
            data = self._raw_read()
            if data and "arriving" in data:
                data["arriving"] = {"rows": [], "scanned": []}
                try:
                    atomic_write_text(self.cache_file, json.dumps(data, ensure_ascii=False, indent=2))
                except Exception:
                    pass

    def clear_qc(self):
        """Xóa trắng cache QC khi người dùng chủ động bấm Xóa Data."""
        with _LOCK:
            data = self._raw_read()
            if data and "qc" in data:
                data["qc"] = {
                    "order_rows": [],
                    "scanned_trackings": [],
                    "error_trackings": [],
                    "current_tracking": "",
                    "tracking_to_asn": {},
                    "tracking_to_task_id": {},
                    "tracking_to_wh": {},
                    "expected_data": {},
                    "upc_map": {},
                    "alias_to_tracking": {},
                    "batch_states": [],
                    "active_batch": 0,
                    "wave_checkpoints": {},
                    "order_errors": {},
                }
                try:
                    atomic_write_text(self.cache_file, json.dumps(data, ensure_ascii=False, indent=2))
                except Exception:
                    pass

    def clear_all(self):
        """Xóa toàn bộ file cache."""
        with _LOCK:
            try:
                if os.path.exists(self.cache_file):
                    os.remove(self.cache_file)
                if os.path.exists(self.temp_file):
                    os.remove(self.temp_file)
            except Exception:
                pass
