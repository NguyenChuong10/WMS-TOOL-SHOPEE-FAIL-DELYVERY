# =============================================================================
# TAB 2: QC → JUDGE → RECEIVE UI & LOGIC – Shopee WMS Smart RPA v4
# =============================================================================

import os
import re
import time
import json
import datetime
import platform
import threading
import tkinter as tk
from tkinter import ttk, messagebox, filedialog
import customtkinter as ctk

from config.settings import (
    DATA_DIR,
    PANDAS_OK,
    PROJECT_ROOT,
    SKU_BLOCK_PATH,
    TURBO_QC_WORKERS,
    TURBO_JUDGE_WORKERS,
    TURBO_RECEIVE_WORKERS,
    DEFAULT_DAMAGE_TYPE,
    DEFAULT_DAMAGE_DEGREE,
    DAMAGE_TYPES,
    DAMAGE_TYPE_MAP,
    DAMAGE_DEGREES,
    DAMAGE_DEGREE_MAP,
    REMARK_QUICK_PRESETS,
    GOOD_BOX_PRESETS,
    DAMAGE_BOX_PRESETS,
    get_box_parity,
    suggest_paired_box,
    validate_box_for_quality_mode,
    format_damage_badge,
    pd,
)
from core.sound_service import SoundService
from core.wms_api_client import WMSApiClient
from core.warehouse_coordinator import WarehouseCoordinator
from core.scanned_history_manager import ScannedHistoryManager
from core.wave_pipeline import WaveConfig, WavePipelineEngine
from desktop.scanned_history_dialog import ScannedOrdersHistoryDialog


class QCTabMixin:
    # ─────────────────────────────────────────────────────────────
    # TAB 2: QC → JUDGE → RECEIVE (Good & Damage Dual-Workspace)
    # ─────────────────────────────────────────────────────────────
    def _build_qc_tab(self, parent):
        self._qc_page_mode = "GOOD"
        self._last_batch_idx_by_mode = {"GOOD": 0, "DAMAGE": None}
        if not hasattr(self, 'history_mgr') or self.history_mgr is None:
            self.history_mgr = ScannedHistoryManager(getattr(self, 'data_dir', None))
        if not hasattr(self, 'coordinator') or self.coordinator is None:
            self.coordinator = WarehouseCoordinator()
            self.coordinator.on_queue_ready_callback = lambda b_id, wh, box: self.root.after(0, lambda: self._on_tabqc_queue_ready(b_id, wh, box))
        parent.columnconfigure(0, weight=1)
        parent.rowconfigure(0, weight=0)
        parent.rowconfigure(1, weight=0)
        parent.rowconfigure(2, weight=1)
        parent.rowconfigure(3, weight=0)

        if not hasattr(self, "alias_to_tracking"):
            self.alias_to_tracking: dict = {}

        # ── Frame tổng (top): Bên trái Thao tác gọn (weight=1) + Bên phải Ảnh Sản Phẩm (215px) ─
        frm_top = ctk.CTkFrame(parent, fg_color="transparent")
        frm_top.grid(row=0, column=0, sticky="ew", pady=(0, 5))
        frm_top.columnconfigure(0, weight=1)
        frm_top.columnconfigure(1, weight=0)

        # ── Card thao tác bên trái (Clean White SaaS + Shopee Orange Accent) ──
        self.card_cfg = ctk.CTkFrame(frm_top, corner_radius=12, fg_color="#ffffff", border_width=1, border_color="#e2e8f0")
        card_cfg = self.card_cfg
        card_cfg.grid(row=0, column=0, sticky="nsew", padx=(0, 8))
        card_cfg.columnconfigure(0, weight=1)

        # Row 0: Nhãn tiêu đề nhỏ phía trên (QUÉT MÃ QC | MÃ BOX ID)
        ctk.CTkLabel(card_cfg, text="QUÉT MÃ QC", font=("Segoe UI", 9, "bold"), text_color="#64748b").grid(
            row=0, column=0, sticky="w", padx=(14, 6), pady=(8, 1))
        self.lbl_box_title = ctk.CTkLabel(card_cfg, text="MÃ BOX ID", font=("Segoe UI", 9, "bold"), text_color="#64748b")
        self.lbl_box_title.grid(row=0, column=1, sticky="w", padx=(6, 12), pady=(8, 1))

        # Row 1: Ô quét mã nổi bật bên trái + Cụm Rổ Chính bên phải
        self.ent_scan = ctk.CTkEntry(
            card_cfg, font=("Segoe UI", 16, "bold"), height=44, corner_radius=8,
            fg_color="#ffffff", border_width=2, border_color="#ee4d2d",
            placeholder_text="Quét mã vận đơn hoặc SKU...",
        )
        self.ent_scan.grid(row=1, column=0, sticky="ew", padx=(14, 10), pady=(0, 6))
        self.ent_scan.bind("<Return>", self._on_scan)

        frm_box_wrapper = ctk.CTkFrame(card_cfg, fg_color="transparent")
        frm_box_wrapper.grid(row=1, column=1, sticky="e", padx=(0, 14), pady=(0, 6))

        self.ent_box = ctk.CTkEntry(frm_box_wrapper, font=("Segoe UI", 12, "bold"), width=106, height=38, corner_radius=8, fg_color="#f1f5f9", border_color="#e2e8f0", text_color="#0f172a")
        self.ent_box.pack(side="left", padx=(0, 4))
        self.ent_box.bind("<KeyRelease>", self._on_box_entry_change)

        self.cmb_box_preset = ctk.CTkOptionMenu(
            frm_box_wrapper,
            values=["Chọn Rổ Lẻ..."] + list(GOOD_BOX_PRESETS.get("VNDL", [])),
            command=self._on_pick_box_preset,
            width=108, height=38, corner_radius=8,
            fg_color="#ffffff", text_color="#0f172a",
            button_color="#f8fafc", button_hover_color="#f1f5f9",
            font=("Segoe UI", 10, "bold"),
        )
        self.cmb_box_preset.set("Chọn Rổ Lẻ...")
        self.cmb_box_preset.pack(side="left", padx=(0, 4))

        self.lbl_box_parity = ctk.CTkLabel(
            frm_box_wrapper, text="● Rổ Lẻ OK", width=92, height=32,
            fg_color="#dcfce7", text_color="#15803d",
            font=("Segoe UI", 9, "bold"), corner_radius=14,
        )
        self.lbl_box_parity.pack(side="left", padx=(0, 4))

        self.btn_lock_box = ctk.CTkButton(
            frm_box_wrapper, text="Khóa", width=62, height=38, corner_radius=8,
            fg_color="#ffffff", hover_color="#f8fafc", border_width=1, border_color="#e2e8f0",
            text_color="#0f172a", font=("Segoe UI", 10, "bold"), command=self._toggle_lock_box,
        )
        self.btn_lock_box.pack(side="left")

        # Row 2: Thanh Cấu Hình Hàng Damage (Chỉ hiện ở trang QC-Judge-Receive (Damage))
        self.frm_damage_bar = ctk.CTkFrame(
            card_cfg, fg_color="#fff1f2", corner_radius=8, border_width=1, border_color="#fca5a5",
        )
        self.frm_damage_bar.grid(row=2, column=0, columnspan=2, sticky="ew", padx=14, pady=(0, 6))

        frm_dmg_r1 = ctk.CTkFrame(self.frm_damage_bar, fg_color="transparent")
        frm_dmg_r1.pack(fill="x", padx=8, pady=(4, 2))

        ctk.CTkLabel(
            frm_dmg_r1, text="🔴 QC DAMAGE:",
            font=("Segoe UI", 10, "bold"), text_color="#991b1b",
        ).pack(side="left", padx=(0, 6))

        ctk.CTkLabel(frm_dmg_r1, text="Loại:", font=("Segoe UI", 9, "bold"), text_color="#7f1d1d").pack(side="left", padx=(0, 3))
        dmg_type_values = [label for _, label in DAMAGE_TYPES]
        default_type_val = next((v for v in dmg_type_values if v.startswith(f"{DEFAULT_DAMAGE_TYPE} - ")), dmg_type_values[0])
        self.cmb_damage_type = ctk.CTkOptionMenu(
            frm_dmg_r1, values=dmg_type_values, width=295, height=26, corner_radius=5,
            fg_color="#ffffff", text_color="#7f1d1d", button_color="#fca5a5", button_hover_color="#f87171",
            font=("Segoe UI", 9, "bold"), command=self._on_damage_preset_change,
        )
        self.cmb_damage_type.set(default_type_val)
        self.cmb_damage_type.pack(side="left", padx=(0, 8))

        ctk.CTkLabel(frm_dmg_r1, text="Mức độ:", font=("Segoe UI", 9, "bold"), text_color="#7f1d1d").pack(side="left", padx=(0, 3))
        dmg_deg_values = [label for _, label in DAMAGE_DEGREES]
        default_deg_val = next((v for v in dmg_deg_values if v.startswith(f"{DEFAULT_DAMAGE_DEGREE} - ")), dmg_deg_values[0])
        self.cmb_damage_degree = ctk.CTkOptionMenu(
            frm_dmg_r1, values=dmg_deg_values, width=155, height=26, corner_radius=5,
            fg_color="#ffffff", text_color="#7f1d1d", button_color="#fca5a5", button_hover_color="#f87171",
            font=("Segoe UI", 9, "bold"), command=self._on_damage_preset_change,
        )
        self.cmb_damage_degree.set(default_deg_val)
        self.cmb_damage_degree.pack(side="left", padx=(0, 8))

        ctk.CTkButton(
            frm_dmg_r1, text="⚡ Áp cả Lô", width=92, height=26, corner_radius=5,
            fg_color="#dc2626", hover_color="#b91c1c", text_color="#ffffff",
            font=("Segoe UI", 9, "bold"), command=self._apply_damage_preset_to_active_batch,
        ).pack(side="right", padx=2)

        frm_dmg_r2 = ctk.CTkFrame(self.frm_damage_bar, fg_color="transparent")
        frm_dmg_r2.pack(fill="x", padx=8, pady=(1, 4))
        ctk.CTkLabel(frm_dmg_r2, text="📝 Remark:", font=("Segoe UI", 9, "bold"), text_color="#7f1d1d").pack(side="left", padx=(0, 4))
        self.ent_damage_remark = ctk.CTkEntry(
            frm_dmg_r2, font=("Segoe UI", 10), width=200, height=25, corner_radius=5,
            placeholder_text="Ghi chú tình trạng hư hỏng (Remark)...",
        )
        self.ent_damage_remark.pack(side="left", padx=(0, 6))
        self.ent_damage_remark.bind("<KeyRelease>", self._on_damage_preset_change)

        for chip_txt in REMARK_QUICK_PRESETS[:5]:
            ctk.CTkButton(
                frm_dmg_r2, text=chip_txt, height=23, width=78, corner_radius=4,
                fg_color="#fee2e2", hover_color="#fecaca", text_color="#991b1b",
                font=("Segoe UI", 9, "bold"),
                command=lambda t=chip_txt: self._set_quick_damage_remark(t),
            ).pack(side="left", padx=2)

        # Mặc định ở chế độ GOOD nên ẩn thanh Damage Bar
        self.frm_damage_bar.grid_remove()

        # Row 3: Thanh Công Cụ Gọn (Dán loạt cam + nút viền + Box phụ + Tự nhận đủ)
        frm_btns2 = ctk.CTkFrame(card_cfg, fg_color="transparent")
        frm_btns2.grid(row=3, column=0, columnspan=2, sticky="ew", padx=14, pady=(2, 10))

        self.btn_batch_paste = ctk.CTkButton(
            frm_btns2, text="Dán loạt", command=self._open_batch_paste_dialog,
            width=86, height=32, fg_color="#ee4d2d", hover_color="#d73211",
            text_color="#ffffff", font=("Segoe UI", 10, "bold"), corner_radius=8,
        )
        self.btn_batch_paste.pack(side="left", padx=(0, 5))

        self.cmb_import_menu = ctk.CTkOptionMenu(
            frm_btns2,
            values=["Nhập dữ liệu ▾", "🌐 Sync Web (Chrome)", "↑ Tải file In-Transit", "⚡ Nạp đơn từ In-Transit"],
            command=self._on_pick_import_action,
            width=128, height=32, corner_radius=8,
            fg_color="#ffffff", text_color="#0f172a",
            button_color="#f8fafc", button_hover_color="#f1f5f9",
            font=("Segoe UI", 10, "bold"),
        )
        self.cmb_import_menu.set("Nhập dữ liệu ▾")
        self.cmb_import_menu.pack(side="left", padx=3)

        self.btn_history = ctk.CTkButton(
            frm_btns2, text="Đơn đã quét", command=self._show_scanned_history_modal,
            width=102, height=32, fg_color="#ffffff", hover_color="#f8fafc",
            border_width=1, border_color="#e2e8f0",
            text_color="#0f172a", font=("Segoe UI", 10, "bold"), corner_radius=8,
        )
        self.btn_history.pack(side="left", padx=3)

        self.btn_sku_block = ctk.CTkButton(
            frm_btns2, text="SKU Block (0)", command=self._open_sku_block_dialog,
            width=106, height=32, fg_color="#ffffff", hover_color="#f8fafc",
            border_width=1, border_color="#e2e8f0",
            text_color="#0f172a", font=("Segoe UI", 10, "bold"), corner_radius=8,
        )
        self.btn_sku_block.pack(side="left", padx=3)

        self.btn_toggle_log = ctk.CTkButton(
            frm_btns2, text="Nhật ký", command=self._toggle_wms_log_drawer,
            width=78, height=32, fg_color="#ffffff", hover_color="#f8fafc",
            border_width=1, border_color="#e2e8f0",
            text_color="#0f172a", font=("Segoe UI", 10, "bold"), corner_radius=8,
        )
        self.btn_toggle_log.pack(side="left", padx=3)

        self.btn_clear_data = ctk.CTkButton(
            frm_btns2, text="Xóa", command=self._clear_data,
            width=58, height=32, fg_color="#ffffff", hover_color="#fef2f2",
            border_width=1, border_color="#fecaca",
            text_color="#ef4444", font=("Segoe UI", 10, "bold"), corner_radius=8,
        )
        self.btn_clear_data.pack(side="left", padx=3)

        # Cụm Box phụ (Similar SKU) + Tự nhận đủ gọn bên phải thanh công cụ
        frm_fb = ctk.CTkFrame(frm_btns2, fg_color="transparent")
        frm_fb.pack(side="right")
        ctk.CTkLabel(frm_fb, text="Box phụ", font=("Segoe UI", 9, "bold"), text_color="#64748b").pack(side="left", padx=(0, 4), pady=2)
        self.ent_fallback_box = ctk.CTkEntry(frm_fb, font=("Segoe UI", 10, "bold"), width=92, height=28, corner_radius=6, fg_color="#ffffff", border_color="#cbd5e1", placeholder_text="RIB03309")
        self.ent_fallback_box.pack(side="left", padx=(0, 5), pady=2)
        self.var_auto_fallback = tk.BooleanVar(value=True)
        self.chk_auto_fallback = ctk.CTkCheckBox(
            frm_fb, text="Tự đẩy", variable=self.var_auto_fallback,
            font=("Segoe UI", 9, "bold"), text_color="#475569", width=62, checkbox_width=15, checkbox_height=15,
        )
        self.chk_auto_fallback.pack(side="left", padx=(0, 8), pady=2)
        self.sw_auto_qty = ctk.CTkSwitch(
            frm_fb, text="Tự nhận đủ",
            font=("Segoe UI", 9, "bold"), text_color="#334155",
            progress_color="#16a34a", command=self._on_toggle_auto_qty,
        )
        self.sw_auto_qty.deselect()
        self.sw_auto_qty.pack(side="left")

        # ── Frame Xem Trước Ảnh SKU (Bên phải - Clean White Card) ──
        card_img = ctk.CTkFrame(frm_top, corner_radius=12, fg_color="#ffffff", border_width=1, border_color="#e2e8f0", width=215)
        card_img.grid(row=0, column=1, sticky="nsew")
        card_img.pack_propagate(False)

        frm_img_hdr = ctk.CTkFrame(card_img, fg_color="transparent")
        frm_img_hdr.pack(fill="x", padx=12, pady=(8, 4))
        ctk.CTkLabel(frm_img_hdr, text="ẢNH SẢN PHẨM", font=("Segoe UI", 9, "bold"), text_color="#64748b").pack(side="left")

        self.lbl_sku_img = ctk.CTkLabel(
            card_img,
            text="Chưa có ảnh",
            font=("Segoe UI", 10),
            text_color="#94a3b8",
            fg_color="#f8fafc",
            corner_radius=8,
        )
        self.lbl_sku_img.pack(fill="both", expand=True, padx=10, pady=(0, 10))
        self.lbl_sku_img.bind("<Button-1>", lambda e: self._open_large_sku_image())

        # ── Hidden compatibility widgets (Turbo entries, SKU Block textbox, lbl_load, btn_web_sync...) ──
        self._frm_qc_hidden = ctk.CTkFrame(card_cfg)
        self.ent_qc_w = ctk.CTkEntry(self._frm_qc_hidden, width=36)
        self.ent_qc_w.insert(0, str(TURBO_QC_WORKERS))
        self.ent_judge_w = ctk.CTkEntry(self._frm_qc_hidden, width=36)
        self.ent_judge_w.insert(0, str(TURBO_JUDGE_WORKERS))
        self.ent_rcv_w = ctk.CTkEntry(self._frm_qc_hidden, width=36)
        self.ent_rcv_w.insert(0, str(TURBO_RECEIVE_WORKERS))
        self.txt_block = ctk.CTkTextbox(self._frm_qc_hidden, width=230, height=120)
        self.lbl_load = ctk.CTkLabel(self._frm_qc_hidden, text="Chế độ: Quét Vận Đơn → Quét kiểm từng SKU")
        self.btn_web_sync = ctk.CTkButton(self._frm_qc_hidden, text="🌐 SYNC WEB", command=self._start_capture)
        self.btn_load = ctk.CTkButton(self._frm_qc_hidden, text="↑ IN-TRANSIT", command=self._upload_file)
        self.btn_load_from_file = ctk.CTkButton(self._frm_qc_hidden, text="⚡ NẠP FILE", command=self._load_orders_from_intransit_file)
        self._load_sku_block()
        self._refresh_sku_block_btn_badge()

        # ── Alert bar ────────────────────────────────────────────
        self.lbl_alert = ctk.CTkLabel(
            parent,
            text="  ⓘ  QC HÀNG GOOD – RỔ LẺ: chọn Rổ Lẻ (VD: RIB00123 / RIB00301) rồi quét Mã Vận Đơn và SKU từng món.",
            font=("Segoe UI", 12, "bold"),
            fg_color="#eff6ff", text_color="#1d4ed8",
            corner_radius=8, anchor="w", height=44, padx=14,
        )
        self.lbl_alert.grid(row=1, column=0, sticky="ew", pady=(0, 5))

        # ── Order Table + Batch Notebook Card (Clean White Card) ──
        card_tbl = ctk.CTkFrame(parent, corner_radius=12, fg_color="#ffffff", border_width=1, border_color="#e2e8f0")
        card_tbl.grid(row=2, column=0, sticky="nsew", pady=(0, 5))
        card_tbl.columnconfigure(0, weight=1)
        card_tbl.rowconfigure(2, weight=1)

        # Gộp pill Lô + Số lượng + Progress bar + Nút xóa Lô thành 1 dòng gọn
        frm_tbl_top = ctk.CTkFrame(card_tbl, fg_color="transparent")
        frm_tbl_top.grid(row=0, column=0, sticky="ew", padx=14, pady=(10, 5))
        frm_tbl_top.columnconfigure(2, weight=1)

        self.lbl_batch = ctk.CTkLabel(
            frm_tbl_top,
            text="Lô 1 · HÀNG GOOD – RỔ LẺ",
            font=("Segoe UI", 10, "bold"), text_color="#ffffff",
            fg_color="#ee4d2d", corner_radius=12, padx=12, pady=3,
        )
        self.lbl_batch.grid(row=0, column=0, sticky="w", padx=(0, 8))

        self.lbl_batch_count = ctk.CTkLabel(
            frm_tbl_top,
            text="0 đơn | Tổng tất cả lô: 0 đơn",
            font=("Segoe UI", 10), text_color="#475569",
        )
        self.lbl_batch_count.grid(row=0, column=1, sticky="w", padx=(0, 12))

        frm_prog = ctk.CTkFrame(frm_tbl_top, fg_color="transparent")
        frm_prog.grid(row=0, column=2, sticky="ew", padx=(0, 10))
        self.qc_prog_bar = ctk.CTkProgressBar(frm_prog, width=220, height=7, progress_color="#10b981", fg_color="#f1f5f9")
        self.qc_prog_bar.set(0)
        self.qc_prog_bar.pack(side="left", padx=(0, 10), pady=3)
        self.lbl_qc_prog = ctk.CTkLabel(frm_prog, text="Turbo 3-Wave sẵn sàng", font=("Segoe UI", 9), text_color="#64748b")
        self.lbl_qc_prog.pack(side="left", padx=4, pady=2)

        self.btn_clear_all = ctk.CTkButton(
            frm_tbl_top, text="Xóa & Đóng Lô 1", width=124, height=28,
            command=self._delete_current_batch, fg_color="#ffffff", hover_color="#fff1f2",
            border_width=1, border_color="#fca5a5", text_color="#dc2626",
            font=("Segoe UI", 10, "bold"), corner_radius=8,
        )
        self.btn_clear_all.grid(row=0, column=3, sticky="e")

        # Filter Pills & 1-Click Recovery Bar (6 màu sắc phân loại rõ ràng đúng ảnh mẫu)
        frm_flt = ctk.CTkFrame(card_tbl, fg_color="transparent")
        frm_flt.grid(row=1, column=0, sticky="ew", padx=14, pady=(0, 6))
        self._filter_btns = {}
        self._filter_pill_palette = {
            "all":      ("#ffffff", "#ee4d2d", "#d73211", "#ee4d2d"),
            "ok":       ("#15803d", "#dcfce7", "#bbf7d0", "#86efac"),
            "fallback": ("#1d4ed8", "#dbeafe", "#bfdbfe", "#93c5fd"),
            "deferred": ("#a16207", "#fef9c3", "#fef08a", "#fde047"),
            "failed":   ("#b91c1c", "#fee2e2", "#fecaca", "#fca5a5"),
            "pending":  ("#475569", "#f1f5f9", "#e2e8f0", "#cbd5e1"),
        }
        for f_key, f_lbl in [("all", "Tất cả"), ("ok", "OK"), ("fallback", "Box phụ"), ("deferred", "Chờ Box"), ("failed", "Lỗi"), ("pending", "Chưa xong")]:
            tc, fg_c, hv_c, bd_c = self._filter_pill_palette[f_key]
            b_f = ctk.CTkButton(
                frm_flt, text=f"{f_lbl} (0)", height=26, width=78, corner_radius=13,
                font=("Segoe UI", 9, "bold"), border_width=1,
                border_color=bd_c, fg_color=fg_c, text_color=tc, hover_color=hv_c,
                command=lambda fk=f_key: self._set_batch_filter(fk),
            )
            b_f.pack(side="left", padx=(0, 5))
            self._filter_btns[f_key] = b_f

        self.btn_open_summary = ctk.CTkButton(
            frm_flt, text="Tóm tắt", height=26, width=80, corner_radius=8,
            fg_color="#ee4d2d", hover_color="#d73211", text_color="#ffffff", font=("Segoe UI", 9, "bold"),
            command=self._show_active_batch_summary, state="disabled",
        )
        self.btn_open_summary.pack(side="right", padx=(4, 0))

        self.btn_split_failed = ctk.CTkButton(
            frm_flt, text="Tách lỗi → Lô mới", height=26, width=124, corner_radius=8,
            fg_color="#ffffff", hover_color="#f8fafc", border_width=1, border_color="#e2e8f0",
            text_color="#334155", font=("Segoe UI", 9, "bold"),
            command=self._split_failed_orders_to_new_batch, state="disabled",
        )
        self.btn_split_failed.pack(side="right", padx=3)

        self.btn_retry_failed = ctk.CTkButton(
            frm_flt, text="Chạy lại đơn lỗi", height=26, width=116, corner_radius=8,
            fg_color="#ffffff", hover_color="#f8fafc", border_width=1, border_color="#e2e8f0",
            text_color="#334155", font=("Segoe UI", 9, "bold"),
            command=lambda: self._start_wms_thread(retry_failed_only=True), state="disabled",
        )
        self.btn_retry_failed.pack(side="right", padx=3)

        # Multi-batch notebook container (row=2, chiếm hết phần còn lại)
        frm_nb_wrap = tk.Frame(card_tbl, bg="#ffffff")
        frm_nb_wrap.grid(row=2, column=0, sticky="nsew", padx=10, pady=(0, 6))
        frm_nb_wrap.columnconfigure(0, weight=1)
        frm_nb_wrap.rowconfigure(0, weight=1)

        self.batch_notebook = ttk.Notebook(frm_nb_wrap)
        self.batch_notebook.pack(fill="both", expand=True)
        self.batch_notebook.bind("<<NotebookTabChanged>>", self._on_batch_tab_change)
        self.batch_notebook.bind("<Button-3>", self._on_batch_tab_right_click)
        self.batch_notebook.bind("<Button-2>", self._on_batch_tab_right_click)

        self._add_batch_tab(1)
        self._plus_tab_frame = ttk.Frame(self.batch_notebook)
        self.batch_notebook.add(self._plus_tab_frame, text="  + Lô Mới  ")

        # Drawer Nhật Ký WMS (ẩn mặc định để bảng đơn rộng rãi; bấm '📋 Nhật ký' để bật/tắt)
        self._log_drawer_visible = False
        self.frm_log_drawer = ctk.CTkFrame(card_tbl, fg_color="#0f172a", corner_radius=6)
        self.frm_log_drawer.grid(row=3, column=0, sticky="ew", padx=10, pady=(0, 6))
        self.txt_wms_log = ctk.CTkTextbox(
            self.frm_log_drawer, height=96, corner_radius=6,
            font=("Consolas", 10), fg_color="#0f172a", text_color="#34d399",
        )
        self.txt_wms_log.pack(fill="both", expand=True, padx=4, pady=4)
        self.frm_log_drawer.grid_remove()

        # ── Bottom Status Bar & Action Buttons (Clean White Footer) ──
        frm_bot = ctk.CTkFrame(parent, corner_radius=12, fg_color="#ffffff", border_width=1, border_color="#e2e8f0")
        frm_bot.grid(row=3, column=0, sticky="ew", pady=(2, 0))

        self.lbl_stat_ord = ctk.CTkLabel(
            frm_bot, text="Đơn đã scan: 0",
            font=("Segoe UI", 10, "bold"), text_color="#ee4d2d",
            fg_color="#fff1ed", corner_radius=10, padx=12, pady=4,
        )
        self.lbl_stat_ord.pack(side="left", padx=(12, 6), pady=8)

        self.lbl_stat_sku = ctk.CTkLabel(
            frm_bot, text="SKU nhận: 0",
            font=("Segoe UI", 10, "bold"), text_color="#15803d",
            fg_color="#dcfce7", corner_radius=10, padx=12, pady=4,
        )
        self.lbl_stat_sku.pack(side="left", padx=(0, 8), pady=8)

        self.lbl_stat_data = ctk.CTkLabel(
            frm_bot, text="Data WMS: chưa tải",
            font=("Segoe UI", 10), text_color="#64748b",
        )
        self.lbl_stat_data.pack(side="left", padx=8, pady=8)

        btn_exp = ctk.CTkButton(
            frm_bot, text="Xuất Excel",
            command=self._export_excel, width=106, height=36,
            fg_color="#ffffff", hover_color="#f8fafc",
            border_width=1, border_color="#e2e8f0", text_color="#0f172a",
            font=("Segoe UI", 10, "bold"), corner_radius=8,
        )
        btn_exp.pack(side="right", padx=(4, 12), pady=8)

        self.btn_wms = ctk.CTkButton(
            frm_bot, text="▶  RUN WMS (QC → RECEIVE)",
            command=self._start_wms_thread, width=220, height=36,
            fg_color="#ee4d2d", hover_color="#d73211",
            text_color="#ffffff", font=("Segoe UI", 11, "bold"), corner_radius=8,
        )
        self.btn_wms.pack(side="right", padx=4, pady=8)

        self.btn_stop = ctk.CTkButton(
            frm_bot, text="Dừng",
            command=self._stop_wms, width=74, height=36,
            fg_color="#ffffff", hover_color="#f8fafc",
            border_width=1, border_color="#e2e8f0", text_color="#334155",
            font=("Segoe UI", 10, "bold"), corner_radius=8, state="disabled",
        )
        self.btn_stop.pack(side="right", padx=4, pady=8)

        self.btn_fill_curr = ctk.CTkButton(
            frm_bot, text="Nhận đủ đơn này",
            command=self._set_current_order_full, width=140, height=36,
            fg_color="#ecfdf5", hover_color="#dcfce7",
            border_width=1, border_color="#bbf7d0", text_color="#15803d",
            font=("Segoe UI", 10, "bold"), corner_radius=8,
        )
        self.btn_fill_curr.pack(side="right", padx=4, pady=8)

    def _load_sku_image_async(self, img_url: str):
        """Tải ảnh sản phẩm trong background thread và hiển thị TO RÕ lên khung preview."""
        if not hasattr(self, "lbl_sku_img") or not img_url:
            return
        if not hasattr(self, "_img_cache"):
            self._img_cache = {}
        if not hasattr(self, "_pil_img_cache"):
            self._pil_img_cache = {}

        self._current_img_url = img_url

        if img_url in self._img_cache:
            try:
                self.lbl_sku_img.configure(image=self._img_cache[img_url], text="")
            except Exception:
                pass
            return

        def _worker():
            try:
                import io
                import requests
                from PIL import Image
                resp = requests.get(img_url, timeout=5)
                if resp.status_code == 200:
                    full_pil = Image.open(io.BytesIO(resp.content)).convert("RGB")
                    thumb_pil = full_pil.copy()
                    thumb_pil.thumbnail((256, 215), Image.Resampling.LANCZOS)

                    def _apply_img():
                        try:
                            if not hasattr(self, "lbl_sku_img") or not self.lbl_sku_img.winfo_exists():
                                return
                            if len(self._pil_img_cache) >= 40:
                                oldest_k = next(iter(self._pil_img_cache))
                                self._pil_img_cache.pop(oldest_k, None)
                            if len(self._img_cache) >= 40:
                                oldest_k2 = next(iter(self._img_cache))
                                self._img_cache.pop(oldest_k2, None)
                            self._pil_img_cache[img_url] = full_pil
                            ctk_img = ctk.CTkImage(light_image=thumb_pil, dark_image=thumb_pil, size=thumb_pil.size)
                            self._img_cache[img_url] = ctk_img
                            if getattr(self, "_current_img_url", "") == img_url:
                                self.lbl_sku_img.configure(image=ctk_img, text="")
                        except Exception:
                            pass

                    if hasattr(self, "_enqueue_ui_event"):
                        self._enqueue_ui_event({"type": "callable", "fn": _apply_img})
                    else:
                        self.root.after(0, _apply_img)
            except Exception:
                pass

        threading.Thread(target=_worker, daemon=True).start()

    def _get_or_fetch_row_thumb(self, img_url: str, iid: str, tree):
        """Lấy thumbnail 36x36 cho dòng Treeview từ cache hoặc tải bất đồng bộ."""
        if not img_url:
            return ""
        if not hasattr(self, "_tree_thumb_cache"):
            self._tree_thumb_cache = {}
        if img_url in self._tree_thumb_cache:
            return self._tree_thumb_cache[img_url]

        pil_cache = getattr(self, "_pil_img_cache", None)
        if pil_cache and img_url in pil_cache:
            try:
                from PIL import Image, ImageTk
                thumb_pil = pil_cache[img_url].copy()
                thumb_pil.thumbnail((36, 36), Image.Resampling.LANCZOS)
                photo = ImageTk.PhotoImage(thumb_pil)
                if len(self._tree_thumb_cache) >= 80:
                    self._tree_thumb_cache.pop(next(iter(self._tree_thumb_cache)), None)
                self._tree_thumb_cache[img_url] = photo
                return photo
            except Exception:
                return ""

        if not hasattr(self, "_tree_thumb_pending"):
            self._tree_thumb_pending = {}
        already_pending = img_url in self._tree_thumb_pending
        self._tree_thumb_pending.setdefault(img_url, []).append((tree, iid))
        if already_pending:
            return ""

        def _worker():
            try:
                import io
                import requests
                from PIL import Image, ImageTk
                resp = requests.get(img_url, timeout=5)
                if resp.status_code != 200:
                    self._tree_thumb_pending.pop(img_url, None)
                    return
                full_pil = Image.open(io.BytesIO(resp.content)).convert("RGB")
                thumb_pil = full_pil.copy()
                thumb_pil.thumbnail((36, 36), Image.Resampling.LANCZOS)

                def _apply_thumb():
                    try:
                        if not hasattr(self, "_pil_img_cache"):
                            self._pil_img_cache = {}
                        if len(self._pil_img_cache) >= 40:
                            self._pil_img_cache.pop(next(iter(self._pil_img_cache)), None)
                        self._pil_img_cache[img_url] = full_pil

                        if not hasattr(self, "_tree_thumb_cache"):
                            self._tree_thumb_cache = {}
                        if len(self._tree_thumb_cache) >= 80:
                            self._tree_thumb_cache.pop(next(iter(self._tree_thumb_cache)), None)
                        photo = ImageTk.PhotoImage(thumb_pil)
                        self._tree_thumb_cache[img_url] = photo

                        targets = self._tree_thumb_pending.pop(img_url, [])
                        for t, r_iid in targets:
                            try:
                                if t.winfo_exists() and t.exists(r_iid):
                                    t.item(r_iid, image=photo)
                            except Exception:
                                pass
                    except Exception:
                        self._tree_thumb_pending.pop(img_url, None)

                if hasattr(self, "_enqueue_ui_event"):
                    self._enqueue_ui_event({"type": "callable", "fn": _apply_thumb})
                else:
                    self.root.after(0, _apply_thumb)
            except Exception:
                self._tree_thumb_pending.pop(img_url, None)

        threading.Thread(target=_worker, daemon=True).start()
        return ""

    def _open_large_sku_image(self):
        """Mở cửa sổ phóng to ảnh sản phẩm (600x600) khi người dùng click vào khung ảnh."""
        img_url = getattr(self, "_current_img_url", "")
        pil_cache = getattr(self, "_pil_img_cache", {})
        if not img_url or img_url not in pil_cache:
            return
        try:
            from PIL import Image
            top = ctk.CTkToplevel(self.root)
            top.title("🔍 Phóng To Ảnh Sản Phẩm (SKU Preview)")
            top.geometry("620x640")
            top.lift()
            top.attributes("-topmost", True)
            top.after(300, lambda: top.attributes("-topmost", False))
            top.focus_force()

            big_pil = pil_cache[img_url].copy()
            big_pil.thumbnail((580, 580), Image.Resampling.LANCZOS)
            big_ctk = ctk.CTkImage(light_image=big_pil, dark_image=big_pil, size=big_pil.size)
            lbl = ctk.CTkLabel(top, image=big_ctk, text="")
            lbl.image = big_ctk
            lbl.pack(fill="both", expand=True, padx=12, pady=12)
        except Exception:
            pass

    # =========================================================================
    # TAB 2: SKU BLOCK LIST
    # =========================================================================
    def _get_block_skus(self) -> set:
        content = self.txt_block.get("1.0", tk.END)
        return {line.strip() for line in content.splitlines() if line.strip()}

    def _save_sku_block(self):
        skus = list(self._get_block_skus())
        path = SKU_BLOCK_PATH
        try:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(skus, f, ensure_ascii=False, indent=2)
            self._refresh_sku_block_btn_badge()
            self._alert(f"Đã lưu {len(skus)} SKU block.", "SUCCESS")
        except Exception as e:
            self._alert(f"Lỗi lưu SKU block: {e}", "ERROR")

    def _load_sku_block(self):
        path = SKU_BLOCK_PATH
        if not os.path.exists(path):
            return
        try:
            with open(path, "r", encoding="utf-8") as f:
                skus = json.load(f)
            self.txt_block.delete("1.0", tk.END)
            self.txt_block.insert("1.0", "\n".join(skus))
            self._refresh_sku_block_btn_badge()
        except Exception:
            pass

    def _refresh_sku_block_btn_badge(self):
        if hasattr(self, "btn_sku_block"):
            cnt = len(self._get_block_skus())
            self.btn_sku_block.configure(text=f"⊘ SKU Block ({cnt})")

    def _open_sku_block_dialog(self):
        dlg = ctk.CTkToplevel(self.root)
        dlg.title("⊘ Danh sách SKU Block (Chặn)")
        dlg.geometry("380x420")
        dlg.transient(self.root)
        dlg.lift()
        dlg.focus_force()

        ctk.CTkLabel(dlg, text="⊘ SKU BLOCK (CHẶN)", font=("Segoe UI", 12, "bold"), text_color="#0f172a").pack(anchor="w", padx=14, pady=(12, 2))
        ctk.CTkLabel(dlg, text="Mỗi dòng 1 mã SKU cần chặn khi quét:", font=("Segoe UI", 10), text_color="#64748b").pack(anchor="w", padx=14, pady=(0, 6))

        txt_edit = ctk.CTkTextbox(dlg, font=("Consolas", 11), border_width=1, border_color="#cbd5e1", fg_color="#ffffff", text_color="#0f172a")
        txt_edit.pack(fill="both", expand=True, padx=14, pady=(0, 10))
        txt_edit.insert("1.0", self.txt_block.get("1.0", tk.END).strip())

        def _save_dlg():
            self.txt_block.delete("1.0", tk.END)
            self.txt_block.insert("1.0", txt_edit.get("1.0", tk.END).strip())
            self._save_sku_block()
            dlg.destroy()

        frm_b = ctk.CTkFrame(dlg, fg_color="transparent")
        frm_b.pack(fill="x", padx=14, pady=(0, 12))
        ctk.CTkButton(frm_b, text="Hủy", width=80, fg_color="#94a3b8", command=dlg.destroy).pack(side="right", padx=(6, 0))
        ctk.CTkButton(frm_b, text="💾 Lưu danh sách", width=140, fg_color="#2563eb", hover_color="#1d4ed8", font=("Segoe UI", 10, "bold"), command=_save_dlg).pack(side="right")

    def _on_pick_import_action(self, val: str):
        if hasattr(self, "cmb_import_menu"):
            self.cmb_import_menu.set("📥 Nhập dữ liệu ▾")
        if "Sync Web" in val:
            self._start_capture()
        elif "Tải file" in val:
            self._upload_file()
        elif "Nạp đơn" in val:
            self._load_orders_from_intransit_file()

    def _toggle_wms_log_drawer(self):
        self._log_drawer_visible = not getattr(self, "_log_drawer_visible", False)
        if self._log_drawer_visible:
            self.frm_log_drawer.grid()
            self.btn_toggle_log.configure(fg_color="#0f172a", text_color="#34d399")
        else:
            self.frm_log_drawer.grid_remove()
            self.btn_toggle_log.configure(fg_color="#f1f5f9", text_color="#334155")

    # =========================================================================
    # TAB 2: DATA LOADING & EXCEL PARSING
    # =========================================================================
    def _upload_file(self):
        path = filedialog.askopenfilename(
            title="Chọn file In-Transit từ WMS",
            filetypes=[("Excel files", "*.xlsx *.xls"), ("All files", "*.*")]
        )
        if not path:
            return
        self.btn_load.configure(state="disabled", text="⏳  Đang đọc file...")
        self.lbl_load.configure(text="Đang phân tích dữ liệu...", text_color="#d97706")
        threading.Thread(target=self._parse_file, args=(path,), daemon=True).start()

    def _on_toggle_auto_qty(self):
        is_on = bool(self.sw_auto_qty.get())
        if is_on:
            self.sw_auto_qty.configure(text_color="#059669")
            self._alert("Chế độ AUTO QC [BẬT]: Quét mã hộp sẽ tự động điền đủ số lượng luôn.", "SUCCESS")
        else:
            self.sw_auto_qty.configure(text_color="#475569")
            self._alert("Chế độ KIỂM TỪNG MÓN [BẬT]: Quét mã hộp sẽ hiện SL đơn (Receive = 0), sau đó quét từng SKU để kiểm đủ!", "INFO")

    def _set_current_order_full(self):
        if not self.current_tracking:
            self._alert("Chưa có đơn nào đang chọn/quét!", "WARN")
            return
        self._set_order_full(self.current_tracking)

    def _set_order_full(self, tracking: str):
        """Đặt toàn bộ SKU trong đơn này về nhận đủ (Receive Qty = Return Qty)."""
        count = 0
        for r in self.order_rows:
            if r["tracking"] == tracking and "OK" not in r["wms_status"]:
                r["receive_qty"] = r["return_qty"]
                r["check"] = "Đủ ✓"
                if "Lỗi" in r["wms_status"] or "Thiếu" in r["wms_status"]:
                    r["wms_status"] = ""
                count += 1
        self.error_trackings.discard(tracking)
        self._refresh_table()
        self._alert(f"✓ Đã nhận đủ toàn bộ ({count} SKU) cho đơn {tracking}!", "SUCCESS")
        self._sync_order_to_history(tracking)
        SoundService.beep_success()

    def _set_item_full(self, iid: str):
        target = next((r for r in self.order_rows if r["iid"] == iid), None)
        if not target:
            return
        target["receive_qty"] = target["return_qty"]
        target["check"] = "Đủ ✓"
        if "Lỗi" in target["wms_status"] or "Thiếu" in target["wms_status"]:
            target["wms_status"] = ""
        if not self._order_has_missing(target["tracking"]):
            self.error_trackings.discard(target["tracking"])
        self._refresh_table()
        self._alert(f"✓ Đã nhận đủ SKU {target['sku']}: SL = {target['return_qty']}", "SUCCESS")
        SoundService.beep_success()

    def _edit_row_qty(self, iid: str):
        target = next((r for r in self.order_rows if r["iid"] == iid), None)
        if not target:
            return
        if "OK" in target["wms_status"]:
            self._alert("Không thể sửa đơn đã xử lý hoàn tất WMS!", "WARN")
            return

        sku_display = target["sku"]
        if target.get("item_name"):
            sku_display = f"{target['sku']} ({target['item_name']})"

        prompt = (
            f"Đơn: {target['tracking']}\n"
            f"Món: {sku_display}\n"
            f"Số lượng theo WMS (Return Qty): {target['return_qty']}\n\n"
            f"Nhập số lượng nhận thực tế (Receive Qty):"
        )
        dialog = ctk.CTkInputDialog(text=prompt, title="Sửa Receive Qty")
        val_str = dialog.get_input()
        if val_str is None:
            return

        try:
            val_int = int(val_str.strip())
            if val_int < 0:
                raise ValueError()
        except Exception:
            messagebox.showerror("Lỗi", "Số lượng nhận phải là số nguyên >= 0!")
            return

        target["receive_qty"] = val_int
        eq = target["return_qty"]
        if isinstance(eq, int):
            if val_int == eq:
                target["check"] = "Đủ ✓"
                if "Lỗi" in target["wms_status"] or "Thiếu" in target["wms_status"]:
                    target["wms_status"] = ""
                if not self._order_has_missing(target["tracking"]):
                    self.error_trackings.discard(target["tracking"])
            elif val_int > eq:
                target["check"] = f"Lỗi/Dư ({val_int}>{eq})"
                self.error_trackings.add(target["tracking"])
            else:
                target["check"] = f"Đang kiểm {val_int}/{eq}" if val_int > 0 else f"Chờ kiểm (0/{eq})"

        self._refresh_table()
        self._alert(f"Đã cập nhật SKU {target['sku']}: Nhận {val_int}/{eq}", "SUCCESS")

    def _on_tree_double_click(self, event):
        region = self.tree.identify_region(event.x, event.y)
        col    = self.tree.identify_column(event.x)
        if col == "#10":
            return
        iid = self.tree.identify_row(event.y)
        if iid:
            target = next((r for r in self.order_rows if r["iid"] == iid), None)
            if col == "#0":
                if target and target.get("image"):
                    self._load_sku_image_async(target["image"])
                self._open_large_sku_image()
            elif col in ("#8", "#9"):
                self._show_onhand_locations_dialog(iid)
            elif col == "#6" and target and (int(target.get("sku_quality", 0) or 0) == 1 or getattr(self, "_qc_page_mode", "GOOD") == "DAMAGE"):
                self._edit_row_damage_info(iid)
            else:
                self._edit_row_qty(iid)

    # =========================================================================
    # TAB 2: DUAL-WORKSPACE (GOOD vs DAMAGE) & ODD/EVEN BOX GUARD (v5.1)
    # =========================================================================
    def _get_selected_damage_type(self) -> int:
        if hasattr(self, "cmb_damage_type"):
            try:
                return int(self.cmb_damage_type.get().split(" - ")[0].strip())
            except Exception:
                pass
        return DEFAULT_DAMAGE_TYPE

    def _get_selected_damage_degree(self) -> int:
        if hasattr(self, "cmb_damage_degree"):
            try:
                return int(self.cmb_damage_degree.get().split(" - ")[0].strip())
            except Exception:
                pass
        return DEFAULT_DAMAGE_DEGREE

    def _get_selected_damage_remark(self) -> str:
        if hasattr(self, "ent_damage_remark"):
            try:
                return self.ent_damage_remark.get().strip()
            except Exception:
                pass
        return ""

    def _set_quick_damage_remark(self, remark_text: str):
        if hasattr(self, "ent_damage_remark"):
            self.ent_damage_remark.delete(0, tk.END)
            self.ent_damage_remark.insert(0, remark_text)
        self._on_damage_preset_change()

    def _on_damage_preset_change(self, val=None):
        if hasattr(self, "_batch_states") and self._batch_states and 0 <= self._active_batch < len(self._batch_states):
            s = self._batch_states[self._active_batch]
            if s.get("quality_mode", "GOOD") == "DAMAGE":
                s["damage_type"] = self._get_selected_damage_type()
                s["damage_degree"] = self._get_selected_damage_degree()
                s["remark"] = self._get_selected_damage_remark()

    def _apply_damage_preset_to_active_batch(self):
        if not self._batch_states:
            return
        d_type = self._get_selected_damage_type()
        d_deg = self._get_selected_damage_degree()
        d_rem = self._get_selected_damage_remark()
        s = self._batch_states[self._active_batch]
        s["quality_mode"] = "DAMAGE"
        s["damage_type"] = d_type
        s["damage_degree"] = d_deg
        s["remark"] = d_rem
        updated = 0
        for r in self.order_rows:
            if r.get("wms_state") not in ("DONE_PRIMARY", "DONE_FALLBACK") and "OK" not in str(r.get("wms_status", "")):
                r["sku_quality"] = 1
                r["damage_type"] = d_type
                r["damage_degree"] = d_deg
                r["remark"] = d_rem
                updated += 1
        self._refresh_table()
        badge = format_damage_badge(d_type, d_deg, d_rem)
        self._alert(f"⚡ Đã áp dụng cấu hình Damage [{badge}] cho {updated} dòng SKU trong Lô {s.get('batch_num', 1)}!", "SUCCESS")

    def _refresh_box_preset_options(self):
        if not hasattr(self, "cmb_box_preset"):
            return
        wh = (self.cmb_wh.get() if hasattr(self, "cmb_wh") else "VNDL").strip().upper()
        is_dmg = getattr(self, "_qc_page_mode", "GOOD") == "DAMAGE"
        if is_dmg:
            header = f"Rổ Chẵn {wh}..."
            boxes = list(DAMAGE_BOX_PRESETS.get(wh, DAMAGE_BOX_PRESETS["VNDL"]))
        else:
            header = f"Rổ Lẻ {wh}..."
            boxes = list(GOOD_BOX_PRESETS.get(wh, GOOD_BOX_PRESETS["VNDL"]))
        self.cmb_box_preset.configure(values=[header] + boxes)
        self.cmb_box_preset.set(header)

    def _on_pick_box_preset(self, val: str):
        if not val or "..." in val:
            return
        curr = self._batch_states[self._active_batch] if getattr(self, "_batch_states", None) else {}
        if curr.get("is_box_locked") or curr.get("is_running"):
            self._alert("⚠️ Mã Box hiện đang khóa hoặc đang chạy! Mở khóa trước khi đổi rổ.", "WARN")
            self._refresh_box_preset_options()
            return
        self.ent_box.configure(state="normal")
        self.ent_box.delete(0, tk.END)
        self.ent_box.insert(0, val.strip().upper())
        curr["box_id"] = val.strip().upper()
        self._update_box_parity_badge()
        self._refresh_box_preset_options()

    def _on_box_entry_change(self, event=None):
        self._update_box_parity_badge()

    def _update_box_parity_badge(self):
        if not hasattr(self, "lbl_box_parity") or not hasattr(self, "ent_box"):
            return
        box_val = self.ent_box.get().strip().upper()
        is_dmg = getattr(self, "_qc_page_mode", "GOOD") == "DAMAGE"
        if not box_val:
            if is_dmg:
                self.lbl_box_parity.configure(text="🔴 Cần Rổ Chẵn", fg_color="#fee2e2", text_color="#991b1b")
            else:
                self.lbl_box_parity.configure(text="🟢 Cần Rổ Lẻ", fg_color="#dcfce7", text_color="#166534")
            return
        parity = get_box_parity(box_val)
        if parity == "ODD":
            if is_dmg:
                self.lbl_box_parity.configure(text="⚠️ Rổ Lẻ (Sai!)", fg_color="#fef3c7", text_color="#b45309")
            else:
                self.lbl_box_parity.configure(text="🟢 Rổ Lẻ (OK)", fg_color="#dcfce7", text_color="#166534")
        elif parity == "EVEN":
            if is_dmg:
                self.lbl_box_parity.configure(text="🔴 Rổ Chẵn (OK)", fg_color="#fee2e2", text_color="#991b1b")
            else:
                self.lbl_box_parity.configure(text="⚠️ Rổ Chẵn (Sai!)", fg_color="#fef3c7", text_color="#b45309")
        else:
            self.lbl_box_parity.configure(text="❓ Chưa rõ", fg_color="#f1f5f9", text_color="#475569")

    def _switch_qc_page_mode(self, mode: str, switch_batch_tab: bool = True):
        mode = "DAMAGE" if str(mode).upper() == "DAMAGE" else "GOOD"
        if hasattr(self, "_save_active_batch_state"):
            self._save_active_batch_state()
        if hasattr(self, "_batch_states") and self._batch_states and 0 <= self._active_batch < len(self._batch_states):
            cur_m = self._batch_states[self._active_batch].get("quality_mode", "GOOD")
            self._last_batch_idx_by_mode[cur_m] = self._active_batch

        self._qc_page_mode = mode
        is_dmg = (mode == "DAMAGE")

        if hasattr(self, "frm_damage_bar"):
            if is_dmg:
                self.frm_damage_bar.grid()
            else:
                self.frm_damage_bar.grid_remove()

        if hasattr(self, "card_cfg"):
            self.card_cfg.configure(border_color="#fca5a5" if is_dmg else "#e2e8f0")
        if hasattr(self, "lbl_box_title"):
            self.lbl_box_title.configure(
                text="Rổ Chẵn (Dmg):" if is_dmg else "Mã Box ID:",
                text_color="#991b1b" if is_dmg else "#1e293b",
            )
        if hasattr(self, "cmb_status"):
            self.cmb_status.set("Damage" if is_dmg else "Good")

        if switch_batch_tab and hasattr(self, "_batch_states") and self._batch_states:
            cur_s = self._batch_states[self._active_batch]
            if cur_s.get("quality_mode", "GOOD") != mode:
                target_idx = self._last_batch_idx_by_mode.get(mode)
                if target_idx is None or target_idx >= len(self._batch_states) or self._batch_states[target_idx].get("quality_mode", "GOOD") != mode:
                    target_idx = next((i for i, s in enumerate(self._batch_states) if s.get("quality_mode", "GOOD") == mode), None)
                if target_idx is not None:
                    self._restore_batch_state(target_idx)
                    try:
                        self.batch_notebook.select(target_idx)
                    except Exception:
                        pass
                else:
                    # Tạo Lô riêng cho chế độ mới để không bao giờ trộn chung đơn Good và đơn Damage
                    self.current_batch_num += 1
                    self._add_batch_tab(self.current_batch_num, quality_mode=mode)
                    new_s = self._batch_states[self._active_batch]
                    wh = (self.cmb_wh.get() if hasattr(self, "cmb_wh") else "VNDL").strip().upper()
                    prev_box = cur_s.get("box_id", "")
                    if is_dmg:
                        if prev_box and get_box_parity(prev_box) == "ODD":
                            new_s["box_id"] = suggest_paired_box(prev_box, to_damage=True, wh_code=wh)
                        else:
                            new_s["box_id"] = DAMAGE_BOX_PRESETS.get(wh, DAMAGE_BOX_PRESETS["VNDL"])[0]
                    else:
                        if prev_box and get_box_parity(prev_box) == "EVEN":
                            new_s["box_id"] = suggest_paired_box(prev_box, to_damage=False, wh_code=wh)
                        else:
                            new_s["box_id"] = GOOD_BOX_PRESETS.get(wh, GOOD_BOX_PRESETS["VNDL"])[0]
                    self._restore_batch_state(self._active_batch)

        self._refresh_box_preset_options()
        self._update_box_parity_badge()
        self._refresh_table()
        if is_dmg:
            self._alert(
                "🔴 [TRANG QC HÀNG DAMAGE - RỔ CHẴN] Chọn Rổ Chẵn (VD: RIB00124 / RIB00302), Loại Hư Hỏng & Mức Độ (%) rồi quét đơn!",
                "WARN",
            )
        else:
            self._alert(
                "🟢 [TRANG QC HÀNG GOOD - RỔ LẺ] Chọn Rổ Lẻ (VD: RIB00123 / RIB00301) rồi quét Mã Vận Đơn & SKU từng món!",
                "SUCCESS",
            )

    def _edit_row_damage_info(self, iid: str):
        target = next((r for r in self.order_rows if r["iid"] == iid), None)
        if not target:
            return
        if target.get("wms_state") in ("DONE_PRIMARY", "DONE_FALLBACK") or "OK" in str(target.get("wms_status", "")):
            self._alert("Không thể sửa đơn đã xử lý hoàn tất WMS!", "WARN")
            return

        dlg = ctk.CTkToplevel(self.root)
        dlg.title(f"🛠️ Cấu Hình QC Damage — Đơn {target['tracking']}")
        dlg.geometry("540x360")
        dlg.transient(self.root)
        dlg.lift()
        dlg.focus_force()

        ctk.CTkLabel(
            dlg,
            text=f"🔴 Đơn: {target['tracking']}  |  SKU: {target['sku']}",
            font=("Segoe UI", 12, "bold"), text_color="#991b1b",
        ).pack(anchor="w", padx=16, pady=(12, 8))

        cur_dt = int(target.get("damage_type", self._get_selected_damage_type()) or DEFAULT_DAMAGE_TYPE)
        cur_dd = int(target.get("damage_degree", self._get_selected_damage_degree()) or DEFAULT_DAMAGE_DEGREE)
        cur_rm = str(target.get("remark", self._get_selected_damage_remark()) or "")

        ctk.CTkLabel(dlg, text="1. Loại hư hỏng (Damage Type):", font=("Segoe UI", 10, "bold")).pack(anchor="w", padx=16)
        dt_vals = [label for _, label in DAMAGE_TYPES]
        dt_init = next((v for v in dt_vals if v.startswith(f"{cur_dt} - ")), dt_vals[0])
        cmb_dt = ctk.CTkOptionMenu(dlg, values=dt_vals, width=490)
        cmb_dt.set(dt_init)
        cmb_dt.pack(padx=16, pady=(2, 8))

        ctk.CTkLabel(dlg, text="2. Mức độ hư hỏng (Damage Degree %):", font=("Segoe UI", 10, "bold")).pack(anchor="w", padx=16)
        dd_vals = [label for _, label in DAMAGE_DEGREES]
        dd_init = next((v for v in dd_vals if v.startswith(f"{cur_dd} - ")), dd_vals[0])
        cmb_dd = ctk.CTkOptionMenu(dlg, values=dd_vals, width=490)
        cmb_dd.set(dd_init)
        cmb_dd.pack(padx=16, pady=(2, 8))

        ctk.CTkLabel(dlg, text="3. Ghi chú hư hỏng (Remark):", font=("Segoe UI", 10, "bold")).pack(anchor="w", padx=16)
        ent_rm = ctk.CTkEntry(dlg, width=490, placeholder_text="Nhập ghi chú tình trạng hàng hư hỏng...")
        if cur_rm:
            ent_rm.insert(0, cur_rm)
        ent_rm.pack(padx=16, pady=(2, 6))

        frm_chips = ctk.CTkFrame(dlg, fg_color="transparent")
        frm_chips.pack(fill="x", padx=16, pady=(0, 8))
        for chip in REMARK_QUICK_PRESETS[:6]:
            ctk.CTkButton(
                frm_chips, text=chip, height=22, width=74, corner_radius=4,
                fg_color="#fee2e2", hover_color="#fecaca", text_color="#991b1b", font=("Segoe UI", 9, "bold"),
                command=lambda t=chip: (ent_rm.delete(0, tk.END), ent_rm.insert(0, t)),
            ).pack(side="left", padx=2)

        var_apply_order = tk.BooleanVar(value=True)
        ctk.CTkCheckBox(
            dlg, text=f"Áp dụng cho toàn bộ SKU của đơn {target['tracking']}", variable=var_apply_order,
            font=("Segoe UI", 10, "bold"),
        ).pack(anchor="w", padx=16, pady=(2, 8))

        def _save_dmg():
            new_dt = int(cmb_dt.get().split(" - ")[0].strip())
            new_dd = int(cmb_dd.get().split(" - ")[0].strip())
            new_rm = ent_rm.get().strip()
            for r in self.order_rows:
                if (var_apply_order.get() and r["tracking"] == target["tracking"]) or (r["iid"] == iid):
                    r["sku_quality"] = 1
                    r["damage_type"] = new_dt
                    r["damage_degree"] = new_dd
                    r["remark"] = new_rm
            dlg.destroy()
            self._refresh_table()
            self._alert(f"✓ Đã cập nhật Damage {format_damage_badge(new_dt, new_dd, new_rm)} cho đơn {target['tracking']}!", "SUCCESS")

        frm_btn = ctk.CTkFrame(dlg, fg_color="transparent")
        frm_btn.pack(fill="x", padx=16, pady=(4, 12))
        ctk.CTkButton(frm_btn, text="Hủy", width=90, fg_color="#94a3b8", command=dlg.destroy).pack(side="right", padx=4)
        ctk.CTkButton(frm_btn, text="💾 Lưu Cấu Hình Damage", width=180, fg_color="#dc2626", hover_color="#b91c1c", font=("Segoe UI", 10, "bold"), command=_save_dmg).pack(side="right", padx=4)

    @staticmethod
    def _clean_code_str(val) -> str:
        """Làm sạch & chuẩn hóa chuỗi mã vạch/SKU (loại bỏ .0, ký tự điều khiển, dấu tiếng Việt Unikey)."""
        if val is None:
            return ""
        import unicodedata
        s = str(val).strip()
        if s.lower() in ("nan", "none", "null", "-", ""):
            return ""
        s = re.sub(r"[\x00-\x1f\x7f]+", "", s)
        s = s.replace("đ", "d").replace("Đ", "D")
        s = "".join(ch for ch in unicodedata.normalize("NFKD", s) if not unicodedata.combining(ch))
        return re.sub(r"\.0$", "", s).strip()

    def _parse_file(self, path: str):
        if not PANDAS_OK:
            self.root.after(0, lambda: messagebox.showerror("Lỗi", "Chưa cài đặt pandas!"))
            return
        try:
            df_raw = pd.read_excel(path, header=None)

            # 1. Tìm dòng tiêu đề (Header row) trong 7 dòng đầu tiên
            header_row_idx = 0
            best_match_count = 0
            for r in range(min(7, len(df_raw))):
                row_str = " ".join([str(v).lower().strip() for v in df_raw.iloc[r].dropna()])
                matches = 0
                if any(k in row_str for k in ["tracking", "vận đơn", "van don", "lm", "mã đơn", "order_sn", "sheet_id"]):
                    matches += 1
                if any(k in row_str for k in ["sku", "mã sản phẩm", "mã hàng", "item_sku", "product"]):
                    matches += 1
                if any(k in row_str for k in ["qty", "số lượng", "quantity", "return_qty", "sl"]):
                    matches += 1
                if matches > best_match_count:
                    best_match_count = matches
                    header_row_idx = r

            df = df_raw.iloc[header_row_idx + 1:].copy()
            df.columns = [str(c).strip() for c in df_raw.iloc[header_row_idx]]

            # 2. Nhận diện các cột thông minh (loại trừ 100% cột giá tiền)
            PRICE_KEYWORDS = [
                "price", "giá", "gia", "đơn giá", "don gia", "cost", "tiền", "tien",
                "amount", "total", "fee", "phí", "phi", "discount", "chiết khấu",
                "chiet khau", "trợ giá", "tro gia", "rebate", "voucher", "thành tiền",
                "thanh tien", "tổng tiền", "tong tien", "doanh thu", "subtotal"
            ]

            def is_price_col(name: str) -> bool:
                nl = str(name).lower().strip()
                return any(p in nl for p in PRICE_KEYWORDS)

            col_tracking = None
            col_asn = None
            col_return_tn = None
            col_sku = None
            col_qty = None
            col_name = None
            upc_cols = []
            col_item_id = None
            col_model_id = None

            for col in df.columns:
                cname = str(col).lower().strip()
                if not col_asn and any(k in cname for k in ["return asn", "asn", "inbound_id", "inbound id"]):
                    col_asn = col
                if not col_return_tn and cname in ("return tn", "return_tn"):
                    col_return_tn = col
                if not col_tracking and any(k in cname for k in ["lm tracking", "tracking", "mã vận đơn", "vận đơn", "sheet_id", "waybill", "awb"]):
                    col_tracking = col
                if not col_qty and any(k in cname for k in ["return qty", "return_qty", "expected_qty", "qty", "số lượng", "quantity", "so luong", "sl hoàn", "sl trả"]):
                    col_qty = col
                if not col_name and any(k in cname for k in ["sku name", "sku_name", "item_name", "item name", "product_name", "product name", "tên sản phẩm", "tên hàng", "tên hàng hóa", "tên sku"]):
                    col_name = col
                if any(k in cname for k in ["upc", "barcode", "mã vạch"]):
                    upc_cols.append(col)
                if not col_item_id and any(k in cname for k in ["item id", "item_id", "id sản phẩm", "itemid"]):
                    col_item_id = col
                if not col_model_id and any(k in cname for k in ["model id", "model_id", "variation id", "variation_id", "id phân loại", "modelid"]):
                    col_model_id = col

            # 2.1 Ưu tiên 1: Cột định danh SKU cụ thể (loại trừ giá tiền và cột tên/loại/chất lượng)
            for col in df.columns:
                cname = str(col).lower().strip()
                if is_price_col(cname) or any(x in cname for x in ["name", "tên", "type", "loại", "quality", "chất lượng"]):
                    continue
                if cname == "sku" or any(k in cname for k in [
                    "sku_id", "sku id", "skuid", "item_sku", "item sku",
                    "variation_sku", "variation sku", "shopee sku", "shopee_sku",
                    "item_model_id", "item model id", "mã sku", "product_sku", "product sku"
                ]):
                    col_sku = col
                    break

            # 2.2 Quét nội dung thực tế (Data-driven): tìm cột chứa định dạng item_model: ví dụ 5741970598_260197106846
            sku_item_model_regex = re.compile(r'^\d{6,}_\d{6,}$')
            if not col_sku:
                for col in df.columns:
                    if is_price_col(str(col)):
                        continue
                    sample_vals = df[col].dropna().astype(str).str.strip().head(50).tolist()
                    matched_cnt = sum(1 for v in sample_vals if sku_item_model_regex.match(v))
                    if matched_cnt > 0:
                        col_sku = col
                        break

            # 2.3 Fallback theo vị trí cột chuẩn của Shopee WMS In-Transit
            if col_tracking is None:
                col_tracking = df.columns[15] if len(df.columns) > 15 else df.columns[0]
            if col_sku is None and not (col_item_id and col_model_id):
                for idx in (32, 33, 34, 31, 30, 35, 28, 25):
                    if idx < len(df.columns) and not is_price_col(str(df.columns[idx])):
                        col_sku = df.columns[idx]
                        break
            if col_qty is None and len(df.columns) > 41:
                col_qty = df.columns[41]
            if col_name is None and len(df.columns) > 33:
                col_name = df.columns[33]

            for c_idx in (38, 39, 40):
                if c_idx < len(df.columns) and df.columns[c_idx] not in upc_cols:
                    upc_cols.append(df.columns[c_idx])

            if col_sku is None and not (col_item_id and col_model_id):
                expected = {}
                for _, row in df.iterrows():
                    trk = self._clean_code_str(row[col_tracking])
                    if trk:
                        expected[trk] = []
                self.expected_data = expected
                n_orders = len(expected)
                self.root.after(0, lambda: self._on_load_ok(n_orders, 0, only_tracking=True))
                return

            # 3. Xử lý Merged Cells (ffill cho mã vận đơn để bảo toàn mọi món trong đơn Combo)
            tracking_s = df[col_tracking].apply(self._clean_code_str).replace("", None).ffill()
            asn_s = df[col_asn].apply(self._clean_code_str).replace("", None).ffill() if col_asn else pd.Series([None] * len(df), index=df.index)
            rtn_s = df[col_return_tn].apply(self._clean_code_str).replace("", None).ffill() if col_return_tn else pd.Series([None] * len(df), index=df.index)

            if col_item_id and col_model_id and (col_sku is None or col_sku in (col_item_id, col_model_id)):
                item_vals = df[col_item_id].apply(self._clean_code_str)
                model_vals = df[col_model_id].apply(self._clean_code_str)
                sku_s = item_vals.combine(model_vals, lambda itm, mdl: f"{itm}_{mdl}" if itm and mdl else (itm or mdl))
            elif col_sku:
                sku_s = df[col_sku].apply(self._clean_code_str)
            else:
                sku_s = pd.Series([""] * len(df), index=df.index)

            name_s = df[col_name].astype(str).str.strip().replace(["nan", "None", "NaN", "null"], "") if col_name else pd.Series([""] * len(df), index=df.index)
            qty_s = pd.to_numeric(df[col_qty], errors="coerce").fillna(1).astype(int) if col_qty else pd.Series([1] * len(df), index=df.index)

            # 4. Gộp nhóm theo (tracking, sku) và lưu đầy đủ Barcodes + Alias (ASN / Return TN)
            upc_map = {}
            alias_map = {}
            agg = {}

            for idx_row in df.index:
                trk = tracking_s.loc[idx_row]
                asn_val = asn_s.loc[idx_row]
                rtn_val = rtn_s.loc[idx_row]
                if not trk and asn_val:
                    trk = asn_val
                if not trk:
                    continue

                if asn_val and asn_val != trk:
                    alias_map[asn_val] = trk
                    alias_map[asn_val.upper()] = trk
                if rtn_val and rtn_val != trk:
                    alias_map[rtn_val] = trk
                    alias_map[rtn_val.upper()] = trk
                alias_map[trk.upper()] = trk

                if not hasattr(self, "tracking_to_wh"):
                    self.tracking_to_wh = {}
                chk_wh = f"{asn_val} {trk}".upper()
                if "RIVNDB" in chk_wh:
                    self.tracking_to_wh[trk] = "VNDB"
                elif "RIVNDL" in chk_wh:
                    self.tracking_to_wh[trk] = "VNDL"

                sku = sku_s.loc[idx_row]
                if not sku or sku.lower() in ("nan", "none", "null", "item sku", "sku", "mã sku"):
                    continue

                item_name = name_s.loc[idx_row]
                ret_qty = max(1, int(qty_s.loc[idx_row]))

                row_barcodes = []
                # Nếu SKU có dạng item_id_model_id thì cho phép quét bằng cả item_id hoặc model_id
                if "_" in sku:
                    parts = [p.strip() for p in sku.split("_") if p.strip()]
                    row_barcodes.extend(parts)

                for uc in upc_cols:
                    raw_bc = self._clean_code_str(df.loc[idx_row, uc]) if uc in df.columns else ""
                    if raw_bc:
                        for part in raw_bc.replace(";", ",").split(","):
                            p = self._clean_code_str(part)
                            if p:
                                upc_map[p] = sku
                                upc_map[p.upper()] = sku
                                if p not in row_barcodes:
                                    row_barcodes.append(p)

                key = (trk, sku)
                if key not in agg:
                    agg[key] = {
                        "item_name": item_name,
                        "return_qty": ret_qty,
                        "barcodes": row_barcodes,
                    }
                else:
                    agg[key]["return_qty"] += ret_qty
                    if not agg[key]["item_name"] and item_name:
                        agg[key]["item_name"] = item_name
                    for bc in row_barcodes:
                        if bc not in agg[key]["barcodes"]:
                            agg[key]["barcodes"].append(bc)

            self.upc_map = upc_map
            self.alias_to_tracking = alias_map

            expected = {}
            for (t, s), info in agg.items():
                expected.setdefault(t, []).append({
                    "sku": s,
                    "item_name": info["item_name"],
                    "return_qty": info["return_qty"],
                    "barcodes": info["barcodes"],
                })

            self.expected_data = expected
            n_orders = len(expected)
            n_combos = sum(1 for items in expected.values() if len(items) > 1 or sum(x["return_qty"] for x in items) > 1)

            self.root.after(0, lambda: self._on_load_ok(n_orders, n_combos, only_tracking=False))
        except Exception as exc:
            self.root.after(0, lambda e=str(exc): self._on_load_err(e))

    def _on_load_ok(self, n_orders: int, n_combos: int, only_tracking: bool = False):
        if only_tracking:
            msg = f"Data: {n_orders} mã vận đơn (Tra cứu WMS real-time khi quét)"
            self.lbl_load.configure(text=msg, text_color="#0284c7")
            self.lbl_stat_data.configure(text=f"Data WMS: {n_orders} đơn (Tra WMS)", text_color="#0284c7")
            self._alert(f"Đã tải {n_orders} mã vận đơn! Sẵn sàng quét.", "INFO")
        else:
            msg = f"Data WMS: {n_orders} đơn ({n_combos} Combo) | Đã nạp {len(self.upc_map)} Barcode"
            self.lbl_load.configure(text=msg, text_color="#059669")
            self.lbl_stat_data.configure(text=f"Data WMS: {n_orders} đơn | {n_combos} Combo", text_color="#059669")
            self._alert(f"Tải thành công: {n_orders} đơn ({n_combos} đơn Combo/nhiều món)! Quét Mã Vận Đơn hộp rồi quét SKU từng món.", "SUCCESS")

        self.btn_load.configure(state="normal", text="↑  TẢI FILE IN-TRANSIT")

    def _on_load_err(self, err: str):
        self.lbl_load.configure(text="[✕] Lỗi tải data", text_color="#dc2626")
        self._append_wms_log(f"[LỖI ĐỌC FILE] {err}")
        self.btn_load.configure(state="normal", text="↑  TẢI FILE IN-TRANSIT")
        self._alert("Lỗi đọc file. Xem Nhật ký WMS.", "ERROR")

    def _clear_data(self):
        if not self.order_rows and not self.expected_data:
            return
        if not messagebox.askyesno("Xác nhận", "Xóa toàn bộ data In-Transit và danh sách đang quét?"):
            return

        self.expected_data.clear()
        self.upc_map.clear()
        if hasattr(self, "alias_to_tracking"):
            self.alias_to_tracking.clear()
        self.order_rows.clear()
        self._row_counter = 0
        self.current_tracking = ""
        self.scanned_trackings.clear()
        self.error_trackings.clear()

        for item in self.tree.get_children():
            self.tree.delete(item)

        self.lbl_load.configure(text="Trạng thái tải data: Chưa chạy", text_color="#64748b")
        self.lbl_stat_data.configure(text="Data WMS: Chưa tải", text_color="#64748b")
        self.lbl_stat_ord.configure(text="Đơn đã scan: 0")
        self.lbl_stat_sku.configure(text="SKU nhận: 0")
        self._refresh_table()
        if hasattr(self, "_auto_save_state"):
            self._auto_save_state(immediate=True)
        self._alert("Đã xóa toàn bộ data WMS. Sẵn sàng tải lại.", "SUCCESS")

    def _load_demo_data(self):
        demo_candidates = [
            os.path.join(DATA_DIR, "demo_intransit_sample.xlsx"),
            os.path.join(PROJECT_ROOT, "demo_intransit_sample.xlsx"),
            os.path.join(os.path.dirname(PROJECT_ROOT), "demo_intransit_sample.xlsx"),
        ]
        demo_path = next((p for p in demo_candidates if os.path.exists(p)), demo_candidates[0])
        if os.path.exists(demo_path):
            self.btn_load.configure(state="disabled", text="⏳  Đang đọc file mẫu...")
            self.lbl_load.configure(text="Đang phân tích file demo...", text_color="#d97706")
            threading.Thread(target=self._parse_file, args=(demo_path,), daemon=True).start()
        else:
            self.expected_data = {
                "SPXVN0345678901A": [{"sku": "SKU_AO_THUN_TRANG_M", "item_name": "Áo thun trắng Basic M", "return_qty": 1, "barcodes": ["893123456001"]}],
                "SPXVN0888899999K": [
                    {"sku": "SKU_CHAN_GA_CAY", "item_name": "Chân gà cay Tứ Xuyên", "return_qty": 20, "barcodes": ["893123456010"]},
                    {"sku": "SKU_NUOC_SOT_CHAM", "item_name": "Nước sốt chấm chua ngọt", "return_qty": 2, "barcodes": ["893123456011"]},
                    {"sku": "SKU_BANH_QUY_BO", "item_name": "Bánh quy bơ hộp thiếc", "return_qty": 2, "barcodes": ["893123456012"]}
                ],
                "SPXVN0987654321B": [
                    {"sku": "SKU_GIAY_SNEAKER_42", "item_name": "Giày Sneaker Nam Size 42", "return_qty": 1, "barcodes": ["893123456002"]},
                    {"sku": "SKU_TAT_VO_CO_CAO", "item_name": "Tất vớ cổ cao thể thao", "return_qty": 2, "barcodes": ["893123456003"]}
                ],
                "SPXVN0112233445C": [{"sku": "SKU_TAI_NGHE_BLUETOOTH", "item_name": "Tai nghe Bluetooth TWS", "return_qty": 1, "barcodes": ["893123456004"]}],
                "SPXVN0778899000D": [{"sku": "SKU_OP_LUNG_IPHONE_15", "item_name": "Ốp lưng iPhone 15 Pro Max", "return_qty": 3, "barcodes": ["893123456005"]}],
            }
            self.upc_map = {
                "893123456001": "SKU_AO_THUN_TRANG_M",
                "893123456010": "SKU_CHAN_GA_CAY",
                "893123456011": "SKU_NUOC_SOT_CHAM",
                "893123456012": "SKU_BANH_QUY_BO",
                "893123456002": "SKU_GIAY_SNEAKER_42",
                "893123456003": "SKU_TAT_VO_CO_CAO",
                "893123456004": "SKU_TAI_NGHE_BLUETOOTH",
                "893123456005": "SKU_OP_LUNG_IPHONE_15"
            }
            self._on_load_ok(5, 2, only_tracking=False)

    def _load_and_fill_demo_orders(self):
        """Nạp sẵn 2 đơn (1 Single, 1 Combo 24 món) đã quét đủ số lượng để người dùng chạy WMS ngay."""
        self._load_demo_data()

        if not self.ent_box.get().strip():
            self.ent_box.delete(0, tk.END)
            self.ent_box.insert(0, "BOX_DEMO_01")

        for item in self.tree.get_children():
            self.tree.delete(item)
        self.order_rows.clear()
        self.scanned_trackings.clear()
        self.error_trackings.clear()
        self._row_counter = 0

        t1 = "SPXVN0345678901A"
        self.scanned_trackings.add(t1)
        self._add_row(t1, "SKU_AO_THUN_TRANG_M", 1, 1, "Đủ ✓", "", is_combo=False, item_name="Áo thun trắng Basic M")

        t2 = "SPXVN0888899999K"
        self.scanned_trackings.add(t2)
        self._add_row(t2, "SKU_CHAN_GA_CAY", 20, 20, "Đủ ✓", "", is_combo=True, item_name="Chân gà cay Tứ Xuyên")
        self._add_row(t2, "SKU_NUOC_SOT_CHAM", 2, 2, "Đủ ✓", "", is_combo=True, item_name="Nước sốt chấm chua ngọt")
        self._add_row(t2, "SKU_BANH_QUY_BO", 2, 2, "Đủ ✓", "", is_combo=True, item_name="Bánh quy bơ hộp thiếc")

        self.current_tracking = t2
        self._refresh_table()
        self._alert("Đã nạp sẵn 2 đơn (1 Single, 1 Combo 24 món) nhận đủ! Bấm ▶ RUN WMS để xử lý.", "SUCCESS")
        SoundService.beep_success()

    # =========================================================================
    # TAB 2: QUÉT MÃ VẠCH (Quét Hộp -> Hiện Đơn & SL -> Quét từng SKU kiểm đủ)
    # =========================================================================
    def _find_matching_sku_rows(self, tracking: str, scanned_code: str) -> list[dict]:
        """Tìm tất cả các dòng SKU thuộc đơn `tracking` khớp với mã `scanned_code` (SKU ID, Model ID, Item ID, Barcode/UPC)."""
        if not tracking or not scanned_code:
            return []
        code_clean = self._clean_code_str(scanned_code)
        code_upper = code_clean.upper()
        mapped_sku = self.upc_map.get(code_clean) or self.upc_map.get(code_upper) or ""
        mapped_upper = mapped_sku.upper() if mapped_sku else ""

        rows_in_order = [r for r in self.order_rows if r["tracking"] == tracking]
        matched_rows = []

        for r in rows_in_order:
            r_sku = str(r["sku"]).strip()
            r_sku_upper = r_sku.upper()
            r_barcodes = [str(b).strip().upper() for b in r.get("barcodes", []) if b]

            # 1. Khớp trực tiếp SKU ID hoặc qua UPC Map hoặc qua danh sách Barcodes của dòng
            if (
                code_upper == r_sku_upper
                or (mapped_upper and mapped_upper == r_sku_upper)
                or code_upper in r_barcodes
            ):
                matched_rows.append(r)
                continue

            # 2. Khớp theo phần item_id hoặc model_id khi SKU có dạng item_id_model_id (VD: 10019914655_255772809073)
            if "_" in r_sku_upper:
                parts = [p.strip() for p in r_sku_upper.split("_") if p.strip()]
                if code_upper in parts or (mapped_upper and mapped_upper in parts):
                    matched_rows.append(r)
                    continue

            # 3. Nếu mã quét có dạng item_id_model_id mà trong bảng chỉ lưu model_id hoặc item_id
            if "_" in code_upper:
                c_parts = [p.strip() for p in code_upper.split("_") if p.strip()]
                if r_sku_upper in c_parts:
                    matched_rows.append(r)
                    continue

        return matched_rows

    def _resolve_tracking_alias(self, val: str) -> str | None:
        """Kiểm tra xem `val` có phải là LM Tracking Number, Return ASN hay Return TN đã nạp không."""
        if val in self.expected_data:
            return val
        alias_map = getattr(self, "alias_to_tracking", {})
        if val in alias_map:
            return alias_map[val]
        if val.upper() in alias_map:
            return alias_map[val.upper()]
        return None

    def _on_scan(self, event=None):
        val = self._clean_code_str(self.ent_scan.get())
        self.ent_scan.delete(0, tk.END)
        if not val:
            return

        # Chống bắn đúp cò súng máy quét (< 0.35s cùng 1 mã)
        now_m = time.monotonic()
        if (
            val == getattr(self, "_last_scan_code", None)
            and (now_m - float(getattr(self, "_last_scan_ts", 0.0))) < 0.35
        ):
            return
        self._last_scan_code = val
        self._last_scan_ts = now_m

        # 1. Nếu đang có đơn hiện tại (self.current_tracking), ưu tiên kiểm tra xem mã vừa bắn có khớp với SKU / Barcode nào của đơn hiện tại không!
        if self.current_tracking:
            matched_curr = self._find_matching_sku_rows(self.current_tracking, val)
            if matched_curr:
                self._scan_sku(val)
                return

        # 2. Nếu mã khớp trong expected_data hoặc alias (ASN / Return TN) -> Chắc chắn là Mã Vận Đơn của hộp
        resolved_trk = self._resolve_tracking_alias(val)
        if resolved_trk:
            self._scan_tracking(resolved_trk)
            return

        # 3. Nếu khớp UPC barcode map -> Chắc chắn là mã SKU
        if val in self.upc_map or val.upper() in self.upc_map:
            self._scan_sku(val)
            return

        # 4. Nhận diện tiền tố Mã Vận Đơn / Mã ASN đặc trưng của Shopee WMS (SPX, GHN, VN, LM, RIVN...)
        # Tuyệt đối KHÔNG dùng len(val) >= 12 để tránh nhận nhầm mã vạch EAN-13 (893...) hoặc SKU (item_id_model_id) thành vận đơn!
        val_up = val.upper()
        is_tracking_prefix = (
            val_up.startswith((
                "SPX", "VN", "LM", "SHP", "LEX", "JT", "GHN",
                "RIVN", "RI", "GYY", "GYR", "GY", "GRQ", "GR",
                "NJ", "NJV", "S-G", "SIN", "SPL", "SPCR", "TRACK"
            ))
            and "_" not in val_up
        )

        if is_tracking_prefix:
            self._scan_tracking(val)
        elif self.current_tracking:
            # Nếu đơn hiện tại ĐÃ ĐỦ hàng và mã vừa quét là mã chữ+số (không phải barcode thuần số / item_model)
            # -> đây là mã vận đơn mới, chuyển sang quét đơn mới thay vì gán nhầm thành SKU lạ của đơn cũ!
            if (
                not self._order_has_missing(self.current_tracking)
                and not val.isdigit()
                and "_" not in val
            ):
                self._scan_tracking(val)
            else:
                # Khi đang kiểm dở 1 đơn hàng, mọi mã khác bắn vào đều được kiểm tra như mã SKU của đơn đó
                self._scan_sku(val)
        else:
            self._scan_tracking(val)

    def _handle_wrong_wh_error(self, tracking: str, detected_wh: str, selected_wh: str):
        """Báo lỗi khi quét phải đơn của kho khác (VD đang chọn VNDL mà quét đơn VNDB)."""
        if tracking in self.scanned_trackings:
            self.scanned_trackings.remove(tracking)
        self.current_tracking = ""
        self.ent_scan.delete(0, tk.END)
        self._alert(f"❌ LỖI SAI KHO! Đơn {tracking} thuộc KHO {detected_wh}! (Bạn đang chọn kho {selected_wh})", "ERROR")
        SoundService.speak(f"Lỗi, đơn kho {detected_wh}")
        SoundService.beep_error()
        self._append_wms_log(f"⚠️ [LỖI SAI KHO] Đơn {tracking} thuộc kho {detected_wh}! Không thuộc kho {selected_wh} đang chọn -> Đã từ chối nhận đơn!")
        self._refresh_table()

    def _scan_tracking(self, val: str):
        if self.error_trackings:
            self._alert("Phải XÓA đơn lỗi hoặc kiểm/sửa đủ số lượng trước khi scan đơn hàng mới!", "ERROR")
            SoundService.beep_error()
            return

        if self.current_tracking and self._order_has_missing(self.current_tracking):
            self._mark_order_error(self.current_tracking)
            self._refresh_table()
            self._alert(
                f"Đơn {self.current_tracking} CHƯA KIỂM ĐỦ SỐ LƯỢNG! Hãy quét đủ SKU hoặc bấm '✓ Nhận đủ đơn này' / xóa đơn lỗi.",
                "ERROR"
            )
            SoundService.speak("Lỗi thiếu hàng")
            return

        resolved = self._resolve_tracking_alias(val)
        if resolved:
            val = resolved

        if val in self.scanned_trackings:
            self._alert(f"MÃ TRÙNG! Đơn {val} đã được scan trước đó.", "ERROR")
            SoundService.beep_error()
            return

        # Cảnh báo sớm nếu đơn đã từng vào Box thành công trong lịch sử
        try:
            if hasattr(self, "history_mgr") and self.history_mgr:
                prev = next((o for o in self.history_mgr.get_done_orders() if o.get("tracking") == val), None)
                if prev:
                    prev_box = prev.get("actual_box_id") or prev.get("box_id") or "?"
                    prev_at = prev.get("updated_at") or ""
                    self._append_wms_log(f"⚠️ [ĐÃ VÀO BOX TRƯỚC ĐÓ] Đơn {val} đã từng vào Box [{prev_box}] ({prev_at})")
                    SoundService.beep_physical_alert()
        except Exception:
            pass

        selected_wh = (self.cmb_wh.get() or "VNDL").strip().upper()

        # 1. Kiểm tra nhanh tiền tố ASN xem có lệch kho không
        val_up = val.upper().strip()
        if "RIVNDB" in val_up and selected_wh == "VNDL":
            self._handle_wrong_wh_error(val, "VNDB", selected_wh)
            return
        elif "RIVNDL" in val_up and selected_wh == "VNDB":
            self._handle_wrong_wh_error(val, "VNDL", selected_wh)
            return

        # 2. Kiểm tra nếu đơn đã có thông tin kho từ trước (Excel / Web Sync)
        known_wh = getattr(self, "tracking_to_wh", {}).get(val)
        if known_wh and selected_wh and known_wh != selected_wh:
            self._handle_wrong_wh_error(val, known_wh, selected_wh)
            return

        items = self.expected_data.get(val, [])

        # 3. Nếu chưa có trong file Excel, tra cứu trực tiếp qua API Shopee WMS
        has_session = self._has_valid_session() or bool(self.session_cookies.get("wms_user_skey") or self.session_cookies.get("csrftoken"))
        if not items and has_session:
            self._alert(f"Đang tra cứu đơn {val} trên WMS Shopee...", "INFO")
            self.root.update_idletasks()
            try:
                client = WMSApiClient(self.session_cookies, self.session_csrf, self.api_patterns, selected_wh, is_fake=self.is_fake_mode)
                asn, task_id, wms_items = client.fetch_order_skus(val)

                detected_wh = client.active_wh
                if asn:
                    if "RIVNDB" in asn.upper():
                        detected_wh = "VNDB"
                    elif "RIVNDL" in asn.upper():
                        detected_wh = "VNDL"

                # KIỂM TRA SAI KHO: Nếu đơn thuộc kho kia, từ chối nhận và báo lỗi ngay!
                if detected_wh and selected_wh and detected_wh != selected_wh:
                    client.switch_warehouse(selected_wh)
                    self._handle_wrong_wh_error(val, detected_wh, selected_wh)
                    return

                if asn:
                    if not hasattr(self, "tracking_to_asn"):
                        self.tracking_to_asn = {}
                    self.tracking_to_asn[val] = asn

                if task_id:
                    if not hasattr(self, "tracking_to_task_id"):
                        self.tracking_to_task_id = {}
                    self.tracking_to_task_id[val] = task_id
                    if asn:
                        self.tracking_to_task_id[asn] = task_id

                if wms_items:
                    items = wms_items
                    self.expected_data[val] = items
                    if asn and asn != val:
                        self.alias_to_tracking[asn] = val
                        self.alias_to_tracking[asn.upper()] = val
                    for it in items:
                        s_code = it.get("sku", "")
                        for bc in it.get("barcodes", []):
                            if bc and s_code:
                                self.upc_map[bc] = s_code
                                self.upc_map[bc.upper()] = s_code
                    if not hasattr(self, "tracking_to_wh"):
                        self.tracking_to_wh = {}
                    if detected_wh:
                        self.tracking_to_wh[val] = detected_wh
                        if asn:
                            self.tracking_to_wh[asn] = detected_wh
                    self.session_cookies = dict(client.cookies)
                    self.session_csrf = client.csrf
            except Exception as e:
                print(f"[WMS Lookup Error]: {e}")

        # Chỉ ghi nhận vào danh sách sau khi đã kiểm tra kho hợp lệ
        self.current_tracking = val
        self.scanned_trackings.add(val)

        total_skus = len(items)
        total_qty = sum(int(it.get("return_qty", 1)) for it in items)
        is_combo = (total_skus > 1) or (total_qty > 1)

        # Kiểm tra chế độ: Mặc định auto_fill = False (Receive Qty = 0, chờ người dùng quét kiểm từng SKU)
        auto_fill = bool(self.sw_auto_qty.get()) if hasattr(self, "sw_auto_qty") else False

        last_iid = None
        if items:
            for item in items:
                sku_badge = item["sku"]
                item_name = item.get("item_name", "")
                ret_q = int(item.get("return_qty", 1))
                barcodes = list(item.get("barcodes", []))
                if "_" in sku_badge:
                    for p in sku_badge.split("_"):
                        if p.strip() and p.strip() not in barcodes:
                            barcodes.append(p.strip())

                recv_q = ret_q if auto_fill else 0
                chk_status = "Đủ ✓" if auto_fill else f"Chờ kiểm (0/{ret_q})"
                last_iid = self._add_row(
                    val, sku_badge, ret_q, recv_q, chk_status, "",
                    is_combo=is_combo, item_name=item_name, barcodes=barcodes,
                    image=item.get("image", "")
                )

            # Tải ảnh sản phẩm của SKU đầu tiên & tra cứu Khu / Vị trí (On-Hand) chạy ngầm
            if items and items[0].get("image"):
                self._load_sku_image_async(items[0]["image"])
            self._lookup_onhand_locations_async(val, items, selected_wh)

            if auto_fill:
                if is_combo:
                    SoundService.speak(f"Đơn combo, đủ {total_qty} món")
                    self._alert(f"✓ ĐƠN COMBO {val}: Đã nhận đủ {total_skus} SKU (Tổng {total_qty} món).", "SUCCESS")
                else:
                    SoundService.speak("Đủ")
                    self._alert(f"✓ Đơn lẻ {val}: Đã nhận đủ {total_qty} món.", "SUCCESS")
            else:
                if is_combo:
                    SoundService.speak(f"Đơn combo, {total_qty} món")
                    self._alert(
                        f"📦 ĐƠN COMBO [{val}] — Gồm {total_skus} mã SKU (Tổng {total_qty} món). Hãy bắn mã SKU từng món để kiểm tra số lượng!",
                        "COMBO"
                    )
                else:
                    SoundService.speak(f"Có {total_qty} món")
                    self._alert(
                        f"📦 ĐƠN HÀNG [{val}] — Số lượng cần kiểm: {total_qty} món. Hãy bắn mã SKU để kiểm tra!",
                        "INFO"
                    )
        else:
            last_iid = self._add_row(val, "— Chưa có data trên WMS —", 0, 0, "Không có data ⚠️", "")
            self._alert(f"⚠️ Đơn {val}: Không có data trên hệ thống WMS (hoặc chưa tải file In-Transit)!", "NODATA")
            SoundService.speak("Không có data")
            SoundService.beep_error()

        self._sync_order_to_history(val)
        self._refresh_table()

        self._sync_order_to_history(self.current_tracking)
        if hasattr(self, "_schedule_auto_save"):
            self._schedule_auto_save()
        elif hasattr(self, "_auto_save_state"):
            self._auto_save_state()
        if last_iid:
            try:
                self.tree.see(last_iid)
                if auto_fill:
                    self.tree.selection_remove(self.tree.selection())
                else:
                    self.tree.selection_set(last_iid)
            except Exception:
                pass

    def _scan_sku(self, val: str):
        if not self.current_tracking:
            self._alert("Chưa có mã đơn hàng! Hãy bắn Mã Vận Đơn của hộp trước.", "WARN")
            SoundService.beep_error()
            return

        val_clean = self._clean_code_str(val)
        mapped_sku = self.upc_map.get(val_clean) or self.upc_map.get(val_clean.upper()) or val_clean

        block_skus = self._get_block_skus()
        if val_clean in block_skus or mapped_sku in block_skus:
            self._alert(f"SKU {mapped_sku}: BỊ CHẶN (Không mass check được)!", "ERROR")
            messagebox.showwarning("SKU Bị Chặn", f"SKU: {mapped_sku}\n\nKhông mass check được!\nLiên hệ quản lý trực tiếp.")
            return

        matched_candidates = self._find_matching_sku_rows(self.current_tracking, val_clean)

        # Nếu chưa tìm thấy dòng khớp (Ví dụ: quét mã vạch phụ như '8934868175223' hoặc mã seller SKU lạ như 'No045-X'):
        # Tự động gọi API riqc/scan_sku_id để tra cứu đúng mã SKU chuẩn (is_abnormal = 0) từ Shopee WMS!
        if not matched_candidates:
            if not hasattr(self, "tracking_to_task_id"):
                self.tracking_to_task_id = {}
            if not hasattr(self, "tracking_to_asn"):
                self.tracking_to_asn = {}

            task_id = self.tracking_to_task_id.get(self.current_tracking, "")
            asn = self.tracking_to_asn.get(self.current_tracking, "")
            wh = (self.cmb_wh.get() or "VNDL").strip().upper()
            has_session = (
                self.is_fake_mode
                or self._has_valid_session()
                or bool(self.session_cookies.get("wms_user_skey") or self.session_cookies.get("csrftoken"))
            )
            if has_session:
                try:
                    client = WMSApiClient(self.session_cookies, self.session_csrf, self.api_patterns, wh, is_fake=self.is_fake_mode)

                    # 1. Nếu chưa có task_id, tự động lấy task_id qua fetch_task_ids từ tracking hiện tại
                    if not task_id:
                        asn_f, tid_f = client.fetch_task_ids(self.current_tracking)
                        if asn_f:
                            self.tracking_to_asn[self.current_tracking] = asn_f
                            asn = asn_f
                        if tid_f:
                            self.tracking_to_task_id[self.current_tracking] = tid_f
                            task_id = tid_f
                        elif asn and asn.upper().startswith("RI"):
                            task_id = client.fetch_qc_task_id(asn)
                            if task_id:
                                self.tracking_to_task_id[self.current_tracking] = task_id

                    real_sku = ""
                    expected_skus = [r["sku"] for r in self.order_rows if r["tracking"] == self.current_tracking]
                    if self.current_tracking in self.expected_data:
                        for exp_it in self.expected_data[self.current_tracking]:
                            s = exp_it.get("sku")
                            if s and s not in expected_skus:
                                expected_skus.append(s)

                    if task_id:
                        real_sku = client.resolve_sku_by_barcode(task_id, val_clean, expected_skus=expected_skus)
                    if not real_sku and asn:
                        real_sku = client.resolve_sku_by_barcode(asn, val_clean, expected_skus=expected_skus)
                    if not real_sku:
                        real_sku = client.resolve_sku_by_barcode(self.current_tracking, val_clean, expected_skus=expected_skus)

                    if real_sku:
                        self.upc_map[val_clean] = real_sku
                        self.upc_map[val_clean.upper()] = real_sku
                        # Xóa bỏ dòng lỗi sai món 'Lỗi/SKU lạ' trước đó của mã này nếu người dùng đã quét trước đó
                        self.order_rows[:] = [
                            r for r in self.order_rows
                            if not (r["tracking"] == self.current_tracking and r["sku"] == val_clean and "Lỗi" in r["check"])
                        ]
                        for r in self.order_rows:
                            if r["tracking"] == self.current_tracking:
                                r_sku = r["sku"]
                                if (
                                    r_sku == real_sku
                                    or real_sku.startswith(r_sku)
                                    or r_sku.startswith(real_sku)
                                    or r_sku in real_sku
                                    or real_sku in r_sku
                                ):
                                    if "barcodes" not in r:
                                        r["barcodes"] = []
                                    if val_clean not in r["barcodes"]:
                                        r["barcodes"].append(val_clean)
                        matched_candidates = self._find_matching_sku_rows(self.current_tracking, real_sku)
                        if not matched_candidates:
                            matched_candidates = self._find_matching_sku_rows(self.current_tracking, val_clean)
                        if matched_candidates:
                            self._append_wms_log(f"  🔍 [NHẬN DIỆN MÃ VẠCH] Mã '{val_clean}' → Khớp SKU chuẩn (is_abnormal=0): {real_sku}")
                except Exception as e:
                    print(f"[Resolve SKU Barcode Error]: {e}")

        # Nếu có nhiều dòng khớp (VD dùng chung barcode), ưu tiên dòng chưa nhận đủ (receive_qty < return_qty)
        matched = None
        if matched_candidates:
            matched = next(
                (r for r in matched_candidates if isinstance(r["return_qty"], int) and r["receive_qty"] < r["return_qty"]),
                matched_candidates[0]
            )

        last_iid = None
        if matched:
            matched["receive_qty"] += 1
            rq = matched["receive_qty"]
            eq = matched["return_qty"]
            sku_code = matched["sku"]
            last_iid = matched["iid"]

            # Hiển thị ảnh của món SKU vừa bắn
            if matched.get("image"):
                self._load_sku_image_async(matched["image"])

            # Trường hợp 1: Quét vượt quá số lượng của SKU này (rq > eq)
            if isinstance(eq, int) and rq > eq:
                matched["check"] = f"Lỗi/Dư ({rq}>{eq})"
                self.error_trackings.add(self.current_tracking)
                self._refresh_table()
                self._alert(f"CẢNH BÁO DƯ HÀNG! SKU {sku_code} đã quét {rq}/{eq} (Vượt quá số lượng đơn)!", "ERROR")
                SoundService.speak("Lỗi dư hàng")
                if last_iid:
                    try:
                        self.tree.see(last_iid)
                        self.tree.selection_set(last_iid)
                    except Exception:
                        pass
                return

            # Trường hợp 2: Vừa quét ĐỦ số lượng của SKU này (rq == eq) -> HIỆN MÀU XANH LÁ + TRẠNG THÁI "Đủ ✓"
            elif isinstance(eq, int) and rq == eq:
                matched["check"] = "Đủ ✓"
                if "Lỗi" in matched["wms_status"] or "Thiếu" in matched["wms_status"]:
                    matched["wms_status"] = ""

                # Kiểm tra xem toàn bộ đơn hàng đã đủ 100% tất cả các SKU chưa
                order_rows_curr = [r for r in self.order_rows if r["tracking"] == self.current_tracking]
                total_exp = sum(r["return_qty"] for r in order_rows_curr if isinstance(r["return_qty"], int))
                total_rcv = sum(r["receive_qty"] for r in order_rows_curr if isinstance(r["receive_qty"], int))
                remaining_skus = [r for r in order_rows_curr if isinstance(r["return_qty"], int) and r["receive_qty"] < r["return_qty"]]

                if not self._order_has_missing(self.current_tracking):
                    self.error_trackings.discard(self.current_tracking)

                self._refresh_table()

                if not remaining_skus:
                    SoundService.speak("Đủ")
                    self._alert(
                        f"✓ ĐỦ SỐ LƯỢNG! Đơn {self.current_tracking} đã kiểm ĐỦ {total_rcv}/{total_exp} món ({len(order_rows_curr)} SKU) — Sẵn sàng quét đơn mới!",
                        "SUCCESS"
                    )
                else:
                    rem_qty = max(0, total_exp - total_rcv)
                    SoundService.speak("Đủ món này")
                    self._alert(
                        f"✓ SKU {sku_code} ĐÃ ĐỦ ({rq}/{eq})! Đơn {self.current_tracking} còn {len(remaining_skus)} SKU ({rem_qty} món) cần quét tiếp.",
                        "SUCCESS"
                    )

            # Trường hợp 3: Đang kiểm dở SKU nhiều món (rq < eq)
            else:
                matched["check"] = f"Đang kiểm {rq}/{eq}"
                self._refresh_table()
                SoundService.speak("Có")
                self._alert(
                    f"🔍 Đang kiểm SKU {sku_code}: Đã quét {rq}/{eq} món (Còn thiếu {eq - rq} món)",
                    "INFO"
                )
        else:
            last_iid = self._add_row(self.current_tracking, val_clean, 0, 1, "Lỗi/SKU lạ", "")
            self.error_trackings.add(self.current_tracking)
            self._refresh_table()
            self._alert(f"LỖI SAI MÓN! Mã SKU '{val_clean}' KHÔNG thuộc đơn hàng {self.current_tracking}!", "ERROR")
            SoundService.speak("Lỗi sai món")
            if last_iid:
                try:
                    self.tree.see(last_iid)
                    self.tree.selection_set(last_iid)
                except Exception:
                    pass
            return

        self._sync_order_to_history(self.current_tracking)
        if hasattr(self, "_schedule_auto_save"):
            self._schedule_auto_save()
        elif hasattr(self, "_auto_save_state"):
            self._auto_save_state()
        if last_iid:
            try:
                self.tree.see(last_iid)
                if not self._order_has_missing(self.current_tracking):
                    self.tree.selection_remove(self.tree.selection())
                else:
                    self.tree.selection_set(last_iid)
            except Exception:
                pass

    def _order_has_missing(self, tracking: str) -> bool:
        for r in self.order_rows:
            if r["tracking"] == tracking:
                eq = r["return_qty"]
                if isinstance(eq, int) and r["receive_qty"] != eq:
                    return True
        return False

    def _mark_order_error(self, tracking: str):
        self.error_trackings.add(tracking)
        for r in self.order_rows:
            if r["tracking"] == tracking:
                eq = r["return_qty"]
                rq = r["receive_qty"]
                if isinstance(eq, int) and rq != eq:
                    r["wms_status"] = f"Lỗi/Thiếu ({rq}/{eq})"

    def _add_row(self, tracking, sku, return_qty, receive_qty, check, wms_status="", is_combo=False, item_name="", barcodes=None, image="", sku_quality=None, damage_type=None, damage_degree=None, remark=None, onhand_loc: str = "") -> str:
        self._row_counter += 1
        iid = f"r{self._row_counter}"
        is_dmg = (getattr(self, "_qc_page_mode", "GOOD") == "DAMAGE") if sku_quality is None else (int(sku_quality or 0) == 1)
        q_val = 1 if is_dmg else 0
        dt_val = (int(damage_type) if damage_type is not None else self._get_selected_damage_type()) if is_dmg else 0
        dd_val = (int(damage_degree) if damage_degree is not None else self._get_selected_damage_degree()) if is_dmg else 0
        rm_val = (str(remark) if remark is not None else self._get_selected_damage_remark()) if is_dmg else ""
        self.order_rows.append({
            "tracking":      tracking,
            "sku":           sku,
            "item_name":     item_name,
            "image":         image or "",
            "return_qty":    return_qty,
            "receive_qty":   receive_qty,
            "check":         check,
            "wms_status":    wms_status,
            "onhand_loc":    onhand_loc or "",
            "iid":           iid,
            "is_combo":      is_combo,
            "barcodes":      list(barcodes) if barcodes else [],
            "sku_quality":   q_val,
            "damage_type":   dt_val,
            "damage_degree": dd_val,
            "remark":        rm_val,
        })
        return iid

    def _lookup_onhand_locations_async(self, tracking: str, items: list, wh_code: str = ""):
        """Tra cứu Khu / Vị trí (On-Hand Inventory Map) trong background thread không gây lag khi quét."""
        if not items or (not self._has_valid_session() and not getattr(self, "is_fake_mode", False)):
            return
        if not hasattr(self, "_onhand_cache"):
            self._onhand_cache = {}
        if not hasattr(self, "_onhand_locs_cache"):
            self._onhand_locs_cache = {}
        wh = (wh_code or (self.cmb_wh.get().strip() if hasattr(self, "cmb_wh") else "VNDL")).upper()
        skus_to_fetch = []
        cached_hits = {}
        for it in items:
            s = str(it.get("sku") or "").strip()
            if not s or s.startswith(("---", "—")):
                continue
            key = (wh, s)
            if key in self._onhand_cache:
                cached_hits[s] = self._onhand_cache[key]
            elif s not in skus_to_fetch:
                skus_to_fetch.append(s)

        if cached_hits:
            for r in self.order_rows:
                if r["tracking"] == tracking and r["sku"] in cached_hits:
                    r["onhand_loc"] = cached_hits[r["sku"]]
                    if (wh, r["sku"]) in self._onhand_locs_cache:
                        r["onhand_locations"] = self._onhand_locs_cache[(wh, r["sku"])]
                        r["onhand_path"] = WMSApiClient.format_onhand_path_summary(r["onhand_locations"], wh)
            self._refresh_table()

        if not skus_to_fetch:
            return

        for r in self.order_rows:
            if r["tracking"] == tracking and r["sku"] in skus_to_fetch and not r.get("onhand_loc"):
                r["onhand_loc"] = "⏳ Đang tra..."
        self._refresh_table()

        def _worker():
            try:
                l_cookies = getattr(getattr(self, "learner", None), "cookies", None) or {}
                if l_cookies and (l_cookies.get("csrftoken") or l_cookies.get("wms_user_skey")):
                    self.session_cookies = dict(l_cookies)
                    self.session_csrf = getattr(self.learner, "csrf", "") or self.session_cookies.get("csrftoken", "")
                cli = WMSApiClient(
                    self.session_cookies, self.session_csrf, self.api_patterns,
                    wh, is_fake=getattr(self, "is_fake_mode", False),
                    allow_wh_switch=True,
                )
                results = {}
                locs_map = {}
                reloaded_from_disk = False
                for s in skus_to_fetch:
                    locs = cli.fetch_sku_onhand_locations(s, wh)
                    if locs is None and not reloaded_from_disk and not getattr(self, "is_fake_mode", False):
                        reloaded_from_disk = True
                        p_path = getattr(self, "patterns_path", "")
                        if p_path and os.path.exists(p_path):
                            try:
                                with open(p_path, "r", encoding="utf-8") as fp:
                                    pdata = json.load(fp)
                                disk_cookies = pdata.get("cookies") or {}
                                if disk_cookies.get("csrftoken") or disk_cookies.get("wms_user_skey"):
                                    self.session_cookies = dict(disk_cookies)
                                    self.session_csrf = pdata.get("csrf", "") or disk_cookies.get("csrftoken", "")
                                    self.session_ts = pdata.get("captured_at_ts", self.session_ts)
                                    cli = WMSApiClient(
                                        self.session_cookies, self.session_csrf, self.api_patterns,
                                        wh, is_fake=False, allow_wh_switch=True,
                                    )
                                    locs = cli.fetch_sku_onhand_locations(s, wh)
                            except Exception:
                                pass
                        if locs is None and getattr(cli, "last_onhand_error_kind", "") == "AUTH" and hasattr(self, "_try_silent_cookie_refresh"):
                            if self._try_silent_cookie_refresh():
                                cli = WMSApiClient(
                                    self.session_cookies, self.session_csrf, self.api_patterns,
                                    wh, is_fake=False, allow_wh_switch=True,
                                )
                                locs = cli.fetch_sku_onhand_locations(s, wh)
                    if locs is None:
                        err_detail = getattr(cli, "last_onhand_error", "") or "Hết phiên"
                        err_kind = getattr(cli, "last_onhand_error_kind", "AUTH")
                        results[s] = "⚠️ Lỗi mạng (bấm tra lại)" if err_kind == "NETWORK" else "⚠️ Lỗi/Hết phiên"
                        if hasattr(self, "_append_wms_log"):
                            self._append_wms_log(f"⚠️ [On-Hand {s}] {err_detail}")
                    else:
                        summary = WMSApiClient.format_onhand_summary(locs, wh)
                        self._onhand_cache[(wh, s)] = summary
                        self._onhand_locs_cache[(wh, s)] = list(locs)
                        results[s] = summary
                        locs_map[s] = list(locs)

                def _apply():
                    updated = False
                    for b_st in getattr(self, "_batch_states", []):
                        for r in b_st.get("order_rows", []):
                            if r["tracking"] == tracking and r["sku"] in results:
                                r["onhand_loc"] = results[r["sku"]]
                                if r["sku"] in locs_map:
                                    r["onhand_locations"] = locs_map[r["sku"]]
                                    r["onhand_path"] = WMSApiClient.format_onhand_path_summary(locs_map[r["sku"]], wh)
                                updated = True
                    if updated:
                        self._refresh_table()
                        if hasattr(self, "_schedule_auto_save"):
                            self._schedule_auto_save()
                        elif hasattr(self, "_auto_save_state"):
                            self._auto_save_state()
                        if self.current_tracking == tracking and results:
                            first_loc = next((v for v in results.values() if v and "Chưa có" not in v and not v.startswith("⚠️")), "")
                            if first_loc and hasattr(self, "lbl_alert"):
                                cur_txt = str(self.lbl_alert.cget("text") or "")
                                if "📍" not in cur_txt:
                                    self.lbl_alert.configure(text=f"{cur_txt}   |   📍 {first_loc}")
                            if first_loc:
                                try:
                                    spoken_zone = "Location ảo" if "ảo" in first_loc.lower() else first_loc.split(",")[0].strip()
                                    if spoken_zone:
                                        SoundService.speak(spoken_zone)
                                except Exception:
                                    pass
                if hasattr(self, "_enqueue_ui_event"):
                    self._enqueue_ui_event({"type": "callable", "fn": _apply})
                else:
                    self.root.after(0, _apply)
            except Exception:
                pass

        threading.Thread(target=_worker, daemon=True).start()

    def _retry_missing_onhand_lookups(self):
        """Tự động tra lại Khu / Vị trí (On-Hand) cho các đơn chưa có vị trí sau khi kết nối lại WMS."""
        if not self._has_valid_session() and not getattr(self, "is_fake_mode", False):
            return
        wh = (self.cmb_wh.get().strip() if hasattr(self, "cmb_wh") else "VNDL").upper()
        if hasattr(self, "_onhand_cache"):
            for k in [k for k, v in self._onhand_cache.items() if not v or v.startswith("⚠️") or v == "Chưa có vị trí"]:
                self._onhand_cache.pop(k, None)
        by_trk = {}
        for r in getattr(self, "order_rows", []):
            loc = str(r.get("onhand_loc") or "").strip()
            sku = str(r.get("sku") or "").strip()
            if not sku or sku.startswith(("---", "—")):
                continue
            if not loc or loc.startswith(("⚠️", "⏳")) or loc == "Chưa có vị trí":
                by_trk.setdefault(r["tracking"], []).append({"sku": sku})
        for trk, items in by_trk.items():
            self._lookup_onhand_locations_async(trk, items, wh)

    # =========================================================================
    # TAB 2: TABLE & BATCH LOGIC
    # =========================================================================
    def _refresh_batch_table(self, batch_idx: int):
        if not hasattr(self, "_batch_states") or not self._batch_states:
            return
        if batch_idx < 0 or batch_idx >= len(self._batch_states):
            return
        state = self._batch_states[batch_idx]
        if batch_idx == self._active_batch:
            state["order_rows"] = self.order_rows
            state["scanned_trackings"] = self.scanned_trackings
            state["error_trackings"] = self.error_trackings
            state["current_tracking"] = self.current_tracking
        tree = state.get("tree")
        rows = state.get("order_rows", [])
        if not tree:
            return

        for item in tree.get_children():
            tree.delete(item)

        total_recv = 0
        filter_mode = state.get("filter_mode", "all")
        cat_counts = {k: set() for k in ("all", "ok", "fallback", "deferred", "failed", "pending")}

        def _row_cat(r):
            ws = r.get("wms_state", "")
            st_l = str(r.get("wms_status", "")).lower()
            ck_l = str(r.get("check", "")).lower()
            if ws == "DONE_FALLBACK":
                return "fallback"
            if ws == "DONE_PRIMARY" or ("hoàn tất" in st_l) or ("đã vào box" in st_l) or ("(ok)" in st_l):
                return "ok"
            if ws == "DEFERRED_BOX":
                return "deferred"
            if ws in ("FAILED_HARD", "AUTH_PAUSED") or "lỗi" in st_l or "lỗi" in ck_l or "dư" in ck_l or "sai" in ck_l or "block" in ck_l:
                return "failed"
            return "pending"

        for r in rows:
            cat_counts["all"].add(r["tracking"])
            cat_counts[_row_cat(r)].add(r["tracking"])

        for idx, row in enumerate(rows):
            status   = row.get("wms_status", "")
            check    = row.get("check", "")
            rq       = row.get("receive_qty", 0)
            eq       = row.get("return_qty", 1)
            is_combo = row.get("is_combo", False)
            ws       = row.get("wms_state", "")
            total_recv += rq if isinstance(rq, int) else 0

            rcat = _row_cat(row)
            if filter_mode != "all" and rcat != filter_mode:
                continue

            sl = check.lower()
            st_lower = status.lower()

            if ws == "DONE_FALLBACK":
                tag = "fallback"
                action_text = "---"
            elif ws == "DONE_PRIMARY" or ("hoàn tất" in st_lower) or ("đã vào box" in st_lower) or ("(ok)" in st_lower):
                tag = "wms_ok"
                action_text = "---"
            elif ws == "DEFERRED_BOX":
                tag = "deferred"
                action_text = "✕ Xóa"
            elif "không có data" in sl or "ko có data" in sl or "nodata" in sl or "chưa có" in sl or "lỗi data" in sl:
                tag = "nodata"
                action_text = "✕ Xóa"
            elif ws in ("FAILED_HARD", "AUTH_PAUSED") or "lỗi" in sl or "lỗi" in st_lower or "dư" in sl or "thiếu" in sl or "sai" in sl or "error" in sl:
                tag = "error"
                action_text = "✕ Xóa"
            elif "đủ" in sl or (isinstance(eq, int) and eq > 0 and rq == eq):
                tag = "complete"
                action_text = "✕ Xóa"
            elif isinstance(rq, int) and isinstance(eq, int) and 0 < rq < eq:
                tag = "partial"
                action_text = "✕ Xóa"
            else:
                tag = "pending"
                action_text = "✕ Xóa"

            badge_tracking = f"[★ COMBO] {row['tracking']}" if is_combo else row["tracking"]
            sku_display = row["sku"]
            if row.get("item_name"):
                sku_display = f"{row['sku']} ({row['item_name']})"

            check_display = check
            if int(row.get("sku_quality", 0) or 0) == 1:
                dmg_badge = format_damage_badge(
                    row.get("damage_type", DEFAULT_DAMAGE_TYPE),
                    row.get("damage_degree", DEFAULT_DAMAGE_DEGREE),
                    row.get("remark", ""),
                )
                check_display = f"{check} | {dmg_badge}"

            onhand_loc = row.get("onhand_loc", "")
            onhand_path = row.get("onhand_path") or ""
            if not onhand_path and row.get("onhand_locations"):
                onhand_path = WMSApiClient.format_onhand_path_summary(row["onhand_locations"], state.get("wh_code", ""))
                row["onhand_path"] = onhand_path
            img_url = (row.get("image") or "").strip()
            thumb_img = self._get_or_fetch_row_thumb(img_url, row["iid"], tree) if img_url else ""
            tree.insert(
                "", tk.END, iid=row["iid"],
                image=thumb_img,
                values=(idx + 1, badge_tracking, sku_display,
                        eq, rq, check_display, status, onhand_loc, onhand_path, action_text),
                tags=(tag,))

        if batch_idx == self._active_batch:
            if hasattr(self, "lbl_stat_ord"):
                self.lbl_stat_ord.configure(text=f"Đơn đã scan: {len(state.get('scanned_trackings', set()))}")
            if hasattr(self, "lbl_stat_sku"):
                self.lbl_stat_sku.configure(text=f"SKU nhận: {total_recv}")
            if hasattr(self, "_filter_btns"):
                lbl_map = {"all": "Tất cả", "ok": "OK", "fallback": "Box phụ", "deferred": "Chờ Box", "failed": "Lỗi", "pending": "Chưa xong"}
                palette = getattr(self, "_filter_pill_palette", {})
                for fk, btn in self._filter_btns.items():
                    is_act = (fk == filter_mode)
                    tc, fg_c, hv_c, bd_c = palette.get(fk, ("#475569", "#f1f5f9", "#e2e8f0", "#cbd5e1"))
                    if is_act:
                        btn.configure(
                            text=f"{lbl_map[fk]} ({len(cat_counts[fk])})",
                            fg_color="#ee4d2d", hover_color="#d73211",
                            border_color="#ee4d2d", text_color="#ffffff",
                        )
                    else:
                        btn.configure(
                            text=f"{lbl_map[fk]} ({len(cat_counts[fk])})",
                            fg_color=fg_c, hover_color=hv_c,
                            border_color=bd_c, text_color=tc,
                        )
            prob_cnt = len(cat_counts["failed"]) + len(cat_counts["deferred"])
            is_run = state.get("is_running", False)
            if hasattr(self, "btn_retry_failed"):
                self.btn_retry_failed.configure(
                    text=f"🔄 Chạy lại lỗi ({prob_cnt})" if prob_cnt else "🔄 Chạy lại đơn lỗi",
                    state="normal" if (prob_cnt > 0 and not is_run) else "disabled",
                )
            if hasattr(self, "btn_split_failed"):
                self.btn_split_failed.configure(state="normal" if (prob_cnt > 0 and not is_run) else "disabled")
            if hasattr(self, "btn_open_summary"):
                self.btn_open_summary.configure(state="normal" if state.get("last_summary") else "disabled")
            if hasattr(self, "qc_prog_bar"):
                self.qc_prog_bar.set(max(0.0, min(1.0, float(state.get("progress_pct", 0)) / 100.0)))
            if hasattr(self, "lbl_qc_prog"):
                self.lbl_qc_prog.configure(text=state.get("progress_label") or "⚡ Turbo 3-Wave sẵn sàng")

        self._update_tab_title_for_batch(batch_idx)
        self._update_batch_label()

    def _refresh_table(self):
        self._refresh_batch_table(self._active_batch)

    def _add_batch_tab(self, batch_num: int, quality_mode: str = None):
        tab_frame = ttk.Frame(self.batch_notebook)
        q_mode = (quality_mode or getattr(self, "_qc_page_mode", "GOOD")).upper()

        _COL_DEFS = [
            ("stt",         "STT",            48, "center"),
            ("tracking",    "LM TRACKING",   215, "w"),
            ("sku",         "SKU",           240, "w"),
            ("return_qty",  "TRẢ",            80, "center"),
            ("receive_qty", "NHẬN",           80, "center"),
            ("check",       "QC",            165, "center"),
            ("wms_status",  "TRẠNG THÁI WMS", 170, "center"),
            ("onhand_loc",  "KHU / VỊ TRÍ",  140, "w"),
            ("onhand_path", "LỐI",            75, "center"),
            ("action",      "THAO TÁC",       72, "center"),
        ]
        cols = tuple(c[0] for c in _COL_DEFS)
        tree = ttk.Treeview(tab_frame, columns=cols, show="tree headings", selectmode="browse")
        tree.heading("#0", text="ẢNH")
        tree.column("#0", width=54, minwidth=54, anchor="center", stretch=False)
        for cid, heading, width, anchor in _COL_DEFS:
            tree.heading(cid, text=heading)
            tree.column(cid, width=width, anchor=anchor, minwidth=width)

        vsb = ttk.Scrollbar(tab_frame, orient="vertical",   command=tree.yview)
        hsb = ttk.Scrollbar(tab_frame, orient="horizontal", command=tree.xview)
        tree.configure(yscrollcommand=vsb.set, xscrollcommand=hsb.set)
        vsb.pack(side="right", fill="y")
        hsb.pack(side="bottom", fill="x")
        tree.pack(side="left", fill="both", expand=True)

        font_family = "Segoe UI" if platform.system() == "Windows" else ".AppleSystemUIFont"

        # Giao diện bảng sạch sẽ, chữ rõ nét, nền trắng/kem nhạt chuẩn ảnh mẫu Shopee WMS
        tree.tag_configure("complete", background="#dcfce7", foreground="#15803d", font=(font_family, 11, "bold"))
        tree.tag_configure("partial",  background="#eff6ff", foreground="#1d4ed8", font=(font_family, 11, "bold"))
        tree.tag_configure("pending",  background="#ffffff", foreground="#1e293b", font=(font_family, 11, "bold"))
        tree.tag_configure("combo",    background="#fff7f4", foreground="#1e293b", font=(font_family, 11, "bold"))
        tree.tag_configure("error",    background="#fee2e2", foreground="#b91c1c", font=(font_family, 11, "bold"))
        tree.tag_configure("nodata",   background="#fef08a", foreground="#713f12", font=(font_family, 11, "bold"))
        tree.tag_configure("wms_ok",   background="#dcfce7", foreground="#15803d", font=(font_family, 11, "bold"))
        tree.tag_configure("fallback", background="#f0f9ff", foreground="#0369a1", font=(font_family, 11, "bold"))
        tree.tag_configure("deferred", background="#fff7ed", foreground="#c2410c", font=(font_family, 11, "bold"))

        tree.bind("<Button-1>",  self._tree_click)
        tree.bind("<Double-1>",  self._on_tree_double_click)
        tree.bind("<Button-3>",  self._tree_right_click)
        tree.bind("<Button-2>",  self._tree_right_click)
        tree.bind("<Control-c>", self._tree_copy)
        tree.bind("<Control-C>", self._tree_copy)
        tree.bind("<MouseWheel>",
            lambda e, t=tree: t.yview_scroll(int(-1*(e.delta/120)), "units"))

        state = {
            "batch_num":         batch_num,
            "quality_mode":      q_mode,
            "damage_type":       self._get_selected_damage_type() if q_mode == "DAMAGE" else DEFAULT_DAMAGE_TYPE,
            "damage_degree":     self._get_selected_damage_degree() if q_mode == "DAMAGE" else DEFAULT_DAMAGE_DEGREE,
            "remark":            self._get_selected_damage_remark() if q_mode == "DAMAGE" else "",
            "order_rows":        self.order_rows        if not self._batch_states else [],
            "scanned_trackings": self.scanned_trackings if not self._batch_states else set(),
            "error_trackings":   self.error_trackings   if not self._batch_states else set(),
            "_row_counter":      self._row_counter      if not self._batch_states else 0,
            "current_tracking":  self.current_tracking  if not self._batch_states else "",
            "is_box_locked":     False,
            "box_id":            "",
            "fallback_box_id":   "",
            "wh_code":           self.cmb_wh.get().strip() if hasattr(self, "cmb_wh") else "VNDL",
            "is_running":        False,
            "is_stopped":        False,
            "status_text":       "",
            "filter_mode":       "all",
            "progress_pct":      0,
            "progress_label":    "⚡ Turbo 3-Wave sẵn sàng",
            "last_summary":      None,
            "has_unread_result": False,
            "order_checkpoints": {},
            "cancel_event":      None,
            "tree":              tree,
            "frame":             tab_frame,
        }
        self._batch_states.append(state)
        tab_idx = len(self._batch_states) - 1
        prefix = "🔴 Lô D" if q_mode == "DAMAGE" else "🟢 Lô "

        if hasattr(self, "_plus_tab_frame"):
            plus_tab_idx = self.batch_notebook.index(self._plus_tab_frame)
            self.batch_notebook.insert(plus_tab_idx, tab_frame, text=f" {prefix}{batch_num} ")
        else:
            self.batch_notebook.add(tab_frame, text=f" {prefix}{batch_num} ")
        self.batch_notebook.select(tab_idx)

        self._active_batch     = tab_idx
        self.tree              = tree
        self.order_rows        = state["order_rows"]
        self.scanned_trackings = state["scanned_trackings"]
        self.error_trackings   = state["error_trackings"]
        self._row_counter      = state["_row_counter"]
        self.current_tracking  = state["current_tracking"]

    def _toggle_lock_box(self):
        curr_state = self._batch_states[self._active_batch] if hasattr(self, "_batch_states") and self._batch_states else {}
        is_locked = curr_state.get("is_box_locked", False)

        if not is_locked:
            box_val = self.ent_box.get().strip().upper()
            if not box_val:
                self._alert("⚠️ Vui lòng nhập Mã Box ID trước khi khóa rổ!", "WARN")
                return
            is_dmg = (curr_state.get("quality_mode", getattr(self, "_qc_page_mode", "GOOD")) == "DAMAGE")
            wh_code = (curr_state.get("wh_code") or (self.cmb_wh.get() if hasattr(self, "cmb_wh") else "VNDL")).strip().upper()
            ok, err_msg, suggested = validate_box_for_quality_mode(box_val, is_damage_mode=is_dmg, wh_code=wh_code)
            if not ok:
                SoundService.beep_error()
                if messagebox.askyesno(
                    "Chặn Sai Rổ Chẵn / Lẻ (Box Guard)",
                    f"{err_msg}\n\n👉 Bạn có muốn TỰ ĐỘNG ĐỔI sang rổ đúng quy tắc [{suggested}] và khóa luôn không?",
                ):
                    box_val = suggested
                    self.ent_box.delete(0, tk.END)
                    self.ent_box.insert(0, box_val)
                else:
                    return
            curr_state["is_box_locked"] = True
            curr_state["box_id"] = box_val
            self.ent_box.configure(state="disabled")
            self.btn_lock_box.configure(text="🔒 Đã khóa", fg_color="#059669", hover_color="#047857", text_color="#ffffff")
            self._update_box_parity_badge()
            self._append_wms_log(f"🔒 [KHÓA RỔ] Đã khóa mã rổ '{box_val}' cho Lô {curr_state.get('batch_num', self._active_batch+1)}. Rổ được bảo vệ chống nhập/quét nhầm!")
            self._alert(f"🔒 Đã khóa mã rổ: {box_val} (Chống nhập/quét nhầm)", "SUCCESS")
        else:
            curr_state["is_box_locked"] = False
            self.ent_box.configure(state="normal")
            self.btn_lock_box.configure(text="🔓 Khóa", fg_color="#f1f5f9", hover_color="#e2e8f0", text_color="#334155")
            self._append_wms_log(f"🔓 [MỞ KHÓA RỔ] Đã mở khóa mã rổ Lô {curr_state.get('batch_num', self._active_batch+1)}.")
            self._alert("🔓 Đã mở khóa mã rổ – Bạn có thể chỉnh sửa", "INFO")

    def _save_active_batch_state(self):
        if not self._batch_states or self._active_batch >= len(self._batch_states):
            return
        s = self._batch_states[self._active_batch]
        s["order_rows"]        = self.order_rows
        s["scanned_trackings"] = self.scanned_trackings
        s["error_trackings"]   = self.error_trackings
        s["_row_counter"]      = self._row_counter
        s["current_tracking"]  = self.current_tracking
        if hasattr(self, "ent_box"):
            s["box_id"] = self.ent_box.get().strip()
        s["is_box_locked"] = s.get("is_box_locked", False)
        if hasattr(self, "ent_fallback_box"):
            s["fallback_box_id"] = self.ent_fallback_box.get().strip()
        if hasattr(self, "cmb_wh"):
            s["wh_code"] = self.cmb_wh.get().strip()
        if s.get("quality_mode", "GOOD") == "DAMAGE":
            s["damage_type"] = self._get_selected_damage_type()
            s["damage_degree"] = self._get_selected_damage_degree()
            s["remark"] = self._get_selected_damage_remark()

    def _restore_batch_state(self, idx: int):
        if idx < 0 or idx >= len(self._batch_states):
            return
        s = self._batch_states[idx]
        s["has_unread_result"] = False
        self._active_batch     = idx
        self.tree              = s["tree"]
        self.order_rows        = s["order_rows"]
        self.scanned_trackings = s["scanned_trackings"]
        self.error_trackings   = s["error_trackings"]
        self._row_counter      = s["_row_counter"]
        self.current_tracking  = s["current_tracking"]

        q_mode = "DAMAGE" if str(s.get("quality_mode", "GOOD")).upper() == "DAMAGE" else "GOOD"
        self._qc_page_mode = q_mode
        is_dmg_m = (q_mode == "DAMAGE")
        if hasattr(self, "frm_damage_bar"):
            if is_dmg_m:
                self.frm_damage_bar.grid()
            else:
                self.frm_damage_bar.grid_remove()
        if hasattr(self, "card_cfg"):
            self.card_cfg.configure(border_color="#fca5a5" if is_dmg_m else "#e2e8f0")
        if hasattr(self, "lbl_box_title"):
            self.lbl_box_title.configure(
                text="Rổ Chẵn (Dmg):" if is_dmg_m else "Mã Box ID:",
                text_color="#991b1b" if is_dmg_m else "#1e293b",
            )
        if hasattr(self, "cmb_task"):
            cur_t = self.cmb_task.get()
            if "Arriving" not in cur_t:
                self.cmb_task.set("QC-Judge-Receive (Damage)" if is_dmg_m else "QC-Judge-Receive")
                if hasattr(self, "_update_nav_pills"):
                    self._update_nav_pills("DAMAGE" if is_dmg_m else "GOOD")
        if hasattr(self, "cmb_status"):
            self.cmb_status.set("Damage" if is_dmg_m else "Good")

        if q_mode == "DAMAGE":
            dt = int(s.get("damage_type", DEFAULT_DAMAGE_TYPE) or DEFAULT_DAMAGE_TYPE)
            dd = int(s.get("damage_degree", DEFAULT_DAMAGE_DEGREE) or DEFAULT_DAMAGE_DEGREE)
            rm = str(s.get("remark", "") or "")
            if hasattr(self, "cmb_damage_type"):
                dt_vals = [label for _, label in DAMAGE_TYPES]
                m_dt = next((v for v in dt_vals if v.startswith(f"{dt} - ")), None)
                if m_dt:
                    self.cmb_damage_type.set(m_dt)
            if hasattr(self, "cmb_damage_degree"):
                dd_vals = [label for _, label in DAMAGE_DEGREES]
                m_dd = next((v for v in dd_vals if v.startswith(f"{dd} - ")), None)
                if m_dd:
                    self.cmb_damage_degree.set(m_dd)
            if hasattr(self, "ent_damage_remark"):
                self.ent_damage_remark.delete(0, tk.END)
                if rm:
                    self.ent_damage_remark.insert(0, rm)

        is_locked = s.get("is_box_locked", False)
        is_running = s.get("is_running", False)
        if hasattr(self, "ent_box"):
            self.ent_box.configure(state="normal")
            self.ent_box.delete(0, tk.END)
            if s.get("box_id"):
                self.ent_box.insert(0, s["box_id"])
            if is_locked or is_running:
                self.ent_box.configure(state="disabled")

        if hasattr(self, "ent_fallback_box"):
            self.ent_fallback_box.configure(state="normal")
            self.ent_fallback_box.delete(0, tk.END)
            if s.get("fallback_box_id"):
                self.ent_fallback_box.insert(0, s["fallback_box_id"])
            if is_running:
                self.ent_fallback_box.configure(state="disabled")

        if hasattr(self, "btn_lock_box"):
            if is_locked:
                self.btn_lock_box.configure(text="🔒 Đã khóa", fg_color="#059669", hover_color="#047857", text_color="#ffffff")
            else:
                self.btn_lock_box.configure(text="🔓 Khóa", fg_color="#f1f5f9", hover_color="#e2e8f0", text_color="#334155")

        if hasattr(self, "cmb_wh") and s.get("wh_code"):
            self.cmb_wh.set(s["wh_code"])
        self._refresh_box_preset_options()
        self._update_box_parity_badge()

        b_num = s.get("batch_num", idx + 1)
        is_dmg_btn = (q_mode == "DAMAGE")
        if hasattr(self, "btn_wms") and hasattr(self, "btn_stop"):
            if is_running:
                self.btn_wms.configure(state="disabled", text=f"⏳  Lô {b_num} đang chạy WMS...")
                self.btn_stop.configure(state="normal")
                if hasattr(self, "ent_scan"):
                    self.ent_scan.configure(state="disabled")
            else:
                self.btn_wms.configure(
                    state="normal",
                    text="RUN WMS DAMAGE (RỔ CHẴN)" if is_dmg_btn else "RUN WMS (QC→RECEIVE)",
                    fg_color="#dc2626" if is_dmg_btn else "#ee4d2d",
                    hover_color="#b91c1c" if is_dmg_btn else "#d73211",
                )
                self.btn_stop.configure(state="disabled")
                if hasattr(self, "ent_scan"):
                    self.ent_scan.configure(state="normal")

    def _on_batch_tab_change(self, event=None):
        if getattr(self, "_is_deleting_batch", False):
            return
        try:
            new_idx = self.batch_notebook.index(self.batch_notebook.select())
        except Exception:
            return

        total_tabs = self.batch_notebook.index("end")
        if new_idx == total_tabs - 1:
            self.batch_notebook.select(self._active_batch)
            self._new_batch()
            return

        if new_idx == self._active_batch:
            return
        self._save_active_batch_state()
        self._restore_batch_state(new_idx)
        self._refresh_table()

    def _on_batch_tab_right_click(self, event):
        try:
            clicked_tab = self.batch_notebook.tk.call(self.batch_notebook._w, "identify", "tab", event.x, event.y)
            if clicked_tab == "":
                return
            clicked_idx = int(clicked_tab)
            total_tabs = self.batch_notebook.index("end")
            if clicked_idx == total_tabs - 1:
                return  # Tab '+ Lô Mới'

            self.batch_notebook.select(clicked_idx)
            batch_num = self._batch_states[clicked_idx]["batch_num"]
            n_orders = len(self._batch_states[clicked_idx]["scanned_trackings"])

            menu = tk.Menu(self.root, tearoff=0)
            if len(self._batch_states) > 1:
                menu.add_command(label=f"✕  Xóa & Đóng Lô {batch_num} ({n_orders} đơn)", command=self._delete_current_batch)
            else:
                menu.add_command(label=f"✕  Xóa toàn bộ đơn Lô {batch_num}", command=self._delete_current_batch)
            menu.add_separator()
            menu.add_command(label="＋  Tạo Lô Mới", command=self._new_batch)
            menu.tk_popup(event.x_root, event.y_root)
        except Exception:
            pass

    def _update_tab_title_for_batch(self, batch_idx: int):
        if not hasattr(self, "_batch_states") or not self._batch_states:
            return
        if batch_idx < 0 or batch_idx >= len(self._batch_states):
            return
        s = self._batch_states[batch_idx]
        b_num = s.get("batch_num", batch_idx + 1)
        n = len(s.get("scanned_trackings", set()))
        is_running = s.get("is_running", False)
        is_dmg = (s.get("quality_mode", "GOOD") == "DAMAGE")
        pfx = f"🔴 Lô D{b_num}" if is_dmg else f"🟢 Lô {b_num}"

        if is_running:
            pct = int(s.get("progress_pct", 0) or 0)
            title = f" {pfx} ({n}) [⚡ {pct}%] "
        elif "Chờ kho" in s.get("status_text", ""):
            title = f" {pfx} ({n}) [⏳ Chờ kho] "
        elif s.get("has_unread_result") and s.get("last_summary"):
            sm = s["last_summary"]
            bad = sm.get("failed_hard_count", 0) + sm.get("deferred_box_count", 0)
            title = f" {pfx} ({n}) [⚠️ {bad} lỗi] " if bad else f" {pfx} ({n}) [✅ OK] "
        else:
            title = f" {pfx} ({n}) " if n > 0 else f" {pfx} "

        try:
            self.batch_notebook.tab(batch_idx, text=title)
        except Exception:
            pass

    def _update_tab_title(self):
        self._update_tab_title_for_batch(self._active_batch)

    def _update_batch_label(self):
        if not self._batch_states:
            return
        cur_s = self._batch_states[self._active_batch]
        batch_num = cur_s["batch_num"]
        is_dmg = (cur_s.get("quality_mode", "GOOD") == "DAMAGE")
        mode_tag = f"Lô D{batch_num} · HÀNG DAMAGE – RỔ CHẴN" if is_dmg else f"Lô {batch_num} · HÀNG GOOD – RỔ LẺ"
        cur_count = len(self.scanned_trackings)
        total_count = cur_count
        for i, s in enumerate(self._batch_states):
            if i != self._active_batch:
                total_count += len(s["scanned_trackings"])
        self.lbl_batch.configure(
            text=mode_tag,
            fg_color="#dc2626" if is_dmg else "#ee4d2d",
            text_color="#ffffff",
        )
        if hasattr(self, "lbl_batch_count"):
            self.lbl_batch_count.configure(text=f"{cur_count} đơn | Tổng tất cả lô: {total_count} đơn")
        if hasattr(self, "btn_clear_all"):
            if len(self._batch_states) > 1:
                self.btn_clear_all.configure(text=f"Xóa & Đóng Lô {batch_num}")
            else:
                self.btn_clear_all.configure(text=f"Xóa Trắng Lô {batch_num}")

    def _new_batch(self):
        if len(self._batch_states) >= 20:
            messagebox.showwarning("Giới hạn Lô", "Tối đa 20 lô mở cùng lúc! Hãy đóng bớt lô cũ.")
            return

        # 1. Lưu lại Lô đang chạy/đang chọn hiện tại an toàn tuyệt đối
        self._save_active_batch_state()
        self.current_batch_num += 1

        # 2. Tạo tab mới theo đúng chế độ Good / Damage hiện tại
        self._add_batch_tab(self.current_batch_num, quality_mode=getattr(self, "_qc_page_mode", "GOOD"))
        self._restore_batch_state(self._active_batch)
        self._update_batch_label()
        self._alert(f"Đã tạo Lô {self.current_batch_num} ({getattr(self, '_qc_page_mode', 'GOOD')}) – Sẵn sàng scan!", "SUCCESS")

    def _clear_all_rows(self):
        self._delete_current_batch()

    def _delete_current_batch(self):
        if not self._batch_states:
            return

        cur_s = self._batch_states[self._active_batch]
        batch_num = cur_s["batch_num"]
        if cur_s.get("is_running"):
            messagebox.showwarning("Đang chạy", f"Lô {batch_num} đang chạy WMS! Hãy bấm ■ DỪNG trước khi xóa.")
            return
        if "Chờ kho" in cur_s.get("status_text", ""):
            self.coordinator.cancel_batch(batch_num)
        n_orders = len(self.scanned_trackings)

        cur_mode = cur_s.get("quality_mode", "GOOD")
        same_mode_candidates = [
            i for i, b in enumerate(self._batch_states)
            if i != self._active_batch and b.get("quality_mode", "GOOD") == cur_mode
        ]

        # Trường hợp 1: Chỉ còn 1 Lô duy nhất thuộc chế độ hiện tại (Good hoặc Damage)
        if not same_mode_candidates:
            if n_orders == 0:
                self._alert(f"Lô {batch_num} hiện đang trống, sẵn sàng scan đơn mới.", "INFO")
                return
            if not messagebox.askyesno("Xác nhận xóa lô", f"Bạn có chắc muốn xóa sạch toàn bộ {n_orders} đơn trong Lô {batch_num} để bắt đầu lại không?"):
                return
            self.order_rows.clear()
            self.scanned_trackings.clear()
            self.error_trackings.clear()
            self.current_tracking = ""
            self._row_counter = 0
            self._refresh_table()
            self._update_tab_title()
            self._update_batch_label()
            if hasattr(self, "_auto_save_state"):
                self._auto_save_state(immediate=True)
            self._alert(f"Đã xóa sạch toàn bộ đơn trong Lô {batch_num}.", "SUCCESS")
            return

        # Trường hợp 2: Có từ 2 Lô cùng chế độ trở lên (Xóa tab để lô biến mất hoàn toàn)
        msg = f"Bạn có chắc chắn muốn XÓA VÀ ĐÓNG Lô {batch_num} ({n_orders} đơn) không?\n\n👉 Lô {batch_num} sẽ biến mất hoàn toàn khỏi danh sách."
        if not messagebox.askyesno("Xác nhận xóa & đóng Lô", msg):
            return

        self._is_deleting_batch = True
        try:
            del_idx = self._active_batch
            raw_next = next((i for i in same_mode_candidates if i < del_idx), same_mode_candidates[0])
            target_frame = self._batch_states[raw_next]["frame"]
            target_idx = raw_next - 1 if raw_next > del_idx else raw_next

            self.batch_notebook.select(target_frame)

            target_state = self._batch_states[del_idx]
            frame_to_del = target_state.get("frame")
            if frame_to_del:
                try:
                    self.batch_notebook.forget(frame_to_del)
                    frame_to_del.destroy()
                except Exception:
                    pass
            else:
                try:
                    self.batch_notebook.forget(del_idx)
                except Exception:
                    pass

            self._batch_states.pop(del_idx)

            self._active_batch = target_idx
            self._restore_batch_state(target_idx)
            self._refresh_table()
            self._update_tab_title()
            self._update_batch_label()
            if hasattr(self, "_auto_save_state"):
                self._auto_save_state(immediate=True)
            self._alert(f"✓ Đã xóa vĩnh viễn Lô {batch_num} (Lô đã đóng)!", "SUCCESS")
        finally:
            self._is_deleting_batch = False

    def _tree_click(self, event):
        iid = self.tree.identify_row(event.y)
        if iid:
            target = next((r for r in self.order_rows if r["iid"] == iid), None)
            if target and target.get("image"):
                self._load_sku_image_async(target["image"])

        region = self.tree.identify_region(event.x, event.y)
        col    = self.tree.identify_column(event.x)
        if region == "cell" and col == "#10":
            if iid:
                self._delete_row(iid)
        elif region == "cell" and col in ("#8", "#9"):
            if iid:
                self._show_onhand_locations_dialog(iid)

    def _show_onhand_locations_dialog(self, iid: str):
        """Mở popup hiển thị toàn bộ các Location On-Hand của SKU khi click vào cột Khu / Vị trí."""
        target = next((r for r in self.order_rows if r["iid"] == iid), None)
        if not target:
            return
        sku = str(target.get("sku") or "").strip()
        if not sku or sku.startswith(("---", "—")):
            return
        tracking = target.get("tracking", "")
        wh = (self.cmb_wh.get().strip() if hasattr(self, "cmb_wh") else "VNDL").upper()

        existing_dlg = getattr(self, "_onhand_dlg", None)
        if existing_dlg is not None:
            try:
                if existing_dlg.winfo_exists():
                    existing_dlg.destroy()
            except Exception:
                pass

        dlg = ctk.CTkToplevel(self.root)
        self._onhand_dlg = dlg
        dlg.title(f"📍 Danh sách Location On-Hand — {sku}")
        dlg.geometry("760x440")
        dlg.transient(self.root)
        dlg.lift()
        dlg.focus_force()

        item_name = target.get("item_name") or ""
        title_txt = f"📍 Vị trí On-Hand tại kho {wh}  |  Đơn: {tracking}"
        ctk.CTkLabel(dlg, text=title_txt, font=("Segoe UI", 12, "bold"), text_color="#0f172a").pack(anchor="w", padx=16, pady=(12, 2))
        ctk.CTkLabel(
            dlg,
            text=f"SKU: {sku}" + (f"  —  {item_name}" if item_name else ""),
            font=("Segoe UI", 10), text_color="#475569", wraplength=720, justify="left",
        ).pack(anchor="w", padx=16, pady=(0, 8))

        lbl_sum = ctk.CTkLabel(
            dlg, text="⏳ Đang tải danh sách vị trí...",
            font=("Segoe UI", 11, "bold"), text_color="#1d4ed8",
            fg_color="#eff6ff", corner_radius=6, height=30, padx=12, anchor="w",
        )
        lbl_sum.pack(fill="x", padx=16, pady=(0, 8))

        frm_tbl = tk.Frame(dlg, bg="#ffffff")
        frm_tbl.pack(fill="both", expand=True, padx=16, pady=(0, 10))
        cols = ("stt", "zone", "pathway", "location_id", "on_hand", "available", "locked")
        tv = ttk.Treeview(frm_tbl, columns=cols, show="headings", selectmode="browse")
        for cid, h_txt, w_px, anc in [
            ("stt",         "STT",         46, "center"),
            ("zone",        "Khu (Zone)",  86, "center"),
            ("pathway",     "Lối (Path)",  82, "center"),
            ("location_id", "Location ID", 220, "w"),
            ("on_hand",     "On-hand",     90, "center"),
            ("available",   "Available",   90, "center"),
            ("locked",      "Locked",      80, "center"),
        ]:
            tv.heading(cid, text=h_txt)
            tv.column(cid, width=w_px, anchor=anc, minwidth=w_px)
        vsb = ttk.Scrollbar(frm_tbl, orient="vertical", command=tv.yview)
        tv.configure(yscrollcommand=vsb.set)
        vsb.pack(side="right", fill="y")
        tv.pack(side="left", fill="both", expand=True)

        current_locs_holder = {"locs": []}

        def _populate(locs):
            try:
                if not dlg.winfo_exists():
                    return
            except Exception:
                return
            for ch in tv.get_children():
                tv.delete(ch)
            if locs is None:
                lbl_sum.configure(text="⚠️ Không tra được vị trí (Lỗi hoặc hết phiên WMS — thử bấm Kết nối lại).", fg_color="#fee2e2", text_color="#b91c1c")
                current_locs_holder["locs"] = []
                return
            current_locs_holder["locs"] = list(locs)
            if not locs:
                lbl_sum.configure(text=f"ℹ️ SKU {sku} hiện chưa có tồn kho On-Hand tại kho {wh}.", fg_color="#fef9c3", text_color="#854d0e")
                return
            tot_oh = sum(int(x.get("on_hand_quantity", 0)) for x in locs)
            tot_av = sum(int(x.get("available_quantity", 0)) for x in locs)
            tot_lk = sum(int(x.get("locked_quantity", 0)) for x in locs)
            valid_zones = WMSApiClient.REAL_ONHAND_ZONES.get(wh, set())
            zones_disp = []
            for x in locs:
                z_raw = str(x.get("zone_id") or "-").strip()
                z_up = z_raw.upper()
                z_lbl = z_raw if (not valid_zones or z_up in valid_zones) else f"{z_raw} (Ảo)"
                if z_lbl not in zones_disp:
                    zones_disp.append(z_lbl)
            zones = ", ".join(zones_disp)
            lbl_sum.configure(
                text=f"✓ Tìm thấy {len(locs)} vị trí (Khu: {zones})  |  Tổng On-hand: {tot_oh}  |  Khả dụng: {tot_av}  |  Đang khóa: {tot_lk}",
                fg_color="#dcfce7", text_color="#166534",
            )
            for idx, loc in enumerate(locs, start=1):
                z_raw = str(loc.get("zone_id") or "").strip()
                z_cell = z_raw if (not z_raw or not valid_zones or z_raw.upper() in valid_zones) else f"{z_raw} (Ảo)"
                tv.insert("", tk.END, values=(
                    idx,
                    z_cell,
                    loc.get("pathway_id", ""),
                    loc.get("location_id", ""),
                    loc.get("on_hand_quantity", 0),
                    loc.get("available_quantity", 0),
                    loc.get("locked_quantity", 0),
                ))

        def _fetch_live():
            lbl_sum.configure(text=f"⏳ Đang tra trực tiếp từ On-Hand Inventory Map ({wh})...", fg_color="#eff6ff", text_color="#1d4ed8")
            def _bg():
                l_cookies = getattr(getattr(self, "learner", None), "cookies", None) or {}
                if l_cookies and (l_cookies.get("csrftoken") or l_cookies.get("wms_user_skey")):
                    self.session_cookies = dict(l_cookies)
                    self.session_csrf = getattr(self.learner, "csrf", "") or self.session_cookies.get("csrftoken", "")
                cli = WMSApiClient(
                    self.session_cookies, self.session_csrf, self.api_patterns,
                    wh, is_fake=getattr(self, "is_fake_mode", False), allow_wh_switch=True,
                )
                locs = cli.fetch_sku_onhand_locations(sku, wh)
                if locs is None and not getattr(self, "is_fake_mode", False):
                    p_path = getattr(self, "patterns_path", "")
                    if p_path and os.path.exists(p_path):
                        try:
                            with open(p_path, "r", encoding="utf-8") as fp:
                                pdata = json.load(fp)
                            dc = pdata.get("cookies") or {}
                            if dc.get("csrftoken") or dc.get("wms_user_skey"):
                                self.session_cookies = dict(dc)
                                self.session_csrf = pdata.get("csrf", "") or dc.get("csrftoken", "")
                                cli = WMSApiClient(self.session_cookies, self.session_csrf, self.api_patterns, wh, is_fake=False, allow_wh_switch=True)
                                locs = cli.fetch_sku_onhand_locations(sku, wh)
                        except Exception:
                            pass
                if locs is not None:
                    if not hasattr(self, "_onhand_cache"):
                        self._onhand_cache = {}
                    if not hasattr(self, "_onhand_locs_cache"):
                        self._onhand_locs_cache = {}
                    summary = WMSApiClient.format_onhand_summary(locs, wh)
                    self._onhand_cache[(wh, sku)] = summary
                    self._onhand_locs_cache[(wh, sku)] = list(locs)
                    def _upd():
                        for b_st in getattr(self, "_batch_states", []):
                            for r in b_st.get("order_rows", []):
                                if r["sku"] == sku:
                                    r["onhand_loc"] = summary
                                    r["onhand_locations"] = list(locs)
                                    r["onhand_path"] = WMSApiClient.format_onhand_path_summary(locs, wh)
                        self._refresh_table()
                        _populate(locs)
                    self.root.after(0, _upd)
                else:
                    self.root.after(0, lambda: _populate(None))
            threading.Thread(target=_bg, daemon=True).start()

        def _copy_all():
            locs = current_locs_holder["locs"]
            if not locs:
                return
            txt = "\n".join(f"{x.get('zone_id', '')}\t{x.get('location_id', '')}\t{x.get('on_hand_quantity', 0)}" for x in locs)
            self.root.clipboard_clear()
            self.root.clipboard_append(txt)
            self._alert(f"✓ Đã copy {len(locs)} vị trí của SKU {sku} vào Clipboard!", "SUCCESS")

        frm_b = ctk.CTkFrame(dlg, fg_color="transparent")
        frm_b.pack(fill="x", padx=16, pady=(0, 12))
        ctk.CTkButton(frm_b, text="🔄 Tra lại từ WMS", width=136, height=32, fg_color="#2563eb", hover_color="#1d4ed8", font=("Segoe UI", 10, "bold"), command=_fetch_live).pack(side="left", padx=(0, 6))
        ctk.CTkButton(frm_b, text="📋 Copy tất cả Location", width=160, height=32, fg_color="#f1f5f9", hover_color="#e2e8f0", text_color="#0f172a", font=("Segoe UI", 10, "bold"), command=_copy_all).pack(side="left")
        ctk.CTkButton(frm_b, text="Đóng", width=90, height=32, fg_color="#94a3b8", command=dlg.destroy).pack(side="right")

        cached_locs = target.get("onhand_locations")
        if cached_locs is None and hasattr(self, "_onhand_locs_cache"):
            cached_locs = self._onhand_locs_cache.get((wh, sku))
        if cached_locs is not None:
            _populate(cached_locs)
        else:
            _fetch_live()

    def _tree_copy(self, event=None):
        selected = self.tree.focus()
        if not selected:
            return
        vals = self.tree.item(selected, "values")
        if not vals:
            return
        text = f"{vals[1]}\t{vals[2]}"
        self.root.clipboard_clear()
        self.root.clipboard_append(text)
        self._alert(f"Đã copy: {vals[1]} | {vals[2]}", "SUCCESS")

    def _tree_right_click(self, event):
        iid = self.tree.identify_row(event.y)
        if not iid:
            return
        self.tree.selection_set(iid)
        self.tree.focus(iid)
        target = next((r for r in self.order_rows if r["iid"] == iid), None)
        if not target:
            return
        tracking = target["tracking"]
        sku      = target["sku"]

        menu = tk.Menu(self.root, tearoff=0)
        menu.add_command(label="✏  Sửa số lượng nhận (Receive Qty)...",
                         command=lambda: self._edit_row_qty(iid))
        if int(target.get("sku_quality", 0) or 0) == 1 or getattr(self, "_qc_page_mode", "GOOD") == "DAMAGE":
            menu.add_command(label="🛠️  Sửa thông tin Damage (Type / Degree / Remark)...",
                             command=lambda: self._edit_row_damage_info(iid))
        menu.add_command(label="✓  Nhận đủ món này (Receive = Return)",
                         command=lambda: self._set_item_full(iid))
        menu.add_command(label=f"✓  Nhận đủ cả đơn {tracking}",
                         command=lambda: self._set_order_full(tracking))
        menu.add_command(label="📍  Tra lại Khu / Vị trí (On-Hand)",
                         command=self._retry_missing_onhand_lookups)
        menu.add_separator()
        menu.add_command(label=f"✕  Xóa đơn {tracking}",
                         command=lambda: self._delete_row(iid))
        menu.add_command(label="✕  Xóa / Đóng Lô này",
                         command=self._delete_current_batch)
        menu.add_separator()
        menu.add_command(label=f"Copy Tracking: {tracking}",
                         command=lambda: (self.root.clipboard_clear(), self.root.clipboard_append(tracking)))
        menu.add_command(label=f"Copy SKU: {sku}",
                         command=lambda: (self.root.clipboard_clear(), self.root.clipboard_append(sku)))
        menu.add_command(label="Copy dòng (Tracking + SKU)",
                         command=lambda: (self.root.clipboard_clear(), self.root.clipboard_append(f"{tracking}\t{sku}")))
        try:
            menu.tk_popup(event.x_root, event.y_root)
        finally:
            menu.grab_release()

    def _delete_row(self, iid: str):
        target = next((r for r in self.order_rows if r["iid"] == iid), None)
        if not target:
            return
        if "OK" in target["wms_status"]:
            self._alert("Không thể xóa đơn đã xử lý hoàn tất!", "WARN")
            return

        tracking = target["tracking"]
        if not messagebox.askyesno("Xác nhận xóa đơn", f"Bạn có chắc chắn muốn xóa đơn {tracking} không?"):
            return

        # Xóa in-place trên cùng danh sách để đồng bộ tuyệt đối với _batch_states
        self.order_rows[:] = [r for r in self.order_rows if r["tracking"] != tracking]
        if hasattr(self, "_batch_states") and self._batch_states and 0 <= self._active_batch < len(self._batch_states):
            self._batch_states[self._active_batch]["order_rows"] = self.order_rows
        self.scanned_trackings.discard(tracking)
        self.error_trackings.discard(tracking)
        if self.current_tracking == tracking:
            self.current_tracking = ""

        # Xóa khỏi lịch sử đơn chờ nếu đơn này bị xóa thủ công khỏi bảng
        try:
            if hasattr(self, "history_mgr") and self.history_mgr:
                self.history_mgr.delete_order(tracking)
                self._update_history_button_badge()
                self._refresh_history_dialog_if_open()
        except Exception:
            pass

        self._refresh_table()
        if hasattr(self, "_auto_save_state"):
            self._auto_save_state()
        self._alert(f"Đã xóa đơn {tracking}.", "SUCCESS")

    def _export_excel(self):
        if not self.order_rows:
            messagebox.showwarning("Thông báo", "Chưa có dữ liệu để xuất!", parent=self.root)
            return

        default_name = f"qc_report_{datetime.datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
        path = filedialog.asksaveasfilename(
            parent=self.root,
            title="Lưu báo cáo QC Excel",
            defaultextension=".xlsx",
            filetypes=[("Excel Files (*.xlsx)", "*.xlsx"), ("All Files (*.*)", "*.*")],
            initialfile=default_name
        )
        if not path:
            return

        wh_curr = (self.cmb_wh.get() if hasattr(self, "cmb_wh") else "VNDL").strip().upper()
        rows = []
        for idx, r in enumerate(self.order_rows):
            o_path = r.get("onhand_path") or ""
            if not o_path and r.get("onhand_locations"):
                o_path = WMSApiClient.format_onhand_path_summary(r["onhand_locations"], wh_curr)
            rows.append({
                "STT": idx + 1,
                "LM Tracking Number": r["tracking"],
                "SKU ID": r["sku"],
                "Tên sản phẩm": r.get("item_name", ""),
                "Return Qty": r["return_qty"],
                "Receive Qty": r["receive_qty"],
                "Kiểm tra": r["check"],
                "Trạng thái WMS": r["wms_status"],
                "Khu / Vị trí": r.get("onhand_loc", ""),
                "Lối (Path)": o_path,
            })

        def _putaway_sort_key(item: dict):
            z = str(item.get("Khu / Vị trí") or "").strip()
            p = str(item.get("Lối (Path)") or "").strip()
            if z.startswith("Khu "):
                z_rank = (0, z)
            elif "ảo" in z.lower():
                z_rank = (1, z)
            else:
                z_rank = (2, z)
            first_p = p.split(",")[0].strip() if p and p != "—" else "999999"
            try:
                p_num = (0, int(first_p))
            except Exception:
                p_num = (1, first_p)
            return (z_rank, p_num, item.get("LM Tracking Number", ""))

        putaway_rows = []
        for idx, r_sorted in enumerate(sorted(rows, key=_putaway_sort_key)):
            r_copy = dict(r_sorted)
            r_copy["STT"] = idx + 1
            putaway_rows.append(r_copy)

        try:
            if pd is not None:
                with pd.ExcelWriter(path) as writer:
                    pd.DataFrame(rows).to_excel(writer, sheet_name="Bao_Cao_QC", index=False)
                    pd.DataFrame(putaway_rows).to_excel(writer, sheet_name="Lo_Trinh_Putaway", index=False)
            else:
                raise ImportError("pandas/openpyxl is None")

            self._alert(f"Đã xuất {len(rows)} dòng dữ liệu ra file: {os.path.basename(path)}", "SUCCESS")
            self._append_wms_log(f"📁 Xuất file báo cáo QC thành công: {path}")
            messagebox.showinfo("Thành công", f"✅ Đã xuất {len(rows)} dòng dữ liệu thành công ra file:\n\n{path}", parent=self.root)
        except PermissionError:
            err_msg = f"Không thể lưu file vì file đang được mở trong Excel!\nVui lòng đóng file Excel '{os.path.basename(path)}' rồi bấm xuất lại."
            self._alert(err_msg, "ERROR")
            messagebox.showerror("Lỗi mở file", err_msg, parent=self.root)
        except Exception as e:
            # Tự động xuất ra file CSV dự phòng nếu openpyxl gặp sự cố
            try:
                import csv
                csv_path = os.path.splitext(path)[0] + ".csv"
                with open(csv_path, "w", encoding="utf-8-sig", newline="") as f:
                    writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
                    writer.writeheader()
                    writer.writerows(rows)
                self._alert(f"Đã xuất báo cáo CSV: {os.path.basename(csv_path)} ({len(rows)} dòng)", "SUCCESS")
                self._append_wms_log(f"📁 Xuất file báo cáo thành công (CSV): {csv_path}")
                messagebox.showinfo("Thành công", f"✅ Đã xuất {len(rows)} dòng dữ liệu ra file CSV:\n\n{csv_path}", parent=self.root)
            except Exception as e2:
                err_msg = f"Lỗi khi xuất file Excel: {e}"
                self._alert(err_msg, "ERROR")
                self._append_wms_log(f"❌ {err_msg}")
                messagebox.showerror("Lỗi xuất Excel", err_msg, parent=self.root)

    # =========================================================================
    # TAB 2: V5 TURBO 3-WAVE ENGINE, BATCH PASTE, FILTER & SUMMARY DIALOG
    # =========================================================================
    def _get_batch_idx_by_num(self, batch_num: int):
        for i, s in enumerate(getattr(self, "_batch_states", [])):
            if s.get("batch_num") == batch_num:
                return i
        return None

    def _refresh_batch_by_num(self, batch_num: int):
        idx = self._get_batch_idx_by_num(batch_num)
        if idx is not None:
            self._refresh_batch_table(idx)

    def _set_batch_filter(self, filter_key: str):
        if not self._batch_states:
            return
        self._batch_states[self._active_batch]["filter_mode"] = filter_key
        self._refresh_table()

    def _read_wave_config(self) -> WaveConfig:
        def _clamp(widget, default, lo, hi):
            try:
                v = int(widget.get().strip())
                return max(lo, min(hi, v))
            except Exception:
                return default
        return WaveConfig(
            qc_workers=_clamp(getattr(self, "ent_qc_w", None), TURBO_QC_WORKERS, 1, 12),
            judge_workers=_clamp(getattr(self, "ent_judge_w", None), TURBO_JUDGE_WORKERS, 1, 12),
            receive_workers=_clamp(getattr(self, "ent_rcv_w", None), TURBO_RECEIVE_WORKERS, 1, 6),
            auto_fallback_box=bool(getattr(self, "var_auto_fallback", None).get()) if hasattr(self, "var_auto_fallback") else True,
        )

    def _stop_wms(self):
        if not self._batch_states:
            return
        curr = self._batch_states[self._active_batch]
        b_num = curr.get("batch_num", self._active_batch + 1)
        if "Chờ kho" in curr.get("status_text", "") and not curr.get("is_running"):
            self.coordinator.cancel_batch(b_num)
            curr["status_text"] = ""
            curr["progress_label"] = "Đã hủy hàng đợi"
            self._refresh_table()
            self._append_wms_log(f"⏹️ [Lô {b_num}] Đã hủy xếp hàng đợi.")
            return
        if curr.get("is_running", False):
            curr["is_stopped"] = True
            ev = curr.get("cancel_event")
            if ev is not None:
                ev.set()
            # KHÔNG gọi release_batch ở đây — worker sẽ tự release trong finally sau executor.shutdown()!
            self._append_wms_log(f"🛑 [Lô {b_num}] Đã gửi tín hiệu dừng tức thì! Chờ các request đang gửi hoàn tất...")
            self.btn_stop.configure(state="disabled")
        else:
            self._append_wms_log(f"ℹ️ [Lô {b_num}] Hiện không trong tiến trình chạy WMS.")

    def _on_tabqc_queue_ready(self, batch_num: int, wh_code: str, box_id: str):
        target_state = next((s for s in self._batch_states if s.get("batch_num") == batch_num), None)
        if target_state and not target_state.get("is_running", False):
            target_state["status_text"] = ""
            target_state["is_running"] = True
            target_state["is_stopped"] = False
            cancel_ev = threading.Event()
            target_state["cancel_event"] = cancel_ev
            fb_box = target_state.get("fallback_box_id", "")
            opts = dict(target_state.pop("_queued_run_opts", {}) or {})
            if "wave_cfg" not in opts:
                opts["wave_cfg"] = self._read_wave_config()
            self._append_wms_log(f"🚀 [KHO ĐÃ SẴN SÀNG] Tự động kích hoạt Lô {batch_num} (Kho {wh_code}, Box {box_id})!")
            self._dirty_batch_nums.add(batch_num)
            threading.Thread(
                target=self._run_wms_worker,
                args=(box_id, wh_code, target_state, fb_box, cancel_ev, opts),
                daemon=True,
            ).start()

    def _start_wms_thread(self, retry_failed_only: bool = False, only_states=None, override_box_id: str = "", target_batch_state: dict = None):
        if not self._has_valid_session():
            ans = messagebox.askyesno(
                "Chưa có Session Shopee WMS",
                "Tool chưa có Session đăng nhập Shopee WMS (hoặc Session đã hết hạn).\n\n"
                "👉 Bạn có muốn mở Chrome để ĐĂNG NHẬP & KẾT NỐI ngay bây giờ không?\n\n"
                "  Chọn 'Yes' để mở Chrome kết nối tự động.\n"
                "  Chọn 'No' nếu bạn muốn bật công tắc 'Fake API (Demo)' để chạy thử nghiệm."
            )
            if ans:
                self._start_capture()
            return

        self._save_active_batch_state()
        current_state = target_batch_state or self._batch_states[self._active_batch]
        b_num = current_state.get("batch_num", self._active_batch + 1)
        if current_state.get("is_running", False):
            messagebox.showinfo("Đang chạy", f"Lô {b_num} đang chạy WMS!")
            return

        is_dmg = (current_state.get("quality_mode", getattr(self, "_qc_page_mode", "GOOD")) == "DAMAGE")
        wh_code = (current_state.get("wh_code") or self.cmb_wh.get().strip() or "VNDL").strip().upper()

        box_id = (override_box_id or current_state.get("box_id") or self.ent_box.get().strip()).strip().upper()
        if not box_id:
            if self.is_fake_mode:
                box_id = f"RIB00{b_num * 2:03d}" if is_dmg else f"RIB00{b_num * 2 - 1:03d}"
            else:
                messagebox.showwarning("Thiếu Box ID", "Vui lòng nhập Mã Box ID!")
                return

        ok_box, err_box, sug_box = validate_box_for_quality_mode(box_id, is_damage_mode=is_dmg, wh_code=wh_code)
        if not ok_box:
            SoundService.beep_error()
            if messagebox.askyesno(
                "Chặn Sai Rổ Chẵn / Lẻ (Box Guard)",
                f"{err_box}\n\n👉 Bạn có muốn TỰ ĐỘNG ĐỔI sang rổ đúng quy tắc [{sug_box}] để chạy ngay không?",
            ):
                box_id = sug_box
                if current_state == self._batch_states[self._active_batch] and hasattr(self, "ent_box"):
                    self.ent_box.configure(state="normal")
                    self.ent_box.delete(0, tk.END)
                    self.ent_box.insert(0, box_id)
                    if current_state.get("is_box_locked"):
                        self.ent_box.configure(state="disabled")
                    self._update_box_parity_badge()
            else:
                return

        fb_box = "" if override_box_id else (current_state.get("fallback_box_id") or (self.ent_fallback_box.get().strip() if hasattr(self, "ent_fallback_box") else "")).strip().upper()
        if fb_box == box_id:
            fb_box = ""
        if fb_box:
            ok_fb, err_fb, sug_fb = validate_box_for_quality_mode(fb_box, is_damage_mode=is_dmg, wh_code=wh_code)
            if not ok_fb:
                SoundService.beep_error()
                if messagebox.askyesno(
                    "Sai Rổ Phụ Chẵn / Lẻ (Fallback Box Guard)",
                    f"Box phụ [{fb_box}] không đúng quy tắc Chẵn/Lẻ:\n{err_fb}\n\n👉 Tự động đổi Box phụ sang [{sug_fb}]?",
                ):
                    fb_box = sug_fb if sug_fb != box_id else suggest_paired_box(sug_fb, to_damage=is_dmg, wh_code=wh_code)
                    if current_state == self._batch_states[self._active_batch] and hasattr(self, "ent_fallback_box"):
                        self.ent_fallback_box.configure(state="normal")
                        self.ent_fallback_box.delete(0, tk.END)
                        self.ent_fallback_box.insert(0, fb_box)
                else:
                    return

        current_state["box_id"] = box_id
        current_state["fallback_box_id"] = fb_box
        current_state["wh_code"] = wh_code
        self._save_config()

        # Lọc đơn hợp lệ (tách lỗi WMS khỏi lỗi kiểm SKU để Retry luôn chọn lại được!)
        eligible_trks = []
        seen = set()
        for r in current_state["order_rows"]:
            t = r["tracking"]
            if t in seen:
                continue
            ws = r.get("wms_state", "")
            st_l = str(r.get("wms_status", "")).lower()
            ck = str(r.get("check", ""))
            if ws in ("DONE_PRIMARY", "DONE_FALLBACK") or ("hoàn tất" in st_l) or ("đã vào box" in st_l):
                continue
            if "BLOCK" in ck.upper() or "Dư" in ck or "SKU lạ" in ck:
                continue
            if only_states is not None:
                if ws not in only_states:
                    continue
            elif retry_failed_only:
                if ws not in ("FAILED_HARD", "DEFERRED_BOX", "AUTH_PAUSED") and "lỗi" not in st_l:
                    continue
            else:
                if t in current_state["error_trackings"] and "Lỗi" in ck:
                    continue
            seen.add(t)
            eligible_trks.append(t)

        if not eligible_trks:
            messagebox.showwarning(
                "Thông báo",
                "Không có đơn lỗi nào cần chạy lại!" if retry_failed_only else "Không có đơn hàng hợp lệ để xử lý trong Lô này!",
            )
            return

        wave_cfg = self._read_wave_config()
        can_run, status = self.coordinator.can_start_batch(b_num, wh_code, box_id, fallback_box_id=fb_box)
        run_opts = {
            "retry_failed_only": retry_failed_only,
            "only_states": only_states,
            "eligible_trks": eligible_trks,
            "wave_cfg": wave_cfg,
        }
        if not can_run:
            if status == "QUEUED":
                current_state["status_text"] = f"⏳ Chờ kho ({wh_code})..."
                current_state["progress_label"] = f"⏳ Đang xếp hàng đợi kho {wh_code}..."
                current_state["_queued_run_opts"] = run_opts
                self._refresh_batch_by_num(b_num)
                self._append_wms_log(f"⏳ [Lô {b_num}] Khác kho đang chạy ({self.coordinator.active_wh}) -> Đã đưa vào hàng đợi thông minh!")
                messagebox.showinfo(
                    "Đã xếp hàng đợi",
                    f"Lô {b_num} ({wh_code}) đã xếp hàng đợi! Khi kho {self.coordinator.active_wh} hoàn tất, Lô {b_num} sẽ tự động chạy.",
                )
                return
            elif "ERROR_BOX_COLLISION" in status:
                messagebox.showerror("Trùng Mã Box ID", status)
                return
            else:
                messagebox.showwarning("Không thể bắt đầu", f"Trạng thái: {status}")
                return

        cancel_ev = threading.Event()
        current_state["is_running"] = True
        current_state["is_stopped"] = False
        current_state["status_text"] = ""
        current_state["cancel_event"] = cancel_ev
        current_state["progress_pct"] = 2
        current_state["progress_label"] = f"Đang khởi tạo Turbo 3-Wave ({len(eligible_trks)} đơn)..."

        if current_state == self._batch_states[self._active_batch]:
            self.btn_wms.configure(state="disabled", text=f"⏳  Lô {b_num} đang chạy WMS...")
            self.btn_stop.configure(state="normal")
            if hasattr(self, "ent_scan"):
                self.ent_scan.configure(state="disabled")
            if hasattr(self, "ent_box"):
                self.ent_box.configure(state="disabled")
            if hasattr(self, "ent_fallback_box"):
                self.ent_fallback_box.configure(state="disabled")
        self._refresh_batch_by_num(b_num)

        threading.Thread(
            target=self._run_wms_worker,
            args=(box_id, wh_code, current_state, fb_box, cancel_ev, run_opts),
            daemon=True,
        ).start()

    def _run_wms_worker(
        self,
        box_id: str,
        wh_code: str,
        batch_state: dict = None,
        fallback_box_id: str = "",
        cancel_event: threading.Event = None,
        run_opts: dict = None,
    ):
        if batch_state is None:
            batch_state = self._batch_states[self._active_batch]
        b_num = batch_state.get("batch_num", 1)
        rows = list(batch_state.get("order_rows", []))
        checkpoints = batch_state.setdefault("order_checkpoints", {})
        eligible_set = set((run_opts or {}).get("eligible_trks") or [])
        is_dmg_batch = (batch_state.get("quality_mode", "GOOD") == "DAMAGE")
        def_q = 1 if is_dmg_batch else 0
        def_dt = int(batch_state.get("damage_type", DEFAULT_DAMAGE_TYPE) or DEFAULT_DAMAGE_TYPE) if is_dmg_batch else 0
        def_dd = int(batch_state.get("damage_degree", DEFAULT_DAMAGE_DEGREE) or DEFAULT_DAMAGE_DEGREE) if is_dmg_batch else 0
        def_rm = str(batch_state.get("remark", "") or "").strip() if is_dmg_batch else ""

        orders_payload = []
        seen = set()
        for r in rows:
            trk = r["tracking"]
            if trk in seen:
                continue
            if eligible_set and trk not in eligible_set:
                continue
            seen.add(trk)
            items = []
            for x in rows:
                if (
                    x["tracking"] == trk
                    and "BLOCK" not in str(x.get("check", "")).upper()
                    and not str(x.get("sku", "")).startswith(("---", "—"))
                ):
                    row_q = int(x.get("sku_quality", def_q) or 0)
                    items.append({
                        "sku": x["sku"],
                        "qty": x["receive_qty"] if x["receive_qty"] > 0 else x["return_qty"],
                        "sku_quality": row_q,
                        "damage_type": int(x.get("damage_type", def_dt) or def_dt) if row_q == 1 else 0,
                        "damage_degree": int(x.get("damage_degree", def_dd) or def_dd) if row_q == 1 else 0,
                        "remark": str(x.get("remark", def_rm) or ""),
                    })
            if not items:
                continue
            cp = checkpoints.get(trk, {})
            first_it = items[0]
            orders_payload.append({
                "tracking": trk,
                "items": items,
                "sku_quality": first_it["sku_quality"],
                "damage_type": first_it["damage_type"],
                "damage_degree": first_it["damage_degree"],
                "remark": first_it["remark"],
                "asn": cp.get("asn") or getattr(self, "tracking_to_asn", {}).get(trk, ""),
                "qc_task_id": cp.get("qc_task_id") or getattr(self, "tracking_to_task_id", {}).get(trk, ""),
                "qc_done": bool(cp.get("qc_done", False)),
                "judge_done": bool(cp.get("judge_done", False)),
                "receive_done": bool(cp.get("receive_done", False)),
                "judge_map": cp.get("judge_map") or {},
                "received_skus": cp.get("received_skus") or [],
                "actual_box_id": cp.get("actual_box_id") or "",
            })

        try:
            base_client = WMSApiClient(
                self.session_cookies,
                self.session_csrf,
                self.api_patterns,
                wh_code,
                is_fake=self.is_fake_mode,
                allow_wh_switch=True,
                pool_maxsize=8,
            )
            wave_cfg = (run_opts or {}).get("wave_cfg") or WaveConfig()
            engine = WavePipelineEngine(
                base_client=base_client,
                coordinator=self.coordinator,
                config=wave_cfg,
                on_event=lambda ev: self._enqueue_ui_event({"type": "pipeline_event", "payload": ev}),
            )
            summary = engine.run_batch(
                batch_num=b_num,
                wh_code=wh_code,
                primary_box_id=box_id,
                orders=orders_payload,
                fallback_box_id=fallback_box_id,
                cancel_event=cancel_event,
            )

            # Ghi lịch sử hàng loạt 1 lần duy nhất sau khi xong lô (tránh nghẽn đĩa 200 lần/100 đơn!)
            if hasattr(self, "history_mgr") and self.history_mgr:
                bulk_recs = []
                for cat_list, is_done in [
                    (summary.done_primary, True),
                    (summary.done_fallback, True),
                    (summary.deferred_box, False),
                    (summary.failed_hard, False),
                ]:
                    for it in cat_list:
                        trk = it["tracking"]
                        ord_rows = [r for r in rows if r["tracking"] == trk]
                        skus_meta = [
                            {
                                "sku": r["sku"],
                                "item_name": r.get("item_name", ""),
                                "return_qty": int(r.get("return_qty", 1) or 1),
                                "receive_qty": int(r.get("receive_qty", 0) or 0),
                            }
                            for r in ord_rows if not str(r.get("sku", "")).startswith(("---", "—"))
                        ]
                        eff_box = it.get("actual_box_id") or box_id
                        bulk_recs.append({
                            "tracking": trk,
                            "batch_num": b_num,
                            "wh_code": wh_code,
                            "box_id": eff_box,
                            "actual_box_id": it.get("actual_box_id") or "",
                            "skus": skus_meta,
                            "is_done": is_done,
                            "status": "DONE" if is_done else ("BOX_CONFLICT" if it["state"] == "DEFERRED_BOX" else "FAILED"),
                            "wms_status": f"✅ Box [{eff_box}]" if is_done else (it.get("user_summary") or it.get("message") or "Lỗi WMS"),
                            "check_status": "Đủ ✓" if is_done else (ord_rows[0].get("check", "Đủ ✓") if ord_rows else "Đủ ✓"),
                            "error_tier": "" if is_done else it.get("error_tier", ""),
                            "failed_stage": "" if is_done else it.get("failed_phase", ""),
                            "error_detail": "" if is_done else it.get("message", ""),
                            "retry_count": it.get("retry_count", 0),
                        })
                try:
                    self.history_mgr.record_orders_bulk(bulk_recs)
                except Exception as he:
                    print(f"[Bulk History Error]: {he}")
        except Exception as exc:
            self._append_wms_log(f"❌ [Lô {b_num}] Lỗi tiến trình Turbo: {exc}")
        finally:
            batch_state["is_running"] = False
            batch_state["cancel_event"] = None
            self.coordinator.release_batch(b_num)
            self._enqueue_ui_event({"type": "callable", "fn": lambda st=batch_state: self._finish_wms(st)})

    def _handle_pipeline_ui_event(self, ev: dict):
        """Xử lý mọi sự kiện từ WavePipelineEngine trên Tk main thread (100% thread-safe)."""
        etype = ev.get("type")
        b_num = ev.get("batch_num")
        idx = self._get_batch_idx_by_num(b_num)
        if idx is None:
            return
        st = self._batch_states[idx]

        if etype == "log":
            self._log_on_main(f"[Lô {b_num}] {ev.get('message', '')}")
        elif etype == "wave_start":
            st["progress_label"] = f"{ev.get('label', '')} (0/{ev.get('total', 0)})"
            st["progress_pct"] = 5
            self._dirty_batch_nums.add(b_num)
        elif etype == "progress":
            st["progress_pct"] = int(ev.get("pct", 0) or 0)
            st["progress_label"] = f"{ev.get('label', '')} ({ev.get('done', 0)}/{ev.get('total', 0)})"
            if idx == self._active_batch:
                if hasattr(self, "qc_prog_bar"):
                    self.qc_prog_bar.set(max(0.0, min(1.0, st["progress_pct"] / 100.0)))
                if hasattr(self, "lbl_qc_prog"):
                    self.lbl_qc_prog.configure(text=st["progress_label"])
            self._update_tab_title_for_batch(idx)
        elif etype == "order_update":
            trk = ev.get("tracking")
            wms_state = ev.get("wms_state", "")
            wms_status = ev.get("wms_status", "")
            actual_box = ev.get("actual_box_id", "")
            for r in st["order_rows"]:
                if r["tracking"] == trk:
                    r["wms_state"] = wms_state
                    r["wms_status"] = wms_status
                    if actual_box:
                        r["actual_box_id"] = actual_box
                    if ev.get("error"):
                        r["error_info"] = ev["error"]
            st.setdefault("order_checkpoints", {})[trk] = {
                "asn": ev.get("asn", ""),
                "qc_task_id": ev.get("qc_task_id", ""),
                "qc_done": ev.get("qc_done", False),
                "judge_done": ev.get("judge_done", False),
                "receive_done": ev.get("receive_done", False),
                "judge_map": ev.get("judge_map") or {},
                "received_skus": ev.get("received_skus") or [],
                "actual_box_id": actual_box,
            }
            self._dirty_batch_nums.add(b_num)
        elif etype == "auth_paused":
            self._alert("🔒 Phiên đăng nhập Shopee WMS đã hết hạn! Hãy kết nối lại rồi bấm chạy tiếp.", "ERROR")
            SoundService.beep_error()
        elif etype == "batch_done":
            sm = ev.get("summary") or {}
            st["last_summary"] = sm
            st["progress_pct"] = 100
            st["progress_label"] = (
                f"🏁 Hoàn tất ({sm.get('elapsed_sec', 0)}s): "
                f"✅ {sm.get('done_primary_count', 0)} | 📦 phụ: {sm.get('done_fallback_count', 0)} | "
                f"🟠 chờ Box: {sm.get('deferred_box_count', 0)} | 🔴 lỗi: {sm.get('failed_hard_count', 0)}"
            )
            bad = sm.get("failed_hard_count", 0) + sm.get("deferred_box_count", 0)
            fb_cnt = sm.get("done_fallback_count", 0)
            if idx == self._active_batch:
                if bad > 0 or fb_cnt > 0:
                    SoundService.beep_physical_alert()
                else:
                    SoundService.beep_success()
                self._show_batch_summary_dialog(st)
            else:
                # Focus-Safe: Không cướp focus khi nhân viên đang bắn barcode ở Lô khác!
                st["has_unread_result"] = True
                self._alert(f"🏁 Lô {b_num} chạy ngầm đã xong ({sm.get('done_primary_count', 0)} OK / {bad} lỗi) — bấm sang tab Lô {b_num} để xem!", "WARN" if bad else "SUCCESS")
            self._dirty_batch_nums.add(b_num)

    def _finish_wms(self, batch_state: dict = None):
        if batch_state and batch_state in self._batch_states:
            b_idx = self._batch_states.index(batch_state)
            self._refresh_batch_table(b_idx)
        curr = self._batch_states[self._active_batch] if self._batch_states else None
        if curr == batch_state or (curr and not curr.get("is_running", False)):
            self._restore_batch_state(self._active_batch)
        self._update_history_button_badge()
        self._refresh_history_dialog_if_open()
        self._auto_save_state()

    def _show_active_batch_summary(self):
        if self._batch_states:
            self._show_batch_summary_dialog(self._batch_states[self._active_batch])

    def _show_batch_summary_dialog(self, batch_state: dict):
        sm = batch_state.get("last_summary")
        if not sm:
            return
        b_num = batch_state.get("batch_num", 1)
        dlg = ctk.CTkToplevel(self.root)
        dlg.title(f"📊 Tổng Kết Lô {b_num} [{sm.get('wh_code', 'VNDL')}] — Cảnh Báo Rổ Vật Lý")
        dlg.geometry("820x560")
        dlg.transient(self.root)

        ctk.CTkLabel(
            dlg,
            text=f"📊 TỔNG KẾT LÔ {b_num} — HOÀN TẤT TRONG {sm.get('elapsed_sec', 0)} GIÂY",
            font=("Segoe UI", 14, "bold"),
            text_color="#0f172a",
        ).pack(anchor="w", padx=16, pady=(14, 6))

        frm_cards = ctk.CTkFrame(dlg, fg_color="transparent")
        frm_cards.pack(fill="x", padx=16, pady=(0, 8))
        for title, val, bg, fg in [
            ("Tổng đơn", sm.get("total_orders", 0), "#f1f5f9", "#0f172a"),
            (f"✅ Box {sm.get('primary_box_id', '')}", sm.get("done_primary_count", 0), "#dcfce7", "#166534"),
            ("📦 Box phụ", sm.get("done_fallback_count", 0), "#e0f2fe", "#075985"),
            ("🟠 Chờ Box", sm.get("deferred_box_count", 0), "#fef3c7", "#92400e"),
            ("🔴 Lỗi cứng", sm.get("failed_hard_count", 0), "#fee2e2", "#991b1b"),
        ]:
            c = ctk.CTkFrame(frm_cards, fg_color=bg, corner_radius=8)
            c.pack(side="left", expand=True, fill="x", padx=4)
            ctk.CTkLabel(c, text=str(val), font=("Segoe UI", 18, "bold"), text_color=fg).pack(pady=(6, 0))
            ctk.CTkLabel(c, text=title, font=("Segoe UI", 10, "bold"), text_color=fg).pack(pady=(0, 6))

        pull_out = list(sm.get("failed_hard", [])) + list(sm.get("deferred_box", []))
        fb_list = list(sm.get("done_fallback", []))

        if pull_out:
            sample = ", ".join(x["tracking"] for x in pull_out[:12])
            if len(pull_out) > 12:
                sample += f" ... (+{len(pull_out) - 12} đơn)"
            ctk.CTkLabel(
                dlg,
                text=f"🚨 CẢNH BÁO RỔ VẬT LÝ [{sm.get('primary_box_id')}]: Có {len(pull_out)} đơn CHƯA VÀO RỔ — hãy nhặt riêng ra trước khi đóng rổ!\n{sample}",
                fg_color="#fef2f2", text_color="#991b1b", corner_radius=8,
                font=("Segoe UI", 11, "bold"), justify="left", anchor="w", padx=12, pady=8, wraplength=760,
            ).pack(fill="x", padx=16, pady=(0, 6))

        if fb_list:
            fb_trks = ", ".join(x["tracking"] for x in fb_list)
            ctk.CTkLabel(
                dlg,
                text=f"📦 CHUYỂN SANG RỔ PHỤ [{sm.get('fallback_box_id')}]: {len(fb_list)} đơn Similar SKU đã tự động vào Box phụ:\n{fb_trks}",
                fg_color="#fffbeb", text_color="#92400e", corner_radius=8,
                font=("Segoe UI", 11, "bold"), justify="left", anchor="w", padx=12, pady=8, wraplength=760,
            ).pack(fill="x", padx=16, pady=(0, 6))

        txt = ctk.CTkTextbox(dlg, font=("Consolas", 10), fg_color="#f8fafc", text_color="#0f172a")
        txt.pack(fill="both", expand=True, padx=16, pady=(0, 10))
        details = pull_out + fb_list
        if not details:
            txt.insert(tk.END, f"🎉 100% đơn hàng ({sm.get('done_primary_count', 0)}/{sm.get('total_orders', 0)}) đã vào Box [{sm.get('primary_box_id')}] thành công!\n")
        else:
            for it in details:
                txt.insert(
                    tk.END,
                    f"[{it.get('state')}] {it.get('tracking')} | Box: {it.get('actual_box_id') or '—'} | {it.get('user_summary') or it.get('message')}\n",
                )
        txt.configure(state="disabled")

        frm_act = ctk.CTkFrame(dlg, fg_color="transparent")
        frm_act.pack(fill="x", padx=16, pady=(0, 12))

        if pull_out:
            ctk.CTkButton(
                frm_act, text="🔄 Chạy lại đơn lỗi", fg_color="#f59e0b", hover_color="#d97706",
                font=("Segoe UI", 10, "bold"),
                command=lambda: (dlg.destroy(), self._start_wms_thread(retry_failed_only=True, target_batch_state=batch_state)),
            ).pack(side="left", padx=(0, 6))

        if sm.get("deferred_box"):
            def _push_sim():
                nb = ctk.CTkInputDialog(text="Nhập mã Box mới cho các đơn Similar SKU (chỉ chạy bước Receive):", title="Đẩy nhóm Similar vào Box mới").get_input()
                if nb and nb.strip():
                    dlg.destroy()
                    self._start_wms_thread(retry_failed_only=True, only_states=["DEFERRED_BOX"], override_box_id=nb.strip().upper(), target_batch_state=batch_state)
            ctk.CTkButton(
                frm_act, text="📦 Đẩy nhóm Similar sang Box mới...", fg_color="#0284c7", hover_color="#0369a1",
                font=("Segoe UI", 10, "bold"), command=_push_sim,
            ).pack(side="left", padx=4)

        if pull_out:
            ctk.CTkButton(
                frm_act, text="✂️ Tách lỗi → Lô mới", fg_color="#7c3aed", hover_color="#6d28d9",
                font=("Segoe UI", 10, "bold"),
                command=lambda: (dlg.destroy(), self._split_failed_orders_to_new_batch(batch_state)),
            ).pack(side="left", padx=4)

            def _copy_failed():
                self.root.clipboard_clear()
                self.root.clipboard_append("\n".join(x["tracking"] for x in pull_out))
                self._alert(f"📋 Đã copy {len(pull_out)} mã đơn lỗi vào Clipboard!", "SUCCESS")
            ctk.CTkButton(
                frm_act, text="📋 Copy mã lỗi", fg_color="#475569", hover_color="#334155",
                font=("Segoe UI", 10, "bold"), command=_copy_failed,
            ).pack(side="left", padx=4)

        ctk.CTkButton(frm_act, text="Đóng", width=90, command=dlg.destroy).pack(side="right")

    def _split_failed_orders_to_new_batch(self, src_state: dict = None):
        st = src_state or (self._batch_states[self._active_batch] if self._batch_states else None)
        if not st:
            return
        if st.get("is_running"):
            messagebox.showwarning("Đang chạy", "Hãy đợi Lô chạy xong trước khi tách đơn lỗi!")
            return
        failed_trks = {
            r["tracking"] for r in st["order_rows"]
            if r.get("wms_state") in ("FAILED_HARD", "DEFERRED_BOX", "AUTH_PAUSED") or "lỗi" in str(r.get("wms_status", "")).lower()
        }
        if not failed_trks:
            messagebox.showinfo("Không có đơn lỗi", "Lô hiện tại không có đơn lỗi hoặc chờ Box để tách.")
            return
        moving_rows = [r for r in st["order_rows"] if r["tracking"] in failed_trks]
        st["order_rows"][:] = [r for r in st["order_rows"] if r["tracking"] not in failed_trks]
        cps_moved = {}
        for t in failed_trks:
            st["scanned_trackings"].discard(t)
            st["error_trackings"].discard(t)
            if t in st.get("order_checkpoints", {}):
                cps_moved[t] = st["order_checkpoints"].pop(t)

        src_wh = st.get("wh_code", "VNDL")
        src_num = st.get("batch_num", 1)
        self._refresh_batch_by_num(src_num)

        self._new_batch()
        new_st = self._batch_states[self._active_batch]
        new_st["wh_code"] = src_wh
        new_st["order_checkpoints"].update(cps_moved)
        for r in moving_rows:
            self._row_counter += 1
            r["iid"] = f"r{self._row_counter}"
            new_st["order_rows"].append(r)
            new_st["scanned_trackings"].add(r["tracking"])
        new_st["_row_counter"] = self._row_counter
        self._refresh_table()
        if hasattr(self, "_auto_save_state"):
            self._auto_save_state()
        self._alert(f"✂️ Đã tách {len(failed_trks)} đơn lỗi từ Lô {src_num} sang Lô {new_st['batch_num']}! Nhập Box mới để chạy tiếp.", "SUCCESS")

    def _open_batch_paste_dialog(self):
        if not self._batch_states:
            return
        curr = self._batch_states[self._active_batch]
        if curr.get("is_running"):
            messagebox.showwarning("Đang chạy", "Lô hiện tại đang chạy WMS! Hãy tạo + Lô Mới để dán đơn.")
            return

        dlg = ctk.CTkToplevel(self.root)
        dlg.title("📋 Dán Danh Sách 50–100 Mã Vận Đơn Vào Lô QC")
        dlg.geometry("560x440")
        dlg.transient(self.root)

        ctk.CTkLabel(
            dlg,
            text="Dán danh sách mã vận đơn (mỗi dòng 1 mã hoặc cách nhau dấu phẩy/tab):",
            font=("Segoe UI", 11, "bold"), text_color="#1e293b",
        ).pack(anchor="w", padx=16, pady=(12, 4))

        txt_in = ctk.CTkTextbox(dlg, font=("Consolas", 11))
        txt_in.pack(fill="both", expand=True, padx=16, pady=4)

        var_auto = tk.BooleanVar(value=True)
        ctk.CTkCheckBox(
            dlg, text="⚡ Tự động nhận đủ SL (Đủ ✓) ngay khi nạp", variable=var_auto,
            font=("Segoe UI", 11, "bold"),
        ).pack(anchor="w", padx=16, pady=6)

        def _do_paste():
            raw = txt_in.get("1.0", tk.END)
            tokens = [t.strip().upper() for t in re.split(r"[\r\n,;\t ]+", raw) if len(t.strip()) >= 6]
            unique_trks = list(dict.fromkeys(tokens))
            if not unique_trks:
                messagebox.showwarning("Danh sách trống", "Chưa có mã vận đơn hợp lệ!", parent=dlg)
                return
            dlg.destroy()
            self._bulk_import_trackings(unique_trks, auto_fill=bool(var_auto.get()))

        frm_b = ctk.CTkFrame(dlg, fg_color="transparent")
        frm_b.pack(fill="x", padx=16, pady=(4, 12))
        ctk.CTkButton(frm_b, text="Hủy", width=90, fg_color="#94a3b8", command=dlg.destroy).pack(side="right", padx=4)
        ctk.CTkButton(frm_b, text="🚀 Nạp Vào Lô Ngay", width=160, fg_color="#7c3aed", hover_color="#6d28d9", font=("Segoe UI", 11, "bold"), command=_do_paste).pack(side="right", padx=4)

    def _load_orders_from_intransit_file(self):
        if not self.expected_data:
            messagebox.showwarning("Chưa có file In-Transit", "Vui lòng bấm '↑ IN-TRANSIT' tải file Excel trước!")
            return
        already = set()
        for s in self._batch_states:
            already.update(s.get("scanned_trackings", set()))
        remaining = [k for k in self.expected_data.keys() if k not in already]
        if not remaining:
            messagebox.showinfo("Đã nạp hết", "Toàn bộ đơn trong file In-Transit đã nằm trong các Lô!")
            return
        ans = ctk.CTkInputDialog(
            text=f"Còn {len(remaining)} đơn chưa nạp trong file In-Transit.\nNhập số đơn muốn nạp vào Lô hiện tại (VD: 50 hoặc 100):",
            title="⚡ Nạp nhanh từ File In-Transit",
        ).get_input()
        try:
            n = max(1, min(len(remaining), int(str(ans or "").strip())))
        except Exception:
            return
        self._bulk_import_trackings(remaining[:n], auto_fill=True)

    def _bulk_import_trackings(self, trackings: list, auto_fill: bool = True):
        """Nạp hàng loạt 50-100 mã vận đơn vào Lô hiện tại (ưu tiên dữ liệu In-Transit, tra cứu WMS song song)."""
        curr = self._batch_states[self._active_batch]
        target_b_num = curr["batch_num"]
        selected_wh = (self.cmb_wh.get() or "VNDL").strip().upper()
        pending = [t for t in trackings if t not in curr["scanned_trackings"]]
        if not pending:
            self._alert("Toàn bộ mã vừa nhập đã có sẵn trong Lô!", "WARN")
            return

        self._alert(f"⏳ Đang nạp {len(pending)} đơn vào Lô {target_b_num}...", "INFO")

        def _worker():
            from concurrent.futures import ThreadPoolExecutor
            has_sess = self._has_valid_session()
            base_cli = WMSApiClient(self.session_cookies, self.session_csrf, self.api_patterns, selected_wh, is_fake=self.is_fake_mode, allow_wh_switch=False) if has_sess else None
            can_query_wh, _ = self.coordinator.can_scan_warehouse(selected_wh)

            def _fetch_one(trk):
                resolved = self._resolve_tracking_alias(trk) or trk
                if resolved in self.expected_data:
                    return resolved, getattr(self, "tracking_to_asn", {}).get(resolved, ""), getattr(self, "tracking_to_task_id", {}).get(resolved, ""), self.expected_data[resolved]
                if base_cli and can_query_wh:
                    w_cli = base_cli.clone_for_worker(wh_code=selected_wh, allow_wh_switch=False)
                    asn, tid, items = w_cli.fetch_order_skus(resolved)
                    return resolved, asn, tid, items
                return resolved, "", "", []

            fetched = []
            with ThreadPoolExecutor(max_workers=min(5, len(pending))) as ex:
                for res in ex.map(_fetch_one, pending):
                    fetched.append(res)

            def _apply_on_main():
                added = 0
                is_dmg_b = (curr.get("quality_mode", getattr(self, "_qc_page_mode", "GOOD")) == "DAMAGE")
                b_q = 1 if is_dmg_b else 0
                b_dt = int(curr.get("damage_type", self._get_selected_damage_type()) or DEFAULT_DAMAGE_TYPE) if is_dmg_b else 0
                b_dd = int(curr.get("damage_degree", self._get_selected_damage_degree()) or DEFAULT_DAMAGE_DEGREE) if is_dmg_b else 0
                b_rm = str(curr.get("remark", self._get_selected_damage_remark()) or "") if is_dmg_b else ""
                for resolved, asn, tid, items in fetched:
                    if resolved in curr["scanned_trackings"]:
                        continue
                    if asn:
                        self.tracking_to_asn[resolved] = asn
                    if tid:
                        self.tracking_to_task_id[resolved] = tid
                    curr["scanned_trackings"].add(resolved)
                    if items:
                        is_combo = (len(items) > 1) or (sum(int(it.get("return_qty", 1)) for it in items) > 1)
                        for it in items:
                            eq = int(it.get("return_qty", 1) or 1)
                            rq = eq if auto_fill else 0
                            curr["_row_counter"] += 1
                            curr["order_rows"].append({
                                "tracking": resolved,
                                "sku": it["sku"],
                                "item_name": it.get("item_name", ""),
                                "image": it.get("image", ""),
                                "return_qty": eq,
                                "receive_qty": rq,
                                "check": "Đủ ✓" if auto_fill else f"Chờ kiểm (0/{eq})",
                                "wms_status": "",
                                "wms_state": "PENDING",
                                "iid": f"r{curr['_row_counter']}",
                                "is_combo": is_combo,
                                "barcodes": list(it.get("barcodes", [])),
                                "sku_quality": b_q,
                                "damage_type": b_dt,
                                "damage_degree": b_dd,
                                "remark": b_rm,
                            })
                    else:
                        curr["_row_counter"] += 1
                        curr["order_rows"].append({
                            "tracking": resolved,
                            "sku": "— Chưa có data trên WMS —",
                            "item_name": "",
                            "image": "",
                            "return_qty": 1,
                            "receive_qty": 1 if auto_fill else 0,
                            "check": "Đủ ✓" if auto_fill else "Không có data ⚠️",
                            "wms_status": "",
                            "wms_state": "PENDING",
                            "iid": f"r{curr['_row_counter']}",
                            "is_combo": False,
                            "barcodes": [],
                            "sku_quality": b_q,
                            "damage_type": b_dt,
                            "damage_degree": b_dd,
                            "remark": b_rm,
                        })
                    added += 1
                self._row_counter = curr["_row_counter"]
                self._refresh_batch_by_num(target_b_num)
                self._auto_save_state()
                self._alert(f"✅ Đã nạp thành công {added} đơn vào Lô {target_b_num}! Bấm ▶ RUN WMS để chạy 3 Pha.", "SUCCESS")
                SoundService.beep_success()

            self._enqueue_ui_event({"type": "callable", "fn": _apply_on_main})

        threading.Thread(target=_worker, daemon=True).start()

    def _update_history_button_badge(self):
        """Cập nhật số lượng đơn đã quét trực tiếp lên nút ĐƠN ĐÃ QUÉT."""
        try:
            if hasattr(self, "btn_history") and hasattr(self, "history_mgr") and self.history_mgr:
                all_cnt = len(self.history_mgr.get_all_orders())
                self.btn_history.configure(text=f"📋  ĐƠN ĐÃ QUÉT ({all_cnt})" if all_cnt > 0 else "📋  ĐƠN ĐÃ QUÉT")
        except Exception:
            pass

    def _refresh_history_dialog_if_open(self):
        """Nếu cửa sổ Danh Sách Đơn Đã Quét đang mở thì tự động làm mới dữ liệu ngay."""
        try:
            dlg = getattr(self, "_history_dialog", None)
            if dlg is not None and dlg.winfo_exists():
                dlg.refresh_data()
        except Exception:
            pass

    def _sync_order_to_history(self, tracking: str, batch_state: dict = None):
        """Đồng bộ trạng thái mới nhất của 1 đơn hàng vào ScannedHistoryManager."""
        if not tracking:
            return
        try:
            if not hasattr(self, "history_mgr") or not self.history_mgr:
                self.history_mgr = ScannedHistoryManager(getattr(self, "data_dir", None))

            if batch_state is None and getattr(self, "_batch_states", None):
                batch_state = self._batch_states[self._active_batch]

            rows = (batch_state.get("order_rows") if batch_state else None)
            if rows is None:
                rows = self.order_rows
            ord_rows = [r for r in rows if r.get("tracking") == tracking]

            b_num = batch_state.get("batch_num", self._active_batch + 1) if batch_state else (getattr(self, "_active_batch", 0) + 1)
            wh_code = (batch_state.get("wh_code") if batch_state else None) or (self.cmb_wh.get().strip().upper() if hasattr(self, "cmb_wh") else "VNDL")
            box_id = (batch_state.get("box_id") if batch_state else None) or (self.ent_box.get().strip() if hasattr(self, "ent_box") else "")

            skus = []
            for r in ord_rows:
                sku_val = str(r.get("sku", ""))
                if sku_val and "Chưa có data" not in sku_val and "Đơn phục hồi" not in sku_val:
                    skus.append({
                        "sku": sku_val,
                        "item_name": r.get("item_name", ""),
                        "return_qty": int(r.get("return_qty", 1) or 1),
                        "receive_qty": int(r.get("receive_qty", 0) or 0),
                        "barcodes": r.get("barcodes", []),
                        "image": r.get("image", ""),
                    })
            if not skus and tracking in getattr(self, "expected_data", {}):
                skus = self.expected_data[tracking]

            wms_st = ""
            chk_st = "Chờ kiểm"
            is_done = False
            if ord_rows:
                wms_list = [r.get("wms_status", "") for r in ord_rows if r.get("wms_status")]
                if wms_list:
                    wms_st = wms_list[0]
                if any("OK" in str(r.get("wms_status", "")) for r in ord_rows):
                    is_done = True
                    wms_st = "WMS Hoàn tất (OK)"
                    chk_st = "Đủ ✓"
                else:
                    real_rows = [r for r in ord_rows if "Chưa có data" not in str(r.get("sku", ""))]
                    if real_rows:
                        tot_e = sum(int(r.get("return_qty", 0) or 0) for r in real_rows)
                        tot_r = sum(int(r.get("receive_qty", 0) or 0) for r in real_rows)
                        if tot_e > 0 and tot_r >= tot_e and all("Lỗi" not in str(r.get("check", "")) for r in real_rows):
                            chk_st = "Đủ ✓"
                        elif tot_r > 0:
                            chk_st = f"Đang kiểm ({tot_r}/{tot_e})"
                        else:
                            chk_st = f"Chờ kiểm (0/{tot_e})"
                    else:
                        chk_st = ord_rows[0].get("check", "Không có data ⚠️")

            self.history_mgr.record_order(
                tracking=tracking,
                batch_num=b_num,
                wh_code=wh_code,
                box_id=box_id,
                skus=skus,
                is_done=is_done,
                wms_status=wms_st or ("WMS Hoàn tất (OK)" if is_done else "⏳ Chờ chạy WMS"),
                check_status=chk_st
            )
            self._update_history_button_badge()
            self._refresh_history_dialog_if_open()
        except Exception as e:
            print(f"[Sync Order History Error]: {e}")

    def _sync_all_batches_to_history(self):
        """Đồng bộ toàn bộ các đơn đang có trên tất cả các Lô vào ScannedHistoryManager."""
        try:
            if not hasattr(self, "_batch_states") or not self._batch_states:
                return
            self._save_active_batch_state()
            for b_state in self._batch_states:
                seen_trks = set()
                for r in b_state.get("order_rows", []):
                    t = r.get("tracking")
                    if t and t not in seen_trks:
                        seen_trks.add(t)
                        self._sync_order_to_history(t, batch_state=b_state)
        except Exception as e:
            print(f"[Sync All Batches History Error]: {e}")

    def _show_scanned_history_modal(self):
        """Hiển thị dialog Lịch sử quét đơn (Đơn đã chạy & Đơn chưa chạy)."""
        if not hasattr(self, "history_mgr") or not self.history_mgr:
            self.history_mgr = ScannedHistoryManager(getattr(self, "data_dir", None))
        # Đồng bộ toàn bộ đơn hiện có trên tất cả các Lô vào lịch sử trước khi mở
        self._sync_all_batches_to_history()
        dlg = getattr(self, "_history_dialog", None)
        if dlg is not None and dlg.winfo_exists():
            dlg.refresh_data()
            dlg.lift()
            dlg.focus_force()
            return
        self._history_dialog = ScannedOrdersHistoryDialog(
            self.root,
            self.history_mgr,
            on_restore_pending=self._restore_pending_orders_into_batch,
            on_delete_order=self._on_history_dialog_delete_order
        )

    def _on_history_dialog_delete_order(self, tracking: str):
        """Đồng bộ xóa đơn trên bảng QC chính khi người dùng bấm '✕ Xóa' trong cửa sổ Đơn Đã Quét."""
        if not tracking:
            return
        self.order_rows[:] = [r for r in self.order_rows if r.get("tracking") != tracking]
        self.scanned_trackings.discard(tracking)
        self.error_trackings.discard(tracking)
        if self.current_tracking == tracking:
            self.current_tracking = ""
        if hasattr(self, "_batch_states") and self._batch_states:
            for b_state in self._batch_states:
                if "order_rows" in b_state:
                    b_state["order_rows"][:] = [r for r in b_state["order_rows"] if r.get("tracking") != tracking]
                if "scanned_trackings" in b_state:
                    b_state["scanned_trackings"].discard(tracking)
                if "error_trackings" in b_state:
                    b_state["error_trackings"].discard(tracking)
                if b_state.get("current_tracking") == tracking:
                    b_state["current_tracking"] = ""
        self._update_history_button_badge()
        self._refresh_table()

    def _restore_pending_orders_into_batch(self, pending_list: list):
        """Khôi phục các đơn chưa chạy vào Lô hiện tại khi bật lại app."""
        if not pending_list:
            self._alert("Không có đơn chờ nào để khôi phục!", "WARN")
            return

        restored_count = 0
        current_scanned = self.scanned_trackings

        for ord_info in pending_list:
            trk = ord_info.get("tracking")
            if not trk or trk in current_scanned:
                continue

            skus = ord_info.get("skus", [])
            if not skus and trk in getattr(self, "expected_data", {}):
                skus = self.expected_data[trk]

            total_skus = len(skus)
            total_qty = sum(int(it.get("return_qty", 1)) for it in skus) if skus else 0
            is_combo = (total_skus > 1) or (total_qty > 1)

            chk_status = ord_info.get("check_status", "Chờ kiểm")
            is_full = ("Đủ" in chk_status) or bool(getattr(self, "sw_auto_qty", None) and self.sw_auto_qty.get())

            if skus:
                for item in skus:
                    sku_badge = item.get("sku", "")
                    item_name = item.get("item_name", "")
                    ret_q = int(item.get("return_qty", 1))
                    barcodes = list(item.get("barcodes", []))
                    recv_q = ret_q if is_full else 0
                    c_st = "Đủ ✓" if is_full else f"Chờ kiểm (0/{ret_q})"
                    self._add_row(
                        trk, sku_badge, ret_q, recv_q, c_st, "",
                        is_combo=is_combo, item_name=item_name, barcodes=barcodes,
                        image=item.get("image", "")
                    )
            else:
                self._add_row(trk, "— Đơn phục hồi (Chờ sync WMS) —", 0, 0, "Chờ kiểm", "")

            self.scanned_trackings.add(trk)
            restored_count += 1

        self._refresh_table()
        if hasattr(self, "_auto_save_state"):
            self._auto_save_state()
        if restored_count > 0:
            self._alert(f"🚀 Đã khôi phục thành công {restored_count} đơn chưa chạy vào Lô {self._active_batch + 1}!", "SUCCESS")
            SoundService.beep_success()
        else:
            self._alert("Tất cả đơn chờ đã có trong bảng hiện tại!", "INFO")

