# =============================================================================
# SCANNED ORDERS HISTORY MANAGER – Shopee WMS Smart RPA v5
# Quản lý lưu trữ bền vững (Persistent Storage) toàn bộ các đơn hàng đã quét
# Phân loại rõ ràng: DONE / PENDING / FAILED (+ phân tầng lỗi 3-Tier & Box thực tế)
# Hỗ trợ ghi hàng loạt (record_orders_bulk) chống nghẽn ổ đĩa khi chạy Turbo 100 đơn.
# =============================================================================

import os
import json
import time
import threading
from typing import List, Dict, Any, Optional

from config.settings import SCANNED_HISTORY_PATH, atomic_write_text

_LOCK = threading.Lock()


class ScannedHistoryManager:
    def __init__(self, base_dir: Optional[str] = None, file_path: Optional[str] = None):
        if file_path:
            self.file_path = file_path
        elif base_dir:
            self.file_path = os.path.join(base_dir, "scanned_orders_history.json")
        else:
            self.file_path = SCANNED_HISTORY_PATH
        os.makedirs(os.path.dirname(self.file_path), exist_ok=True)
        self._ensure_file()

    def _ensure_file(self):
        if not os.path.exists(self.file_path):
            try:
                atomic_write_text(
                    self.file_path,
                    json.dumps({"orders": {}, "updated_at": time.strftime("%Y-%m-%d %H:%M:%S")}, indent=2),
                )
            except Exception:
                pass

    def _apply_record_entry(
        self,
        orders: Dict[str, Any],
        tracking: str,
        batch_num: int = 1,
        wh_code: str = "VNDL",
        box_id: str = "",
        skus: Optional[List[Dict[str, Any]]] = None,
        is_done: bool = False,
        wms_status: str = "",
        check_status: str = "",
        error_tier: str = "",
        failed_stage: str = "",
        error_detail: str = "",
        retry_count: int = 0,
        actual_box_id: str = "",
        explicit_status: str = "",
    ):
        if not tracking:
            return
        clean_trk = str(tracking).strip().upper()[:120]
        now_str = time.strftime("%Y-%m-%d %H:%M:%S")
        entry = orders.get(clean_trk, {})

        entry["tracking"] = str(tracking).strip()[:120]
        entry["batch_num"] = max(1, min(int(batch_num or 1), 999))
        entry["wh_code"] = str(wh_code or "VNDL").strip().upper()[:16]
        if box_id:
            entry["box_id"] = str(box_id).strip()[:64]
        elif "box_id" not in entry:
            entry["box_id"] = ""

        if actual_box_id:
            entry["actual_box_id"] = str(actual_box_id).strip()[:64]
            entry["box_id"] = entry["actual_box_id"]
        elif "actual_box_id" not in entry:
            entry["actual_box_id"] = entry.get("box_id", "")

        if not entry.get("scanned_at"):
            entry["scanned_at"] = now_str
        entry["last_updated"] = now_str

        if skus is not None and len(skus) > 0:
            bounded_skus = list(skus)[:500]
            entry["skus"] = bounded_skus
            entry["total_sku_count"] = len(bounded_skus)
            entry["total_qty"] = sum(
                int(it.get("return_qty") or it.get("qty") or 1)
                for it in bounded_skus
                if isinstance(it, dict)
            )
        elif "skus" not in entry:
            entry["skus"] = []
            entry["total_sku_count"] = 0
            entry["total_qty"] = 0

        if check_status:
            entry["check_status"] = check_status
        elif "check_status" not in entry:
            entry["check_status"] = "Chờ kiểm"

        # Sửa bug cũ: KHÔNG dùng substring `"ok" in wms_status.lower()` (gây khớp nhầm "token", "not ok", "broken")!
        st_upper = str(explicit_status or "").strip().upper()
        wms_low = str(wms_status or "").lower()
        is_completed = (
            bool(is_done)
            or st_upper == "DONE"
            or "hoàn tất" in wms_low
            or "đã vào box" in wms_low
            or "(ok)" in wms_low
        )

        if is_completed:
            entry["status"] = "DONE"
            entry["wms_status"] = wms_status or "WMS Hoàn tất (OK)"
            entry["check_status"] = "Đủ ✓"
            entry["error_tier"] = ""
            entry["failed_stage"] = ""
            entry["error_detail"] = ""
            if not entry.get("done_at"):
                entry["done_at"] = now_str
        else:
            if entry.get("status") != "DONE":
                if st_upper in ("FAILED", "BOX_CONFLICT", "RETRY_QUEUED") or error_tier:
                    entry["status"] = st_upper or "FAILED"
                else:
                    entry["status"] = "PENDING"
                entry["wms_status"] = wms_status or entry.get("wms_status") or "⏳ Chờ chạy WMS"
                entry["error_tier"] = str(error_tier or entry.get("error_tier", ""))[:40]
                entry["failed_stage"] = str(failed_stage or entry.get("failed_stage", ""))[:32]
                entry["error_detail"] = str(error_detail or entry.get("error_detail", ""))[:300]
                entry["retry_count"] = max(int(retry_count or 0), int(entry.get("retry_count", 0) or 0))

        orders[clean_trk] = entry

    def record_order(
        self,
        tracking: str,
        batch_num: int = 1,
        wh_code: str = "VNDL",
        box_id: str = "",
        skus: Optional[List[Dict[str, Any]]] = None,
        is_done: bool = False,
        wms_status: str = "",
        check_status: str = "",
        error_tier: str = "",
        failed_stage: str = "",
        error_detail: str = "",
        retry_count: int = 0,
        actual_box_id: str = "",
        explicit_status: str = "",
    ):
        """Ghi nhận hoặc cập nhật trạng thái của một mã đơn vừa quét / vừa chạy."""
        if not tracking:
            return
        with _LOCK:
            data = self._read_data()
            orders = data.setdefault("orders", {})
            self._apply_record_entry(
                orders=orders,
                tracking=tracking,
                batch_num=batch_num,
                wh_code=wh_code,
                box_id=box_id,
                skus=skus,
                is_done=is_done,
                wms_status=wms_status,
                check_status=check_status,
                error_tier=error_tier,
                failed_stage=failed_stage,
                error_detail=error_detail,
                retry_count=retry_count,
                actual_box_id=actual_box_id,
                explicit_status=explicit_status,
            )
            data["updated_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
            self._write_data(data)

    def record_orders_bulk(self, records: List[Dict[str, Any]]) -> int:
        """Cập nhật hàng loạt nhiều đơn trong 1 lần khóa + 1 lần ghi file nguyên tử."""
        if not records:
            return 0
        count = 0
        with _LOCK:
            data = self._read_data()
            orders = data.setdefault("orders", {})
            for rec in records:
                if not isinstance(rec, dict) or not rec.get("tracking"):
                    continue
                self._apply_record_entry(
                    orders=orders,
                    tracking=rec.get("tracking", ""),
                    batch_num=rec.get("batch_num", 1),
                    wh_code=rec.get("wh_code", "VNDL"),
                    box_id=rec.get("box_id", ""),
                    skus=rec.get("skus"),
                    is_done=bool(rec.get("is_done", False)),
                    wms_status=rec.get("wms_status", ""),
                    check_status=rec.get("check_status", ""),
                    error_tier=rec.get("error_tier", ""),
                    failed_stage=rec.get("failed_stage", ""),
                    error_detail=rec.get("error_detail", ""),
                    retry_count=rec.get("retry_count", 0),
                    actual_box_id=rec.get("actual_box_id", ""),
                    explicit_status=rec.get("status", ""),
                )
                count += 1
            if count > 0:
                data["updated_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
                self._write_data(data)
        return count

    def mark_order_done(self, tracking: str, wms_status: str = "WMS Hoàn tất (OK)", box_id: str = ""):
        """Đánh dấu một đơn đã chạy WMS thành công (lưu đúng mã Box thực tế nếu có)."""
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
                "actual_box_id": "",
                "scanned_at": now_str,
                "skus": [],
                "total_sku_count": 0,
                "total_qty": 0,
            })
            if box_id:
                clean_box = str(box_id).strip()[:64]
                entry["box_id"] = clean_box
                entry["actual_box_id"] = clean_box
            entry["status"] = "DONE"
            entry["wms_status"] = wms_status
            entry["check_status"] = "Đủ ✓"
            entry["error_tier"] = ""
            entry["failed_stage"] = ""
            entry["error_detail"] = ""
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

    def get_failed_orders(self) -> List[Dict[str, Any]]:
        return [
            o for o in self.get_all_orders()
            if o.get("status") in ("FAILED", "BOX_CONFLICT") or bool(o.get("error_tier"))
        ]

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
        try:
            atomic_write_text(self.file_path, json.dumps(data, ensure_ascii=False, indent=2))
        except Exception:
            try:
                with open(self.file_path, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
            except Exception:
                pass
