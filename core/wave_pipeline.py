# =============================================================================
# 3-WAVE CONCURRENT PIPELINE ENGINE – Shopee WMS Smart RPA v5 (Turbo Mode)
# Chạy cuốn chiếu 3 Pha đa luồng cho 50–100+ đơn vào Box:
#   Pre-Flight -> Wave 1 (QC) -> Wave 2 (Judge) -> Wave 3a (Box chính)
#              -> Pass 2 Auto-Retry (Lỗi Tầng 1) -> Wave 3b (Box phụ Similar SKU)
# Dùng chung cho cả CustomTkinter & PySide6 để đạt 100% tính nhất quán.
# =============================================================================

import time
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Set

from config.settings import (
    TURBO_QC_WORKERS,
    TURBO_JUDGE_WORKERS,
    TURBO_RECEIVE_WORKERS,
    TURBO_MAX_RETRIES,
    TURBO_RETRY_BACKOFF_SEC,
)
from core.error_classifier import ClassifiedError, ErrorTier
from core.wms_api_client import WMSApiClient


@dataclass
class WaveConfig:
    qc_workers: int = TURBO_QC_WORKERS
    judge_workers: int = TURBO_JUDGE_WORKERS
    receive_workers: int = TURBO_RECEIVE_WORKERS
    max_retries: int = TURBO_MAX_RETRIES
    retry_backoff_sec: float = TURBO_RETRY_BACKOFF_SEC
    auto_fallback_box: bool = True


@dataclass
class BatchRunSummary:
    batch_num: int
    wh_code: str
    primary_box_id: str
    fallback_box_id: str
    total_orders: int = 0
    done_primary: List[Dict[str, Any]] = field(default_factory=list)
    done_fallback: List[Dict[str, Any]] = field(default_factory=list)
    deferred_box: List[Dict[str, Any]] = field(default_factory=list)
    failed_hard: List[Dict[str, Any]] = field(default_factory=list)
    skipped_cancelled: List[Dict[str, Any]] = field(default_factory=list)
    auth_paused: bool = False
    stopped_by_user: bool = False
    elapsed_sec: float = 0.0

    def to_dict(self) -> Dict[str, Any]:
        return {
            "batch_num": self.batch_num,
            "wh_code": self.wh_code,
            "primary_box_id": self.primary_box_id,
            "fallback_box_id": self.fallback_box_id,
            "total_orders": self.total_orders,
            "done_primary_count": len(self.done_primary),
            "done_fallback_count": len(self.done_fallback),
            "deferred_box_count": len(self.deferred_box),
            "failed_hard_count": len(self.failed_hard),
            "skipped_cancelled_count": len(self.skipped_cancelled),
            "done_primary": list(self.done_primary),
            "done_fallback": list(self.done_fallback),
            "deferred_box": list(self.deferred_box),
            "failed_hard": list(self.failed_hard),
            "skipped_cancelled": list(self.skipped_cancelled),
            "auth_paused": self.auth_paused,
            "stopped_by_user": self.stopped_by_user,
            "elapsed_sec": round(self.elapsed_sec, 2),
        }


class WavePipelineEngine:
    """
    Động cơ thực thi 3 Pha đa luồng có kiểm soát (Thread-safe, không gọi trực tiếp GUI).
    Mọi thông báo tiến trình được đẩy qua `on_event(event: dict)`.
    """

    def __init__(
        self,
        base_client: WMSApiClient,
        coordinator=None,
        config: Optional[WaveConfig] = None,
        on_event: Optional[Callable[[Dict[str, Any]], None]] = None,
    ):
        self.base_client = base_client
        self.coordinator = coordinator
        self.config = config or WaveConfig()
        self.on_event = on_event

    def _emit(self, event_type: str, batch_num: int, **payload):
        if self.on_event:
            try:
                evt = {"type": event_type, "batch_num": batch_num, "ts": time.time()}
                evt.update(payload)
                self.on_event(evt)
            except Exception:
                pass

    def _log(self, batch_num: int, msg: str):
        self._emit("log", batch_num, message=msg)

    def run_batch(
        self,
        batch_num: int,
        wh_code: str,
        primary_box_id: str,
        orders: List[Dict[str, Any]],
        fallback_box_id: str = "",
        cancel_event: Optional[threading.Event] = None,
    ) -> BatchRunSummary:
        """
        Thực thi trọn vẹn chu trình 3 Pha cho danh sách `orders`.
        Mỗi phần tử trong `orders` là dict:
          {tracking, items: [{sku, qty/return_qty}], asn (optional), qc_task_id (optional),
           qc_done (optional), judge_done (optional), judge_map (optional), received_skus (optional)}
        """
        t0 = time.monotonic()
        wh = (wh_code or "VNDL").strip().upper()
        p_box = (primary_box_id or "").strip().upper()
        fb_box = (fallback_box_id or "").strip().upper()
        if fb_box == p_box:
            fb_box = ""

        cancel_ev = cancel_event or threading.Event()
        auth_ev = threading.Event()
        summary = BatchRunSummary(
            batch_num=batch_num,
            wh_code=wh,
            primary_box_id=p_box,
            fallback_box_id=fb_box,
            total_orders=len(orders),
        )

        if not orders:
            self._log(batch_num, "Không có đơn hợp lệ cần xử lý.")
            summary.elapsed_sec = time.monotonic() - t0
            self._emit("batch_done", batch_num, summary=summary.to_dict())
            return summary

        # Chuẩn hóa context từng đơn (bảo toàn checkpoint nếu chạy Retry Failed!)
        contexts: List[Dict[str, Any]] = []
        for o in orders:
            ctx = {
                "tracking": str(o["tracking"]).strip(),
                "items": list(o.get("items") or []),
                "wh_code": wh,
                "box_id": p_box,
                "primary_box_id": p_box,
                "sku_quality": int(o.get("sku_quality", 0) or 0),
                "damage_type": int(o.get("damage_type", 0) or 0),
                "damage_degree": int(o.get("damage_degree", 0) or 0),
                "remark": str(o.get("remark") or ""),
                "qc_meta": list(o.get("qc_meta") or []),
                "asn": str(o.get("asn") or "").strip(),
                "qc_task_id": str(o.get("qc_task_id") or "").strip(),
                "qc_done": bool(o.get("qc_done", False)),
                "judge_done": bool(o.get("judge_done", False)),
                "receive_done": bool(o.get("receive_done", False)),
                "auto_judged": bool(o.get("auto_judged", False)),
                "judge_map": dict(o.get("judge_map") or {}),
                "received_skus": set(o.get("received_skus") or set()),
                "actual_box_id": str(o.get("actual_box_id") or "").strip(),
                "retry_count": int(o.get("retry_count", 0) or 0),
                "last_error": None,
                "failed_phase": "",
                "state": "PENDING",
            }
            contexts.append(ctx)

        # Pre-flight: Đảm bảo phiên chính đang ở đúng kho 1 lần duy nhất & gắn Box chính
        if not self.base_client.is_fake:
            if self.base_client.active_wh != wh:
                self._log(batch_num, f"🏢 [PRE-FLIGHT] Chuyển phiên WMS sang kho {wh}...")
                self.base_client.switch_warehouse(wh)
            if p_box:
                res_dev = self.base_client.bind_receive_device(p_box)
                if self.base_client.is_ok(res_dev):
                    self._log(batch_num, f"📥 [BOX WMS] Đã kích hoạt Box chính [{p_box}]")
                else:
                    self._log(batch_num, f"📥 [BOX WMS] Box [{p_box}]: {res_dev.get('message', 'Sẵn sàng')}")

        self._log(
            batch_num,
            f"🚀 [TURBO 3-WAVE] Bắt đầu {len(contexts)} đơn | Kho {wh} | Box chính: {p_box}"
            + (f" | Box phụ: {fb_box}" if fb_box else "")
            + f" | Luồng QC:{self.config.qc_workers} / Judge:{self.config.judge_workers} / Receive:{self.config.receive_workers}",
        )

        # Thread-local worker client cache để tái sử dụng kết nối TLS an toàn trong từng thread
        tls = threading.local()

        def get_worker_client(target_box: str) -> WMSApiClient:
            cached = getattr(tls, "client", None)
            if cached is None or getattr(tls, "box", "") != target_box:
                cached = self.base_client.clone_for_worker(box_id=target_box, wh_code=wh, allow_wh_switch=False, pool_maxsize=4)
                tls.client = cached
                tls.box = target_box
            return cached

        def should_stop() -> bool:
            return cancel_ev.is_set() or auth_ev.is_set()

        def emit_order(ctx: Dict[str, Any], wms_state: str, wms_status: str, err: Optional[ClassifiedError] = None):
            self._emit(
                "order_update",
                batch_num,
                tracking=ctx["tracking"],
                wms_state=wms_state,
                wms_status=wms_status,
                actual_box_id=ctx.get("actual_box_id") or "",
                asn=ctx.get("asn") or "",
                qc_task_id=ctx.get("qc_task_id") or "",
                qc_done=ctx.get("qc_done", False),
                judge_done=ctx.get("judge_done", False),
                receive_done=ctx.get("receive_done", False),
                judge_map=ctx.get("judge_map") or {},
                received_skus=list(ctx.get("received_skus") or set()),
                retry_count=ctx.get("retry_count", 0),
                error=err.to_dict() if err else None,
            )

        def run_phase_pool(
            phase_name: str,
            wave_label: str,
            target_ctxs: List[Dict[str, Any]],
            max_workers: int,
            target_box: str,
            runner_fn: Callable[[WMSApiClient, Dict[str, Any]], tuple],
        ):
            """Chạy song song 1 Pha với giới hạn worker & semaphore điều phối kho."""
            if not target_ctxs or should_stop():
                return
            if self.coordinator:
                self.coordinator.update_wave_state(batch_num, phase_name)

            total_in_wave = len(target_ctxs)
            done_in_wave = 0
            self._emit("wave_start", batch_num, phase=phase_name, label=wave_label, total=total_in_wave)
            self._log(batch_num, f"━━━ {wave_label} ({total_in_wave} đơn | {max_workers} luồng) ━━━")

            workers = max(1, min(int(max_workers), total_in_wave))
            phase_sem = self.coordinator.phase_sems.get(phase_name) if self.coordinator else None
            global_sem = self.coordinator.global_http_sem if self.coordinator else None

            def _task(ctx: Dict[str, Any]):
                if should_stop():
                    return ctx, False, None, "Đã dừng"
                worker_cli = get_worker_client(target_box)
                if global_sem and phase_sem:
                    with global_sem:
                        with phase_sem:
                            return ctx, *runner_fn(worker_cli, ctx)
                elif phase_sem:
                    with phase_sem:
                        return ctx, *runner_fn(worker_cli, ctx)
                return ctx, *runner_fn(worker_cli, ctx)

            executor = ThreadPoolExecutor(max_workers=workers, thread_name_prefix=f"b{batch_num}_{phase_name.lower()}")
            try:
                futures = [executor.submit(_task, ctx) for ctx in target_ctxs]
                for fut in as_completed(futures):
                    ctx, ok, err, detail = fut.result()
                    done_in_wave += 1
                    if ok:
                        ctx["last_error"] = None
                        ctx["failed_phase"] = ""
                        if phase_name == "QC":
                            if ctx.get("receive_done"):
                                ctx["state"] = "DONE_PRIMARY"
                                emit_order(ctx, "DONE_PRIMARY", f"✅ Đã vào Box [{ctx.get('actual_box_id') or p_box}]")
                            else:
                                ctx["state"] = "QC_DONE"
                                emit_order(ctx, "QC_DONE", "✔️ Xong Pha 1 (QC)")
                        elif phase_name == "JUDGE":
                            ctx["state"] = "JUDGE_DONE"
                            emit_order(ctx, "JUDGE_DONE", "⚖️ Xong Pha 2 (Judge)")
                        elif phase_name == "RECEIVE":
                            is_fb = bool(fb_box and target_box == fb_box)
                            ctx["state"] = "DONE_FALLBACK" if is_fb else "DONE_PRIMARY"
                            ctx["actual_box_id"] = target_box
                            lbl = f"📦 Vào Box phụ [{target_box}]" if is_fb else f"✅ Đã vào Box [{target_box}]"
                            emit_order(ctx, ctx["state"], lbl)
                    elif err is not None:
                        ctx["last_error"] = err
                        ctx["failed_phase"] = phase_name
                        if err.tier == ErrorTier.AUTH_EXPIRED:
                            ctx["state"] = "AUTH_PAUSED"
                            auth_ev.set()
                            emit_order(ctx, "AUTH_PAUSED", err.user_summary, err)
                            self._emit("auth_paused", batch_num, error=err.to_dict())
                            self._log(batch_num, f"🔒 [DỪNG BẢO VỆ] {err.user_summary} -> Tạm dừng Lô {batch_num}!")
                        elif err.tier == ErrorTier.TIER1_TRANSIENT:
                            ctx["state"] = "RETRY_QUEUED"
                            emit_order(ctx, "RETRY_QUEUED", f"🟡 Chờ tự thử lại ({phase_name}): {err.message[:40]}", err)
                        elif err.tier == ErrorTier.TIER2_BOX_CONSTRAINT:
                            ctx["state"] = "DEFERRED_BOX"
                            emit_order(ctx, "DEFERRED_BOX", err.user_summary, err)
                        else:
                            ctx["state"] = "FAILED_HARD"
                            emit_order(ctx, "FAILED_HARD", err.user_summary, err)
                            self._log(batch_num, f"  🔴 [BỎ QUA] {ctx['tracking']}: {err.message}")

                    self._emit(
                        "progress",
                        batch_num,
                        phase=phase_name,
                        label=wave_label,
                        done=done_in_wave,
                        total=total_in_wave,
                        pct=int((done_in_wave / max(1, total_in_wave)) * 100),
                    )
            finally:
                executor.shutdown(wait=True, cancel_futures=True)

        # ── WAVE 1: QC ────────────────────────────────────────────────────────
        wave1_targets = [c for c in contexts if not c["qc_done"] and not c["receive_done"]]
        if wave1_targets and not should_stop():
            run_phase_pool(
                "QC",
                "Pha 1/3: Kiểm hàng QC",
                wave1_targets,
                self.config.qc_workers,
                p_box,
                lambda cli, c: cli.run_phase1_qc(c, log_func=lambda m: self._log(batch_num, m), cancel_event=cancel_ev),
            )

        # ── WAVE 2: JUDGING ───────────────────────────────────────────────────
        wave2_targets = [c for c in contexts if c["qc_done"] and not c["judge_done"] and not c["receive_done"] and c["state"] not in ("FAILED_HARD", "AUTH_PAUSED")]
        if wave2_targets and not should_stop():
            run_phase_pool(
                "JUDGE",
                "Pha 2/3: Đánh giá Judging",
                wave2_targets,
                self.config.judge_workers,
                p_box,
                lambda cli, c: cli.run_phase2_judge(c, log_func=lambda m: self._log(batch_num, m), cancel_event=cancel_ev),
            )

        # Lô quá ít đơn (< 5 đơn) -> chờ nhẹ 0.7s cho WMS sinh receiveTask; lô lớn không cần chờ!
        if len(wave2_targets) > 0 and len(wave2_targets) < 5 and not self.base_client.is_fake and not should_stop():
            cancel_ev.wait(0.7)

        # ── WAVE 3a: RECEIVE VÀO BOX CHÍNH ───────────────────────────────────
        wave3_targets = [c for c in contexts if c["qc_done"] and c["judge_done"] and not c["receive_done"] and c["state"] not in ("FAILED_HARD", "AUTH_PAUSED")]
        if wave3_targets and not should_stop():
            run_phase_pool(
                "RECEIVE",
                f"Pha 3/3: Đẩy vào Rổ [{p_box}]",
                wave3_targets,
                self.config.receive_workers,
                p_box,
                lambda cli, c: cli.run_phase3_receive(c, p_box, log_func=lambda m: self._log(batch_num, m), cancel_event=cancel_ev),
            )

        # ── PASS 2..N: AUTO-RETRY CHO ĐƠN LỖI TẦNG 1 (TRANSIENT) ─────────────
        for retry_round in range(1, max(0, self.config.max_retries) + 1):
            if should_stop():
                break
            retry_ctxs = [c for c in contexts if c["state"] == "RETRY_QUEUED"]
            if not retry_ctxs:
                break

            backoff = self.config.retry_backoff_sec * retry_round
            self._log(batch_num, f"🔄 [AUTO-RETRY Lượt {retry_round}/{self.config.max_retries}] Chờ {backoff:.1f}s rồi thử lại {len(retry_ctxs)} đơn lỗi tạm thời...")
            if not self.base_client.is_fake:
                if cancel_ev.wait(backoff):
                    break

            for c in retry_ctxs:
                c["retry_count"] = retry_round

            # Chạy nối tiếp từ đúng pha bị đứt (QC -> Judge -> Receive)
            r_qc = [c for c in retry_ctxs if not c["qc_done"]]
            r_qc_ids = {id(c) for c in r_qc}
            if r_qc and not should_stop():
                run_phase_pool(
                    "QC",
                    f"Retry {retry_round} - Pha 1 (QC)",
                    r_qc,
                    min(3, self.config.qc_workers),
                    p_box,
                    lambda cli, c: cli.run_phase1_qc(c, log_func=lambda m: self._log(batch_num, m), cancel_event=cancel_ev),
                )

            r_judge = [
                c for c in retry_ctxs
                if c["qc_done"] and not c["judge_done"]
                and c["state"] not in ("FAILED_HARD", "AUTH_PAUSED")
                and (id(c) not in r_qc_ids or c["state"] != "RETRY_QUEUED")
            ]
            if r_judge and not should_stop():
                run_phase_pool(
                    "JUDGE",
                    f"Retry {retry_round} - Pha 2 (Judge)",
                    r_judge,
                    min(3, self.config.judge_workers),
                    p_box,
                    lambda cli, c: cli.run_phase2_judge(c, log_func=lambda m: self._log(batch_num, m), cancel_event=cancel_ev),
                )

            r_rcv = [
                c for c in retry_ctxs
                if c["qc_done"] and c["judge_done"] and not c["receive_done"]
                and c["state"] not in ("FAILED_HARD", "AUTH_PAUSED", "DEFERRED_BOX")
            ]
            if r_rcv and not should_stop():
                run_phase_pool(
                    "RECEIVE",
                    f"Retry {retry_round} - Pha 3 (Rổ {p_box})",
                    r_rcv,
                    min(2, self.config.receive_workers),
                    p_box,
                    lambda cli, c: cli.run_phase3_receive(c, p_box, log_func=lambda m: self._log(batch_num, m), cancel_event=cancel_ev),
                )

        # Đơn vẫn ở trạng thái RETRY_QUEUED sau hết lượt retry -> chuyển sang FAILED_HARD
        for c in contexts:
            if c["state"] == "RETRY_QUEUED":
                c["state"] = "FAILED_HARD"
                err = c.get("last_error")
                if err:
                    if "receivetask" in (err.message or "").lower():
                        msg_out = f"🔴 Hết lượt retry: WMS chưa có ReceiveTask [{c.get('asn') or c.get('tracking')}] (kiểm tra chưa Arrive / đã vào Box khác / đã hủy)"
                    else:
                        msg_out = f"🔴 Hết lượt retry: {err.message[:55]}"
                    emit_order(c, "FAILED_HARD", msg_out, err)

        # ── WAVE 3b: SUB-WAVE RỔ PHỤ (FALLBACK BOX) CHO NHÓM SIMILAR SKU ─────
        deferred_ctxs = [c for c in contexts if c["state"] == "DEFERRED_BOX" and c["qc_done"] and c["judge_done"]]
        if deferred_ctxs and fb_box and self.config.auto_fallback_box and not should_stop():
            self._log(batch_num, f"📦 [WAVE 3b - BOX PHỤ] Kích hoạt Box phụ [{fb_box}] cho {len(deferred_ctxs)} đơn Similar SKU...")
            if not self.base_client.is_fake:
                self.base_client.bind_receive_device(fb_box)
            run_phase_pool(
                "RECEIVE",
                f"Pha 3b: Đẩy nhóm Similar sang Rổ phụ [{fb_box}]",
                deferred_ctxs,
                min(2, self.config.receive_workers),
                fb_box,
                lambda cli, c: cli.run_phase3_receive(c, fb_box, log_func=lambda m: self._log(batch_num, m), cancel_event=cancel_ev),
            )

        # ── TỔNG HỢP KẾT QUẢ CUỐI LÔ ─────────────────────────────────────────
        for c in contexts:
            err = c.get("last_error")
            item_summary = {
                "tracking": c["tracking"],
                "asn": c.get("asn", ""),
                "skus": [it["sku"] for it in c.get("items", [])],
                "actual_box_id": c.get("actual_box_id", ""),
                "sku_quality": c.get("sku_quality", 0),
                "damage_type": c.get("damage_type", 0),
                "damage_degree": c.get("damage_degree", 0),
                "remark": c.get("remark", ""),
                "qc_meta": c.get("qc_meta", []),
                "state": c["state"],
                "retry_count": c.get("retry_count", 0),
                "error_tier": err.tier.value if err else "",
                "error_code": err.code if err else "",
                "failed_phase": c.get("failed_phase", ""),
                "message": err.message if err else "",
                "user_summary": err.user_summary if err else "",
                "physical_action": err.physical_action if err else "",
            }
            if c["state"] == "DONE_PRIMARY":
                summary.done_primary.append(item_summary)
            elif c["state"] == "DONE_FALLBACK":
                summary.done_fallback.append(item_summary)
            elif c["state"] == "DEFERRED_BOX":
                summary.deferred_box.append(item_summary)
            elif c["state"] in ("FAILED_HARD", "AUTH_PAUSED"):
                summary.failed_hard.append(item_summary)
            else:
                summary.skipped_cancelled.append(item_summary)

        summary.auth_paused = auth_ev.is_set()
        summary.stopped_by_user = cancel_ev.is_set()
        summary.elapsed_sec = time.monotonic() - t0

        self._log(batch_num, "=" * 56)
        self._log(
            batch_num,
            f"🏁 KẾT THÚC Lô {batch_num} ({summary.elapsed_sec:.1f}s): "
            f"✅ Box chính [{p_box}]: {len(summary.done_primary)} | "
            f"📦 Box phụ [{fb_box or '-'}]: {len(summary.done_fallback)} | "
            f"🟠 Chờ Box: {len(summary.deferred_box)} | "
            f"🔴 Lỗi: {len(summary.failed_hard)}",
        )
        self._emit("batch_done", batch_num, summary=summary.to_dict())
        return summary
