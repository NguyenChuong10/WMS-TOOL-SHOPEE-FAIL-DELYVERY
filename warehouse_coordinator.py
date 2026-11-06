# =============================================================================
# WAREHOUSE COORDINATOR – Shopee WMS Smart RPA v4
# Quản lý điều phối đa luồng (Multi-threading), phân luồng theo Kho và Box ID
# Đảm bảo:
# 1. Cùng kho (VNDL + VNDL) -> Chạy song song (Parallel) an toàn tuyệt đối.
# 2. Khác kho (VNDL + VNDB) -> Tự động xếp hàng thông minh (Smart Serial Queue).
# 3. Tránh xung đột Box ID giữa các Lô đang chạy.
# =============================================================================

import threading
import time
from typing import Dict, List, Optional, Tuple, Callable, Any


class WarehouseCoordinator:
    """Điều phối viên tài nguyên WMS và kho giữa các Lô (Batches)."""

    def __init__(self):
        self._lock = threading.Lock()
        self.active_wh: str = "VNDL"
        # Map batch_id -> dict thông tin batch đang chạy: {wh_code, box_id, start_time}
        self.running_batches: Dict[int, Dict[str, Any]] = {}
        # Hàng đợi các batch đang chờ chuyển kho: list các batch_id
        self.waiting_queue: List[Dict[str, Any]] = []
        # Callback kích hoạt khi hàng đợi được phép chạy: callback(batch_id, wh_code, box_id)
        self.on_queue_ready_callback: Optional[Callable[[int, str, str], None]] = None

    def set_active_warehouse(self, wh_code: str):
        with self._lock:
            if wh_code:
                self.active_wh = wh_code.strip().upper()

    def get_active_warehouse(self) -> str:
        with self._lock:
            return self.active_wh

    def can_start_batch(self, batch_id: int, wh_code: str, box_id: str) -> Tuple[bool, str]:
        """
        Kiểm tra xem batch có thể chạy ngay lập tức hay phải xếp hàng đợi hoặc bị chặn.
        Trả về: (can_run_now: bool, reason_or_status: str)
        - (True, "PARALLEL"): Chạy song song ngay (cùng kho).
        - (True, "DIRECT"): Chạy ngay (hệ thống rảnh).
        - (False, "QUEUED"): Đưa vào hàng đợi do khác kho đang xử lý.
        - (False, "ERROR_BOX_COLLISION"): Lỗi trùng Box ID với một Lô đang chạy.
        - (False, "ALREADY_RUNNING"): Lô này đang chạy rồi.
        """
        wh = str(wh_code).strip().upper() if wh_code else "VNDL"
        box = str(box_id).strip().upper() if box_id else ""

        with self._lock:
            if batch_id in self.running_batches:
                return False, "ALREADY_RUNNING"

            # 1. Kiểm tra va chạm Box ID
            if box:
                for b_id, b_info in self.running_batches.items():
                    if b_info.get("box_id") == box:
                        return False, f"ERROR_BOX_COLLISION: Box '{box}' đang được sử dụng ở Lô {b_id}!"

            # 2. Nếu hiện tại không có Lô nào đang chạy -> Chạy ngay!
            if not self.running_batches:
                self.active_wh = wh
                self.running_batches[batch_id] = {
                    "wh_code": wh,
                    "box_id": box,
                    "start_time": time.time()
                }
                return True, "DIRECT"

            # 3. Đang có Lô chạy: Kiểm tra kho
            current_running_whs = {b["wh_code"] for b in self.running_batches.values()}
            
            # Cùng kho -> Chạy song song (Parallel)
            if wh in current_running_whs or self.active_wh == wh:
                self.running_batches[batch_id] = {
                    "wh_code": wh,
                    "box_id": box,
                    "start_time": time.time()
                }
                return True, "PARALLEL"

            # Khác kho -> Cho vào hàng đợi thông minh
            # Kiểm tra xem batch đã có trong queue chưa
            if not any(item["batch_id"] == batch_id for item in self.waiting_queue):
                self.waiting_queue.append({
                    "batch_id": batch_id,
                    "wh_code": wh,
                    "box_id": box,
                    "queued_at": time.time()
                })
            return False, "QUEUED"

    def release_batch(self, batch_id: int) -> Optional[Dict[str, Any]]:
        """
        Giải phóng một batch khi hoàn thành hoặc dừng lại.
        Nếu có batch trong hàng đợi và hệ thống rảnh để đổi kho, trả về batch tiếp theo để kích hoạt.
        """
        next_batch_to_run = None
        with self._lock:
            if batch_id in self.running_batches:
                del self.running_batches[batch_id]

            # Xóa khỏi waiting queue nếu có
            self.waiting_queue = [item for item in self.waiting_queue if item["batch_id"] != batch_id]

            # Nếu không còn batch nào đang chạy và có batch đang chờ trong hàng đợi:
            if not self.running_batches and self.waiting_queue:
                next_batch_to_run = self.waiting_queue.pop(0)
                self.active_wh = next_batch_to_run["wh_code"]
                self.running_batches[next_batch_to_run["batch_id"]] = {
                    "wh_code": next_batch_to_run["wh_code"],
                    "box_id": next_batch_to_run["box_id"],
                    "start_time": time.time()
                }

        # Kích hoạt callback ngoài lock để tránh deadlock
        if next_batch_to_run and self.on_queue_ready_callback:
            try:
                self.on_queue_ready_callback(
                    next_batch_to_run["batch_id"],
                    next_batch_to_run["wh_code"],
                    next_batch_to_run["box_id"]
                )
            except Exception as e:
                print(f"[WarehouseCoordinator] Lỗi gọi callback batch kế tiếp: {e}")

        return next_batch_to_run

    def is_batch_running(self, batch_id: int) -> bool:
        with self._lock:
            return batch_id in self.running_batches

    def is_batch_queued(self, batch_id: int) -> bool:
        with self._lock:
            return any(item["batch_id"] == batch_id for item in self.waiting_queue)

    def cancel_batch(self, batch_id: int):
        with self._lock:
            self.waiting_queue = [item for item in self.waiting_queue if item["batch_id"] != batch_id]
            if batch_id in self.running_batches:
                del self.running_batches[batch_id]

    def get_summary_status(self) -> str:
        with self._lock:
            running_ids = list(self.running_batches.keys())
            queued_ids = [item["batch_id"] for item in self.waiting_queue]
            if not running_ids and not queued_ids:
                return f"Kho hiện tại: {self.active_wh} (Rảnh)"
            parts = []
            if running_ids:
                parts.append(f"Đang chạy Lô {running_ids} [{self.active_wh}]")
            if queued_ids:
                parts.append(f"Đang chờ Lô {queued_ids}")
            return " | ".join(parts)
