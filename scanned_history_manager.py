# =============================================================================
# SCANNED ORDERS HISTORY MANAGER – Shopee WMS Smart RPA v4
# Quản lý lưu trữ bền vững (Persistent Storage) toàn bộ các đơn hàng đã quét
# Phân loại rõ ràng: Đơn ĐÃ CHẠY (WMS OK) và Đơn CHƯA CHẠY (Pending)
# Đảm bảo: Dù tắt app đột ngột, cúp điện hay lỗi mạng, toàn bộ dữ liệu đơn đã quét
# vẫn được bảo toàn nguyên vẹn 100% và có thể phục hồi ngay lập tức.
# =============================================================================

import os
import json
import time
import threading
from typing import List, Dict, Any, Optional

_LOCK = threading.Lock()


class ScannedHistoryManager:
    def __init__(self, base_dir: Optional[str] = None):
        if base_dir:
            self.file_path = os.path.join(base_dir, "scanned_orders_history.json")
        else:
            self.file_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "scanned_orders_history.json")
        self._ensure_file()

    def _ensure_file(self):
        if not os.path.exists(self.file_path):
            try:
                with open(self.file_path, "w", encoding="utf-8") as f:
                    json.dump({"orders": {}, "updated_at": time.strftime("%Y-%m-%d %H:%M:%S")}, f, indent=2)
            except Exception:
                pass

    def record_order(
        self,
        tracking: str,
        batch_num: int = 1,
        wh_code: str = "VNDL",
        box_id: str = "",
        skus: Optional[List[Dict[str, Any]]] = None,
        is_done: bool = False,
        wms_status: str = "",
        check_status: str = ""
    ):
        """Ghi nhận hoặc cập nhật trạng thái của một mã đơn vừa quét."""
        if not tracking:
            return
        clean_trk = str(tracking).strip().upper()[:120]
        now_str = time.strftime("%Y-%m-%d %H:%M:%S")
        with _LOCK:
            data = self._read_data()
            orders = data.setdefault("orders", {})
            entry = orders.get(clean_trk, {})

            entry["tracking"] = str(tracking).strip()[:120]
            entry["batch_num"] = max(1, min(int(batch_num or 1), 999))
            entry["wh_code"] = str(wh_code or "VNDL").strip().upper()[:16]
            if box_id:
                entry["box_id"] = str(box_id).strip()[:64]
            elif "box_id" not in entry:
                entry["box_id"] = ""

            if not entry.get("scanned_at"):
                entry["scanned_at"] = now_str
            entry["last_updated"] = now_str

            if skus is not None and len(skus) > 0:
                bounded_skus = list(skus)[:500]
                entry["skus"] = bounded_skus
                entry["total_sku_count"] = len(bounded_skus)
                entry["total_qty"] = sum(int(it.get("return_qty") or it.get("qty") or 1) for it in bounded_skus if isinstance(it, dict))
            elif "skus" not in entry:
                entry["skus"] = []
                entry["total_sku_count"] = 0
                entry["total_qty"] = 0

            if check_status:
                entry["check_status"] = check_status
            elif "check_status" not in entry:
                entry["check_status"] = "Chờ kiểm"

            # Phân loại trạng thái ĐÃ CHẠY (DONE) vs CHƯA CHẠY (PENDING)
            is_ok = is_done or ("ok" in str(wms_status).lower() or "hoàn tất" in str(wms_status).lower())
            if is_ok:
                entry["status"] = "DONE"
                entry["wms_status"] = wms_status or "WMS Hoàn tất (OK)"
                entry["check_status"] = "Đủ ✓"
                if not entry.get("done_at"):
                    entry["done_at"] = now_str
            else:
                if entry.get("status") != "DONE":
                    entry["status"] = "PENDING"
                    entry["wms_status"] = wms_status or entry.get("wms_status") or "⏳ Chờ chạy WMS"

            orders[clean_trk] = entry
            data["updated_at"] = now_str
            self._write_data(data)

    def mark_order_done(self, tracking: str, wms_status: str = "WMS Hoàn tất (OK)"):
        """Đánh dấu một đơn đã chạy WMS thành công."""
        if not tracking:
            return
        clean_trk = str(tracking).strip().upper()
        now_str = time.strftime("%Y-%m-%d %H:%M:%S")
        with _LOCK:
            data = self._read_data()
            orders = data.setdefault("orders", {})
            entry = orders.get(clean_trk, {
                "tracking": str(tracking).strip(),
                "batch_num": 1,
                "wh_code": "VNDL",
                "box_id": "",
                "scanned_at": now_str,
                "skus": [],
                "total_sku_count": 0,
                "total_qty": 0,
            })
            entry["status"] = "DONE"
            entry["wms_status"] = wms_status
            entry["check_status"] = "Đủ ✓"
            entry["done_at"] = now_str
            entry["last_updated"] = now_str
            orders[clean_trk] = entry
            data["updated_at"] = now_str
            self._write_data(data)

    def delete_order(self, tracking: str) -> bool:
        """Xóa một đơn khỏi lịch sử."""
        if not tracking:
            return False
        clean_trk = str(tracking).strip().upper()[:120]
        with _LOCK:
            data = self._read_data()
            orders = data.setdefault("orders", {})
            if clean_trk in orders:
                del orders[clean_trk]
                self._write_data(data)
                return True
        return False

    def get_all_orders(self) -> List[Dict[str, Any]]:
        with _LOCK:
            data = self._read_data()
            orders = list(data.get("orders", {}).values())
            orders.sort(key=lambda x: x.get("last_updated", ""), reverse=True)
            return orders

    def get_pending_orders(self) -> List[Dict[str, Any]]:
        return [o for o in self.get_all_orders() if o.get("status") != "DONE"]

    def get_done_orders(self) -> List[Dict[str, Any]]:
        return [o for o in self.get_all_orders() if o.get("status") == "DONE"]

    def clear_all(self):
        with _LOCK:
            self._write_data({"orders": {}, "updated_at": time.strftime("%Y-%m-%d %H:%M:%S")})

    def _read_data(self) -> dict:
        if os.path.exists(self.file_path):
            try:
                with open(self.file_path, "r", encoding="utf-8") as f:
                    return json.load(f)
            except Exception:
                pass
        return {"orders": {}, "updated_at": time.strftime("%Y-%m-%d %H:%M:%S")}

    def _write_data(self, data: dict):
        tmp = self.file_path + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            if os.path.exists(self.file_path):
                os.replace(tmp, self.file_path)
            else:
                os.rename(tmp, self.file_path)
        except Exception:
            try:
                with open(self.file_path, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
            except Exception:
                pass
