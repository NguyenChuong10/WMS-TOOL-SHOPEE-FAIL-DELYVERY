# =============================================================================
# SESSION STATE MANAGER – Shopee WMS Smart RPA v4
# Tự động lưu trữ và khôi phục dữ liệu tức thì (Zero Data Loss Protection)
# Ngăn chặn mất mát dữ liệu khi mạng lag, app bị "Not Responding" hoặc crash
# =============================================================================

import os
import json
import time
import threading
from typing import Dict, Any, List, Set, Optional

_LOCK = threading.Lock()


class SessionStateManager:
    """Quản lý lưu trữ trạng thái phiên làm việc (Atomic & Thread-safe)."""

    def __init__(self, cache_file_path: Optional[str] = None):
        if cache_file_path:
            self.cache_file = cache_file_path
        else:
            base_dir = os.path.dirname(os.path.abspath(__file__))
            self.cache_file = os.path.join(base_dir, "wms_session_cache.json")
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
        current_tracking: Optional[str] = "",
        batch_states: Optional[List[Dict]] = None,
        active_batch: int = 0,
        box_id: str = "",
        wh_code: str = ""
    ) -> bool:
        """Ghi dữ liệu nguyên tử (atomic write) vào file đệm an toàn."""
        with _LOCK:
            try:
                # Đọc dữ liệu cũ nếu một số trường không truyền vào để không ghi đè mất
                existing = self._raw_read()
                data = {
                    "version": 4,
                    "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                    "box_id": box_id or existing.get("box_id", ""),
                    "wh_code": wh_code or existing.get("wh_code", ""),
                    "arriving": {
                        "rows": arriving_rows if arriving_rows is not None else existing.get("arriving", {}).get("rows", []),
                        "scanned": list(arriving_scanned) if arriving_scanned is not None else existing.get("arriving", {}).get("scanned", []),
                    },
                    "qc": {
                        "order_rows": order_rows if order_rows is not None else existing.get("qc", {}).get("order_rows", []),
                        "scanned_trackings": list(scanned_trackings) if scanned_trackings is not None else existing.get("qc", {}).get("scanned_trackings", []),
                        "error_trackings": list(error_trackings) if error_trackings is not None else existing.get("qc", {}).get("error_trackings", []),
                        "current_tracking": current_tracking if current_tracking is not None else existing.get("qc", {}).get("current_tracking", ""),
                        "tracking_to_asn": tracking_to_asn if tracking_to_asn is not None else existing.get("qc", {}).get("tracking_to_asn", {}),
                        "tracking_to_task_id": tracking_to_task_id if tracking_to_task_id is not None else existing.get("qc", {}).get("tracking_to_task_id", {}),
                        "tracking_to_wh": tracking_to_wh if tracking_to_wh is not None else existing.get("qc", {}).get("tracking_to_wh", {}),
                        "expected_data": expected_data if expected_data is not None else existing.get("qc", {}).get("expected_data", {}),
                        "upc_map": upc_map if upc_map is not None else existing.get("qc", {}).get("upc_map", {}),
                        "alias_to_tracking": alias_to_tracking if alias_to_tracking is not None else existing.get("qc", {}).get("alias_to_tracking", {}),
                        "batch_states": batch_states if batch_states is not None else existing.get("qc", {}).get("batch_states", []),
                        "active_batch": active_batch if active_batch is not None else existing.get("qc", {}).get("active_batch", 0),
                    }
                }

                serializable = self._to_serializable(data)
                dir_path = os.path.dirname(self.cache_file)
                if dir_path and not os.path.exists(dir_path):
                    os.makedirs(dir_path, exist_ok=True)

                # Ghi ra file .tmp rồi đổi tên (Atomic Replacement trên Windows/NTFS)
                with open(self.temp_file, "w", encoding="utf-8") as f:
                    json.dump(serializable, f, ensure_ascii=False, indent=2)

                if os.path.exists(self.temp_file):
                    os.replace(self.temp_file, self.cache_file)
                return True
            except Exception as e:
                print(f"[SessionStateManager] Lưu dữ liệu đệm thất bại: {e}")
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
                "version": data.get("version", 4),
                "updated_at": data.get("updated_at", ""),
                "box_id": data.get("box_id", ""),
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
            }

    def clear_arriving(self):
        """Xóa trắng cache Arriving khi người dùng chủ động bấm Xóa."""
        with _LOCK:
            data = self._raw_read()
            if data and "arriving" in data:
                data["arriving"] = {"rows": [], "scanned": []}
                try:
                    with open(self.temp_file, "w", encoding="utf-8") as f:
                        json.dump(data, f, ensure_ascii=False, indent=2)
                    os.replace(self.temp_file, self.cache_file)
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
                }
                try:
                    with open(self.temp_file, "w", encoding="utf-8") as f:
                        json.dump(data, f, ensure_ascii=False, indent=2)
                    os.replace(self.temp_file, self.cache_file)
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

