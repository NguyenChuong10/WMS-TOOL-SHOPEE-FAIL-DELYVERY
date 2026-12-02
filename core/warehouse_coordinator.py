# =============================================================================
# WAREHOUSE COORDINATOR – Shopee WMS Smart RPA v5 (Turbo Multi-Batch)
# Quản lý điều phối đa luồng (Multi-threading), phân luồng theo Kho và Multi-Box
# Đảm bảo:
# 1. Cùng kho (VNDL + VNDL) -> Chạy song song (Parallel) an toàn tuyệt đối.
# 2. Khác kho (VNDL + VNDB) -> Tự động xếp hàng thông minh (Smart Serial Queue) &
#    xả toàn bộ các Lô cùng kho tiếp theo khi kho cũ rảnh.
# 3. Chống xung đột cả Box chính lẫn Box phụ giữa các Lô đang chạy và đang chờ.
# 4. Điều phối giới hạn đồng thời toàn cục & theo từng Pha (QC / Judge / Receive).
# =============================================================================

import threading
import time
from typing import Dict, List, Optional, Set, Tuple, Callable, Any

from config.settings import (
    TURBO_GLOBAL_MAX_WORKERS,
    TURBO_QC_WORKERS,
    TURBO_JUDGE_WORKERS,
    TURBO_RECEIVE_WORKERS,
)


class WarehouseCoordinator:
    """Điều phối viên tài nguyên WMS, kho và đa Box giữa các Lô (Batches)."""

    def __init__(
        self,
        global_max_workers: int = TURBO_GLOBAL_MAX_WORKERS,
        qc_workers: int = TURBO_QC_WORKERS,
        judge_workers: int = TURBO_JUDGE_WORKERS,
        receive_workers: int = TURBO_RECEIVE_WORKERS,
    ):
        self._lock = threading.Lock()
        self.active_wh: str = "VNDL"
        # batch_id -> {wh_code, box_id, fallback_box_id, box_ids, start_time, wave_state}
        self.running_batches: Dict[int, Dict[str, Any]] = {}
        # Hàng đợi các batch đang chờ chuyển kho
        self.waiting_queue: List[Dict[str, Any]] = []
        # Map box_id -> batch_id (bao gồm cả Box chính & Box phụ của các Lô chạy/chờ)
        self.active_boxes: Dict[str, int] = {}
        # Khóa riêng cho từng Box khi cần serialize bước ghi vào cùng 1 device_id
        self._box_locks: Dict[str, threading.Lock] = {}
        # Giới hạn đồng thời toàn cục và theo pha để bảo vệ tài khoản Shopee WMS
        self.global_http_sem = threading.BoundedSemaphore(max(1, global_max_workers))
        self.phase_sems: Dict[str, threading.BoundedSemaphore] = {
            "QC": threading.BoundedSemaphore(max(1, qc_workers)),
            "JUDGE": threading.BoundedSemaphore(max(1, judge_workers)),
            "RECEIVE": threading.BoundedSemaphore(max(1, receive_workers)),
        }
        # Callback kích hoạt khi hàng đợi được phép chạy: callback(batch_id, wh_code, box_id)
        self.on_queue_ready_callback: Optional[Callable[[int, str, str], None]] = None

    def set_active_warehouse(self, wh_code: str):
        with self._lock:
            if wh_code:
                self.active_wh = wh_code.strip().upper()

    def get_active_warehouse(self) -> str:
        with self._lock:
            return self.active_wh

    def has_running_batches(self) -> bool:
        with self._lock:
            return bool(self.running_batches)

    def can_scan_warehouse(self, target_wh: str) -> Tuple[bool, str]:
        """Kiểm tra có thể đổi kho lúc quét mã không (chặn nếu đang có Lô chạy ở kho khác)."""
        wh = str(target_wh or "VNDL").strip().upper()
        with self._lock:
            if not self.running_batches:
                return True, "IDLE"
            running_whs = {b["wh_code"] for b in self.running_batches.values()}
            if wh in running_whs:
                return True, "SAME_WH"
            return False, f"Đang có Lô {list(self.running_batches.keys())} chạy ở kho {self.active_wh}"

    def get_box_lock(self, box_id: str) -> threading.Lock:
        box = str(box_id or "").strip().upper()
        with self._lock:
            if box not in self._box_locks:
                self._box_locks[box] = threading.Lock()
            return self._box_locks[box]

    def _collect_boxes(self, box_id: str, fallback_box_id: str = "") -> Set[str]:
        boxes: Set[str] = set()
        b1 = str(box_id or "").strip().upper()
        b2 = str(fallback_box_id or "").strip().upper()
        if b1:
            boxes.add(b1)
        if b2:
            boxes.add(b2)
        return boxes

    def _check_box_conflicts_locked(self, batch_id: int, boxes: Set[str]) -> Optional[str]:
        for b in boxes:
            owner = self.active_boxes.get(b)
            if owner is not None and owner != batch_id:
                return f"ERROR_BOX_COLLISION: Box '{b}' đang được sử dụng ở Lô {owner}!"
        return None

    def can_start_batch(
        self,
        batch_id: int,
        wh_code: str,
        box_id: str,
        fallback_box_id: str = "",
    ) -> Tuple[bool, str]:
        """
        Kiểm tra xem batch có thể chạy ngay lập tức hay phải xếp hàng đợi hoặc bị chặn.
        Trả về: (can_run_now: bool, reason_or_status: str)
        """
        wh = str(wh_code).strip().upper() if wh_code else "VNDL"
        box = str(box_id).strip().upper() if box_id else ""
        fb_box = str(fallback_box_id).strip().upper() if fallback_box_id else ""
        boxes = self._collect_boxes(box, fb_box)

        with self._lock:
            if batch_id in self.running_batches:
                return False, "ALREADY_RUNNING"

            conflict = self._check_box_conflicts_locked(batch_id, boxes)
            if conflict:
                return False, conflict

            if not self.running_batches:
                self.active_wh = wh
                self.running_batches[batch_id] = {
                    "wh_code": wh,
                    "box_id": box,
                    "fallback_box_id": fb_box,
                    "box_ids": set(boxes),
                    "start_time": time.time(),
                    "wave_state": "STARTING",
                }
                for b in boxes:
                    self.active_boxes[b] = batch_id
                return True, "DIRECT"

            current_running_whs = {b["wh_code"] for b in self.running_batches.values()}
            if wh in current_running_whs or self.active_wh == wh:
                self.running_batches[batch_id] = {
                    "wh_code": wh,
                    "box_id": box,
                    "fallback_box_id": fb_box,
                    "box_ids": set(boxes),
                    "start_time": time.time(),
                    "wave_state": "STARTING",
                }
                for b in boxes:
                    self.active_boxes[b] = batch_id
                return True, "PARALLEL"

            if not any(item["batch_id"] == batch_id for item in self.waiting_queue):
                self.waiting_queue.append({
                    "batch_id": batch_id,
                    "wh_code": wh,
                    "box_id": box,
                    "fallback_box_id": fb_box,
                    "box_ids": set(boxes),
                    "queued_at": time.time(),
                })
                for b in boxes:
                    self.active_boxes[b] = batch_id
            return False, "QUEUED"

    def reserve_box(self, batch_id: int, box_id: str) -> Tuple[bool, str]:
        """Đặt chỗ thêm Box phụ (Fallback Box) cho Lô đang chạy mà không va chạm Lô khác."""
        box = str(box_id or "").strip().upper()
        if not box:
            return False, "EMPTY_BOX"
        with self._lock:
            owner = self.active_boxes.get(box)
            if owner is not None and owner != batch_id:
                return False, f"ERROR_BOX_COLLISION: Box '{box}' đang được sử dụng ở Lô {owner}!"
            self.active_boxes[box] = batch_id
            if batch_id in self.running_batches:
                self.running_batches[batch_id].setdefault("box_ids", set()).add(box)
            return True, "RESERVED"

    def release_box(self, batch_id: int, box_id: str):
        box = str(box_id or "").strip().upper()
        if not box:
            return
        with self._lock:
            if self.active_boxes.get(box) == batch_id:
                del self.active_boxes[box]
            if batch_id in self.running_batches:
                self.running_batches[batch_id].get("box_ids", set()).discard(box)

    def update_wave_state(self, batch_id: int, wave_state: str):
        with self._lock:
            if batch_id in self.running_batches:
                self.running_batches[batch_id]["wave_state"] = wave_state

    def _release_batch_boxes_locked(self, batch_id: int):
        stale_boxes = [b for b, owner in self.active_boxes.items() if owner == batch_id]
        for b in stale_boxes:
            del self.active_boxes[b]

    def _drain_next_warehouse_locked(self) -> List[Dict[str, Any]]:
        """Khi không còn Lô nào chạy, kích hoạt TOÀN BỘ các Lô trong hàng đợi cùng kho đầu tiên."""
        ready: List[Dict[str, Any]] = []
        if self.running_batches or not self.waiting_queue:
            return ready

        next_wh = self.waiting_queue[0]["wh_code"]
        self.active_wh = next_wh
        remaining: List[Dict[str, Any]] = []
        for item in self.waiting_queue:
            if item["wh_code"] == next_wh:
                b_id = item["batch_id"]
                boxes = set(item.get("box_ids") or self._collect_boxes(item.get("box_id", ""), item.get("fallback_box_id", "")))
                self.running_batches[b_id] = {
                    "wh_code": next_wh,
                    "box_id": item.get("box_id", ""),
                    "fallback_box_id": item.get("fallback_box_id", ""),
                    "box_ids": boxes,
                    "start_time": time.time(),
                    "wave_state": "STARTING",
                }
                for b in boxes:
                    self.active_boxes[b] = b_id
                ready.append(item)
            else:
                remaining.append(item)
        self.waiting_queue = remaining
        return ready

    def release_batch(self, batch_id: int) -> Optional[Dict[str, Any]]:
        """
        Giải phóng một batch khi hoàn thành hoặc dừng hẳn (CHỈ gọi trong finally sau khi worker kết thúc).
        Nếu kho trở nên rảnh và có hàng đợi, tự kích hoạt toàn bộ Lô cùng kho kế tiếp.
        """
        ready_batches: List[Dict[str, Any]] = []
        with self._lock:
            if batch_id in self.running_batches:
                del self.running_batches[batch_id]
            self.waiting_queue = [item for item in self.waiting_queue if item["batch_id"] != batch_id]
            self._release_batch_boxes_locked(batch_id)
            ready_batches = self._drain_next_warehouse_locked()

        if ready_batches and self.on_queue_ready_callback:
            for item in ready_batches:
                try:
                    self.on_queue_ready_callback(
                        item["batch_id"],
                        item["wh_code"],
                        item["box_id"],
                    )
                except Exception as e:
                    print(f"[WarehouseCoordinator] Lỗi gọi callback batch kế tiếp: {e}")

        return ready_batches[0] if ready_batches else None

    def is_batch_running(self, batch_id: int) -> bool:
        with self._lock:
            return batch_id in self.running_batches

    def is_batch_queued(self, batch_id: int) -> bool:
        with self._lock:
            return any(item["batch_id"] == batch_id for item in self.waiting_queue)

    def cancel_batch(self, batch_id: int):
        """Hủy Lô khỏi running/waiting và tự động xả hàng đợi kho kế tiếp nếu rảnh."""
        self.release_batch(batch_id)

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
