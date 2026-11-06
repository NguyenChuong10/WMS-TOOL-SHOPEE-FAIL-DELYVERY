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

from constants import PANDAS_OK, pd
from sound_service import SoundService
from wms_api_client import WMSApiClient
from warehouse_coordinator import WarehouseCoordinator
from scanned_history_manager import ScannedHistoryManager
from scanned_history_dialog import ScannedOrdersHistoryDialog


class QCTabMixin:
    # ─────────────────────────────────────────────────────────────
    # TAB 2: QC → JUDGE → RECEIVE (CustomTkinter UI)
    # ─────────────────────────────────────────────────────────────
    def _build_qc_tab(self, parent):
        if not hasattr(self, 'history_mgr') or self.history_mgr is None:
            self.history_mgr = ScannedHistoryManager(getattr(self, 'base_dir', None))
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

        # ── Frame tổng (top): Bên trái Config + Giữa Ảnh Preview TO RÕ + Bên phải SKU Block ─
        frm_top = ctk.CTkFrame(parent, fg_color="transparent")
        frm_top.grid(row=0, column=0, sticky="ew", pady=(0, 6))
        frm_top.columnconfigure(0, weight=1)
        frm_top.columnconfigure(1, weight=0)
        frm_top.columnconfigure(2, weight=0)

        # ── Frame config bên trái (Gọn gàng, dồn nút sang trái để nhường không gian cho Ảnh Sản Phẩm) ──
        card_cfg = ctk.CTkFrame(frm_top, corner_radius=10, fg_color="#ffffff", border_width=1, border_color="#e2e8f0")
        card_cfg.grid(row=0, column=0, sticky="nsew", padx=(0, 8))
        card_cfg.columnconfigure(3, weight=1)

        # Row 0: Box ID & Nút Khóa rổ & Bắn mã QC
        ctk.CTkLabel(card_cfg, text="Mã Box ID:", font=("Segoe UI", 11, "bold"), text_color="#1e293b").grid(
            row=0, column=0, sticky="w", padx=(12, 4), pady=(10, 5))

        frm_box_wrapper = ctk.CTkFrame(card_cfg, fg_color="transparent")
        frm_box_wrapper.grid(row=0, column=1, sticky="w", padx=(0, 10), pady=(10, 5))

        self.ent_box = ctk.CTkEntry(frm_box_wrapper, font=("Arial", 11, "bold"), width=105, height=35, corner_radius=6)
        self.ent_box.pack(side="left", padx=(0, 4))

        self.btn_lock_box = ctk.CTkButton(
            frm_box_wrapper, text="🔓 Khóa", width=66, height=35, corner_radius=6,
            fg_color="#f1f5f9", hover_color="#e2e8f0", text_color="#334155",
            font=("Segoe UI", 10, "bold"), command=self._toggle_lock_box
        )
        self.btn_lock_box.pack(side="left")

        ctk.CTkLabel(card_cfg, text="⌕  BẮN MÃ QC TẠI ĐÂY:", font=("Segoe UI", 11, "bold"), text_color="#1e293b").grid(
            row=0, column=2, sticky="w", padx=(0, 6), pady=(10, 5))
        self.ent_scan = ctk.CTkEntry(card_cfg, font=("Arial", 14, "bold"), height=35, corner_radius=6,
                                     border_width=1, border_color="#3b82f6")
        self.ent_scan.grid(row=0, column=3, sticky="ew", padx=(0, 12), pady=(10, 5))
        self.ent_scan.bind("<Return>", self._on_scan)

        # Row 1: Buttons Tải File / Xóa data & Switch Auto QC (Căn trái gọn gàng)
        frm_btns2 = ctk.CTkFrame(card_cfg, fg_color="transparent")
        frm_btns2.grid(row=1, column=0, columnspan=4, sticky="ew", padx=12, pady=3)

        self.btn_web_sync = ctk.CTkButton(frm_btns2, text="🌐  MỞ WEB QC & BẮT ĐƠN (SYNC)",
                                          command=self._start_capture, width=215, height=34,
                                          fg_color="#8b5cf6", hover_color="#7c3aed",
                                          font=("Segoe UI", 10, "bold"), corner_radius=6)
        self.btn_web_sync.pack(side="left", padx=(0, 5))

        self.btn_load = ctk.CTkButton(frm_btns2, text="↑  TẢI FILE IN-TRANSIT",
                                      command=self._upload_file, width=165, height=34,
                                      fg_color="#0284c7", hover_color="#0369a1",
                                      font=("Segoe UI", 10, "bold"), corner_radius=6)
        self.btn_load.pack(side="left", padx=3)

        self.btn_clear_data = ctk.CTkButton(frm_btns2, text="✕  XÓA DATA",
                                            command=self._clear_data, width=98, height=34,
                                            fg_color="#ef4444", hover_color="#dc2626",
                                            font=("Segoe UI", 10, "bold"), corner_radius=6)
        self.btn_clear_data.pack(side="left", padx=3)

        self.btn_history = ctk.CTkButton(
            frm_btns2, text="📋  ĐƠN ĐÃ QUÉT",
            command=self._show_scanned_history_modal, width=148, height=34,
            fg_color="#0f766e", hover_color="#115e59", text_color="#ffffff",
            font=("Segoe UI", 10, "bold"), corner_radius=6)
        self.btn_history.pack(side="left", padx=3)

        self.sw_auto_qty = ctk.CTkSwitch(
            frm_btns2,
            text="⚡ Tự động nhận đủ SL (Bỏ qua quét SKU)",
            font=("Segoe UI", 10, "bold"),
            text_color="#334155",
            progress_color="#10b981",
            command=self._on_toggle_auto_qty
        )
        # Mặc định TẮT để khi quét mã vận đơn của hộp sẽ hiện danh sách SKU + Số lượng (Receive=0) chờ quét kiểm từng SKU
        self.sw_auto_qty.deselect()
        self.sw_auto_qty.pack(side="left", padx=(8, 0))

        # Row 2: Header Nhật Ký WMS + Nhãn trạng thái chế độ quét
        frm_log_hdr = ctk.CTkFrame(card_cfg, fg_color="transparent")
        frm_log_hdr.grid(row=2, column=0, columnspan=4, sticky="ew", padx=12, pady=(4, 0))

        ctk.CTkLabel(frm_log_hdr, text="NHẬT KÝ WMS", font=("Segoe UI", 9, "bold"),
                     text_color="#64748b").pack(side="left")

        self.lbl_load = ctk.CTkLabel(frm_log_hdr, text="Chế độ: Quét Vận Đơn → Quét kiểm từng SKU",
                                     font=("Segoe UI", 10, "bold"), text_color="#059669")
        self.lbl_load.pack(side="right")

        self.txt_wms_log = ctk.CTkTextbox(card_cfg, height=78, corner_radius=6,
                                          font=("Consolas", 10), fg_color="#0f172a", text_color="#34d399")
        self.txt_wms_log.grid(row=3, column=0, columnspan=4, sticky="ew", padx=12, pady=(2, 10))

        # ── Frame Xem Trước Ảnh SKU (Giữa - Mở rộng TO & RÕ RÀNG 300px) ────────
        card_img = ctk.CTkFrame(frm_top, corner_radius=10, fg_color="#ffffff", border_width=1, border_color="#cbd5e1", width=300)
        card_img.grid(row=0, column=1, sticky="nsew", padx=(0, 8))
        card_img.pack_propagate(False)

        frm_img_hdr = ctk.CTkFrame(card_img, fg_color="transparent")
        frm_img_hdr.pack(fill="x", padx=10, pady=(6, 2))
        ctk.CTkLabel(frm_img_hdr, text="🖼 ẢNH SẢN PHẨM", font=("Segoe UI", 11, "bold"), text_color="#1e293b").pack(side="left")
        ctk.CTkLabel(frm_img_hdr, text="(Click để phóng to)", font=("Segoe UI", 9), text_color="#64748b").pack(side="right")

        self.lbl_sku_img = ctk.CTkLabel(
            card_img,
            text="Chưa có ảnh sản phẩm\n(Quét đơn để hiển thị ảnh lớn)",
            font=("Segoe UI", 10),
            text_color="#94a3b8",
            fg_color="#f8fafc",
            corner_radius=8
        )
        self.lbl_sku_img.pack(fill="both", expand=True, padx=8, pady=(0, 8))
        self.lbl_sku_img.bind("<Button-1>", lambda e: self._open_large_sku_image())

        # ── Frame SKU Block bên phải ──────────────────────────────
        card_block = ctk.CTkFrame(frm_top, corner_radius=10, fg_color="#ffffff", border_width=1, border_color="#e2e8f0", width=210)
        card_block.grid(row=0, column=2, sticky="nsew")

        ctk.CTkLabel(card_block, text="⊘ SKU BLOCK (CHẶN)", font=("Segoe UI", 11, "bold"), text_color="#1e293b").pack(anchor="w", padx=12, pady=(10, 2))
        ctk.CTkLabel(card_block, text="Mỗi dòng 1 SKU", font=("Segoe UI", 9), text_color="#64748b").pack(anchor="w", padx=12, pady=(0, 4))

        self.txt_block = ctk.CTkTextbox(card_block, width=230, height=120, corner_radius=6,
                                        font=("Consolas", 10), border_width=1, border_color="#cbd5e1",
                                        fg_color="#ffffff", text_color="#0f172a")
        self.txt_block.pack(padx=12, pady=(0, 6), fill="both", expand=True)

        btn_save_block = ctk.CTkButton(card_block, text="💾  Lưu (Ctrl+S)",
                                       command=self._save_sku_block, height=32,
                                       fg_color="#f1f5f9", text_color="#1e293b", hover_color="#e2e8f0",
                                       font=("Segoe UI", 10, "bold"), corner_radius=6)
        btn_save_block.pack(fill="x", padx=12, pady=(0, 10))
        self.txt_block.bind("<Control-s>", lambda e: self._save_sku_block())
        self.txt_block.bind("<Control-S>", lambda e: self._save_sku_block())
        self._load_sku_block()

        # ── Alert bar ────────────────────────────────────────────
        self.lbl_alert = ctk.CTkLabel(parent,
                                      text="  [SẴN SÀNG] B1: Quét Mã Vận Đơn của hộp  →  B2: Quét Mã SKU từng món để kiểm đủ số lượng!",
                                      font=("Segoe UI", 11, "bold"),
                                      fg_color="#ecfdf5", text_color="#065f46",
                                      corner_radius=8, anchor="w", height=38, padx=14)
        self.lbl_alert.grid(row=1, column=0, sticky="ew", pady=(0, 6))

        # ── Order Table + Batch Notebook Card ─────────────────────
        card_tbl = ctk.CTkFrame(parent, corner_radius=10, fg_color="#ffffff", border_width=1, border_color="#e2e8f0")
        card_tbl.grid(row=2, column=0, sticky="nsew", pady=(0, 6))
        card_tbl.columnconfigure(0, weight=1)
        card_tbl.rowconfigure(1, weight=1)

        frm_tbl_top = ctk.CTkFrame(card_tbl, fg_color="transparent")
        frm_tbl_top.grid(row=0, column=0, sticky="ew", padx=12, pady=(8, 4))
        frm_tbl_top.columnconfigure(0, weight=1)

        self.lbl_batch = ctk.CTkLabel(
            frm_tbl_top,
            text="[Lô 1] 0 orders  |  Tổng tất cả lô: 0 orders",
            font=("Segoe UI", 11, "bold"), text_color="#2563eb")
        self.lbl_batch.grid(row=0, column=0, sticky="w")

        self.btn_clear_all = ctk.CTkButton(
            frm_tbl_top, text="✕ Xóa Lô Này", width=160, height=30,
            command=self._delete_current_batch, fg_color="#ef4444", hover_color="#dc2626",
            font=("Segoe UI", 10, "bold"), corner_radius=6)
        self.btn_clear_all.grid(row=0, column=1, sticky="e")

        # Multi-batch notebook container
        frm_nb_wrap = tk.Frame(card_tbl, bg="#ffffff")
        frm_nb_wrap.grid(row=1, column=0, sticky="nsew", padx=10, pady=(0, 8))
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

        # ── Bottom Status Bar & Action Buttons (Nhận đủ / Dừng / Run WMS / Xuất Báo Cáo) ──
        frm_bot = ctk.CTkFrame(parent, fg_color="transparent")
        frm_bot.grid(row=3, column=0, sticky="ew", pady=(2, 0))

        self.lbl_stat_ord = ctk.CTkLabel(frm_bot, text="Đơn đã scan: 0",
                                        font=("Segoe UI", 11, "bold"), text_color="#2563eb")
        self.lbl_stat_ord.pack(side="left", padx=8)

        self.lbl_stat_sku = ctk.CTkLabel(frm_bot, text="SKU nhận: 0",
                                        font=("Segoe UI", 11, "bold"), text_color="#059669")
        self.lbl_stat_sku.pack(side="left", padx=8)

        self.lbl_stat_data = ctk.CTkLabel(frm_bot, text="Data WMS: Chưa tải",
                                         font=("Segoe UI", 11), text_color="#64748b")
        self.lbl_stat_data.pack(side="left", padx=14)

        btn_exp = ctk.CTkButton(frm_bot, text="↓  XUẤT BÁO CÁO (EXCEL)",
                                command=self._export_excel, width=190, height=36,
                                fg_color="#0284c7", hover_color="#0369a1",
                                font=("Segoe UI", 11, "bold"), corner_radius=6)
        btn_exp.pack(side="right", padx=(4, 0))

        self.btn_wms = ctk.CTkButton(
            frm_bot, text="▶  RUN WMS (QC→RECEIVE)",
            command=self._start_wms_thread, width=220, height=36,
            fg_color="#2563eb", hover_color="#1d4ed8",
            font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.btn_wms.pack(side="right", padx=4)

        self.btn_stop = ctk.CTkButton(
            frm_bot, text="■  DỪNG",
            command=self._stop_wms, width=100, height=36,
            fg_color="#94a3b8", hover_color="#64748b",
            font=("Segoe UI", 11, "bold"), corner_radius=6,
            state="disabled")
        self.btn_stop.pack(side="right", padx=4)

        self.btn_fill_curr = ctk.CTkButton(
            frm_bot, text="✓  NHẬN ĐỦ ĐƠN NÀY",
            command=self._set_current_order_full, width=170, height=36,
            fg_color="#10b981", hover_color="#059669",
            font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.btn_fill_curr.pack(side="right", padx=4)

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
                    self._pil_img_cache[img_url] = full_pil.copy()
                    pil_img = full_pil.copy()
                    pil_img.thumbnail((256, 215), Image.Resampling.LANCZOS)
                    ctk_img = ctk.CTkImage(light_image=pil_img, dark_image=pil_img, size=pil_img.size)
                    self._img_cache[img_url] = ctk_img
                    self.root.after(0, lambda: self.lbl_sku_img.configure(image=ctk_img, text=""))
            except Exception:
                pass

        threading.Thread(target=_worker, daemon=True).start()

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
        path = os.path.join(self.base_dir, "sku_block.json")
        try:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(skus, f, ensure_ascii=False, indent=2)
            self._alert(f"Đã lưu {len(skus)} SKU block.", "SUCCESS")
        except Exception as e:
            self._alert(f"Lỗi lưu SKU block: {e}", "ERROR")

    def _load_sku_block(self):
        path = os.path.join(self.base_dir, "sku_block.json")
        if not os.path.exists(path):
            return
        try:
            with open(path, "r", encoding="utf-8") as f:
                skus = json.load(f)
            self.txt_block.delete("1.0", tk.END)
            self.txt_block.insert("1.0", "\n".join(skus))
        except Exception:
            pass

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
        if col == "#8":
            return
        iid = self.tree.identify_row(event.y)
        if iid:
            self._edit_row_qty(iid)

    @staticmethod
    def _clean_code_str(val) -> str:
        """Làm sạch chuỗi mã vạch/SKU (loại bỏ đuôi .0 do pandas đọc kiểu float)."""
        if val is None:
            return ""
        s = str(val).strip()
        if s.lower() in ("nan", "none", "null", "-", ""):
            return ""
        return re.sub(r"\.0$", "", s)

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
        self._alert("Đã xóa toàn bộ data WMS. Sẵn sàng tải lại.", "SUCCESS")

    def _load_demo_data(self):
        demo_path = os.path.join(self.base_dir, "demo_intransit_sample.xlsx")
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
                "RIVN", "RI", "GYY", "GYR", "GY", "S-G", "SIN", "SPL", "SPCR", "TRACK"
            ))
            and "_" not in val_up
        )

        if is_tracking_prefix:
            self._scan_tracking(val)
        elif self.current_tracking:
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

            # Tải ảnh sản phẩm của SKU đầu tiên
            if items and items[0].get("image"):
                self._load_sku_image_async(items[0]["image"])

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
        if last_iid:
            try:
                self.tree.see(last_iid)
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
        if last_iid:
            try:
                self.tree.see(last_iid)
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

    def _add_row(self, tracking, sku, return_qty, receive_qty, check, wms_status="", is_combo=False, item_name="", barcodes=None, image="") -> str:
        self._row_counter += 1
        iid = f"r{self._row_counter}"
        self.order_rows.append({
            "tracking":    tracking,
            "sku":         sku,
            "item_name":   item_name,
            "image":       image or "",
            "return_qty":  return_qty,
            "receive_qty": receive_qty,
            "check":       check,
            "wms_status":  wms_status,
            "iid":         iid,
            "is_combo":    is_combo,
            "barcodes":    list(barcodes) if barcodes else [],
        })
        return iid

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
        for idx, row in enumerate(rows):
            status   = row.get("wms_status", "")
            check    = row.get("check", "")
            rq       = row.get("receive_qty", 0)
            eq       = row.get("return_qty", 1)
            is_combo = row.get("is_combo", False)
            total_recv += rq if isinstance(rq, int) else 0

            sl = check.lower()
            st_lower = status.lower()

            if "không có data" in sl or "ko có data" in sl or "nodata" in sl or "chưa có" in sl or "lỗi data" in sl:
                tag = "nodata"
                action_text = "✕ Xóa"
            elif "lỗi" in sl or "lỗi" in st_lower or "dư" in sl or "thiếu" in sl or "sai" in sl or "error" in sl:
                tag = "error"
                action_text = "✕ Xóa"
            elif "wms" in st_lower and "ok" in st_lower:
                tag = "wms_ok"
                action_text = "---"
            elif "đủ" in sl or (isinstance(eq, int) and eq > 0 and rq == eq):
                tag = "complete"
                action_text = "---" if "OK" in status else "✕ Xóa"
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

            tree.insert(
                "", tk.END, iid=row["iid"],
                values=(idx + 1, badge_tracking, sku_display,
                        eq, rq, check, status, action_text),
                tags=(tag,))

        if batch_idx == self._active_batch:
            if hasattr(self, "lbl_stat_ord"):
                self.lbl_stat_ord.configure(text=f"Đơn đã scan: {len(state.get('scanned_trackings', set()))}")
            if hasattr(self, "lbl_stat_sku"):
                self.lbl_stat_sku.configure(text=f"SKU nhận: {total_recv}")

        self._update_tab_title_for_batch(batch_idx)
        self._update_batch_label()

    def _refresh_table(self):
        self._refresh_batch_table(self._active_batch)

    def _add_batch_tab(self, batch_num: int):
        tab_frame = ttk.Frame(self.batch_notebook)

        _COL_DEFS = [
            ("stt",         "STT",                          52, "center"),
            ("tracking",    "LM Tracking Number",          240, "w"),
            ("sku",         "SKU ID",                      270, "w"),
            ("return_qty",  "Return Qty (WMS)",            120, "center"),
            ("receive_qty", "Receive Qty (Scan)",          120, "center"),
            ("check",       "Kiểm tra",                    130, "center"),
            ("wms_status",  "Trạng thái WMS",              170, "center"),
            ("action",      "Thao tác",                     85, "center"),
        ]
        cols = tuple(c[0] for c in _COL_DEFS)
        tree = ttk.Treeview(tab_frame, columns=cols, show="headings", selectmode="browse")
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

        # 1. Quét ĐỦ -> MÀU XANH LÁ ĐẬM RÕ NÉT
        tree.tag_configure("complete", background="#4ade80", foreground="#052e16", font=(font_family, 10, "bold"))

        # 2. Đang kiểm dở (0 < Receive < Return) -> MÀU XANH DƯƠNG ĐẬM
        tree.tag_configure("partial",  background="#60a5fa", foreground="#0f172a", font=(font_family, 10, "bold"))

        # 3. Đơn vừa quét / Chờ kiểm SKU -> MÀU XANH LAM SÁNG ĐẬM CHỮ ĐẬM RÕ RÀNG
        tree.tag_configure("pending",  background="#93c5fd", foreground="#0f172a", font=(font_family, 10, "bold"))
        tree.tag_configure("combo",    background="#93c5fd", foreground="#0f172a", font=(font_family, 10, "bold"))

        # 4. Lỗi -> MÀU ĐỎ ĐẬM NỔI BẬT
        tree.tag_configure("error",    background="#f87171", foreground="#450a0a", font=(font_family, 10, "bold"))

        # 5. Không có data -> MÀU VÀNG CAM ĐẬM RÕ NÉT
        tree.tag_configure("nodata",   background="#facc15", foreground="#422006", font=(font_family, 10, "bold"))

        # 6. WMS Hoàn tất -> MÀU XANH LỤC ĐẬM CHỮ TRẮNG NỔI BẬT
        tree.tag_configure("wms_ok",   background="#16a34a", foreground="#ffffff", font=(font_family, 10, "bold"))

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
            "order_rows":        self.order_rows        if not self._batch_states else [],
            "scanned_trackings": self.scanned_trackings if not self._batch_states else set(),
            "error_trackings":   self.error_trackings   if not self._batch_states else set(),
            "_row_counter":      self._row_counter      if not self._batch_states else 0,
            "current_tracking":  self.current_tracking  if not self._batch_states else "",
            "is_box_locked":     False,
            "tree":              tree,
            "frame":             tab_frame,
        }
        self._batch_states.append(state)
        tab_idx = len(self._batch_states) - 1

        if hasattr(self, "_plus_tab_frame"):
            plus_tab_idx = self.batch_notebook.index(self._plus_tab_frame)
            self.batch_notebook.insert(plus_tab_idx, tab_frame, text=f" Lô {batch_num} ")
        else:
            self.batch_notebook.add(tab_frame, text=f" Lô {batch_num} ")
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
            box_val = self.ent_box.get().strip()
            if not box_val:
                self._alert("⚠️ Vui lòng nhập Mã Box ID trước khi khóa rổ!", "WARN")
                return
            curr_state["is_box_locked"] = True
            curr_state["box_id"] = box_val
            self.ent_box.configure(state="disabled")
            self.btn_lock_box.configure(text="🔒 Đã khóa", fg_color="#059669", hover_color="#047857", text_color="#ffffff")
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
        if hasattr(self, "cmb_wh"):
            s["wh_code"] = self.cmb_wh.get().strip()

    def _restore_batch_state(self, idx: int):
        if idx < 0 or idx >= len(self._batch_states):
            return
        s = self._batch_states[idx]
        self._active_batch     = idx
        self.tree              = s["tree"]
        self.order_rows        = s["order_rows"]
        self.scanned_trackings = s["scanned_trackings"]
        self.error_trackings   = s["error_trackings"]
        self._row_counter      = s["_row_counter"]
        self.current_tracking  = s["current_tracking"]

        # 1. Phục hồi Box ID và Kho cho Lô này
        is_locked = s.get("is_box_locked", False)
        if hasattr(self, "ent_box"):
            self.ent_box.configure(state="normal")
            self.ent_box.delete(0, tk.END)
            if s.get("box_id"):
                self.ent_box.insert(0, s["box_id"])
            if is_locked:
                self.ent_box.configure(state="disabled")

        if hasattr(self, "btn_lock_box"):
            if is_locked:
                self.btn_lock_box.configure(text="🔒 Đã khóa", fg_color="#059669", hover_color="#047857", text_color="#ffffff")
            else:
                self.btn_lock_box.configure(text="🔓 Khóa", fg_color="#f1f5f9", hover_color="#e2e8f0", text_color="#334155")

        if hasattr(self, "cmb_wh") and s.get("wh_code"):
            self.cmb_wh.set(s["wh_code"])

        # 2. Cập nhật nút bấm RUN / DỪNG / QUÉT độc lập cho từng Lô
        is_running = s.get("is_running", False)
        b_num = s.get("batch_num", idx + 1)
        if hasattr(self, "btn_wms") and hasattr(self, "btn_stop"):
            if is_running:
                self.btn_wms.configure(state="disabled", text=f"⏳  Lô {b_num} đang chạy WMS...")
                self.btn_stop.configure(state="normal")
                if hasattr(self, "ent_qc_scan"):
                    self.ent_qc_scan.configure(state="disabled")
            else:
                self.btn_wms.configure(state="normal", text="▶  RUN WMS (QC→RECEIVE)")
                self.btn_stop.configure(state="disabled")
                if hasattr(self, "ent_qc_scan"):
                    self.ent_qc_scan.configure(state="normal")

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

        if is_running:
            title = f" Lô {b_num} ({n}) [⏳ Đang chạy] "
        elif "Chờ kho" in s.get("status_text", ""):
            title = f" Lô {b_num} ({n}) [⏳ Chờ kho] "
        else:
            title = f" Lô {b_num} ({n}) " if n > 0 else f" Lô {b_num} "

        try:
            self.batch_notebook.tab(batch_idx, text=title)
        except Exception:
            pass

    def _update_tab_title(self):
        self._update_tab_title_for_batch(self._active_batch)

    def _update_batch_label(self):
        if not self._batch_states:
            return
        batch_num = self._batch_states[self._active_batch]["batch_num"]
        cur_count = len(self.scanned_trackings)
        total_count = cur_count
        for i, s in enumerate(self._batch_states):
            if i != self._active_batch:
                total_count += len(s["scanned_trackings"])
        self.lbl_batch.configure(
            text=f"[Lô {batch_num}] – {cur_count} đơn  |  Tổng tất cả lô: {total_count} đơn")
        if hasattr(self, "btn_clear_all"):
            if len(self._batch_states) > 1:
                self.btn_clear_all.configure(text=f"✕ Xóa & Đóng Lô {batch_num}")
            else:
                self.btn_clear_all.configure(text=f"✕ Xóa Trắng Lô {batch_num}")

    def _new_batch(self):
        if len(self._batch_states) >= 5:
            messagebox.showwarning("Giới hạn Lô", "Tối đa 5 lô! Hãy xuất báo cáo trước khi tạo lô mới.")
            return

        # 1. Lưu lại Lô đang chạy/đang chọn hiện tại an toàn tuyệt đối
        self._save_active_batch_state()
        self.current_batch_num += 1

        # 2. Tạo tab mới (không can thiệp biến self.order_rows trước khi chuyển tab)
        self._add_batch_tab(self.current_batch_num)
        self._update_batch_label()
        self._alert(f"Đã tạo Lô {self.current_batch_num} – Sẵn sàng scan!", "SUCCESS")

    def _clear_all_rows(self):
        self._delete_current_batch()

    def _delete_current_batch(self):
        if not self._batch_states:
            return

        batch_num = self._batch_states[self._active_batch]["batch_num"]
        n_orders = len(self.scanned_trackings)

        # Trường hợp 1: Chỉ còn 1 Lô duy nhất
        if len(self._batch_states) == 1:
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
            self._alert(f"Đã xóa sạch toàn bộ đơn trong Lô {batch_num}.", "SUCCESS")
            return

        # Trường hợp 2: Có từ 2 Lô trở lên (Xóa tab để lô biến mất hoàn toàn)
        msg = f"Bạn có chắc chắn muốn XÓA VÀ ĐÓNG Lô {batch_num} ({n_orders} đơn) không?\n\n👉 Lô {batch_num} sẽ biến mất hoàn toàn khỏi danh sách."
        if not messagebox.askyesno("Xác nhận xóa & đóng Lô", msg):
            return

        self._is_deleting_batch = True
        try:
            del_idx = self._active_batch
            if del_idx == 0:
                target_idx = 0
                target_frame = self._batch_states[1]["frame"]
            else:
                target_idx = del_idx - 1
                target_frame = self._batch_states[target_idx]["frame"]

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
        if region == "cell" and col == "#8":
            if iid:
                self._delete_row(iid)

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
        menu.add_command(label="✓  Nhận đủ món này (Receive = Return)",
                         command=lambda: self._set_item_full(iid))
        menu.add_command(label=f"✓  Nhận đủ cả đơn {tracking}",
                         command=lambda: self._set_order_full(tracking))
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

        rows = [{
            "STT": idx + 1,
            "LM Tracking Number": r["tracking"],
            "SKU ID": r["sku"],
            "Tên sản phẩm": r.get("item_name", ""),
            "Return Qty": r["return_qty"],
            "Receive Qty": r["receive_qty"],
            "Kiểm tra": r["check"],
            "Trạng thái WMS": r["wms_status"]
        } for idx, r in enumerate(self.order_rows)]

        try:
            if pd is not None:
                df = pd.DataFrame(rows)
                df.to_excel(path, index=False)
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
    # TAB 2: RUN WMS THREAD
    # =========================================================================
    def _stop_wms(self):
        if not self._batch_states:
            return
        curr = self._batch_states[self._active_batch]
        b_num = curr.get("batch_num", self._active_batch + 1)
        if curr.get("is_running", False):
            curr["is_stopped"] = True
            self.coordinator.release_batch(b_num)
            self._append_wms_log(f"🛑 [Lô {b_num}] Đã gửi lệnh dừng!")
            self.btn_stop.configure(state="disabled")
            self.btn_wms.configure(state="normal", text="▶  RUN WMS (QC→RECEIVE)")
        else:
            self._append_wms_log(f"ℹ️ [Lô {b_num}] Hiện không trong tiến trình chạy WMS.")

    def _on_tabqc_queue_ready(self, batch_num: int, wh_code: str, box_id: str):
        target_state = next((s for s in self._batch_states if s.get("batch_num") == batch_num), None)
        if target_state and not target_state.get("is_running", False):
            self._append_wms_log(f"🚀 [KHO ĐÃ SẴN SÀNG] Tự động kích hoạt Lô {batch_num} (Kho {wh_code}, Box {box_id})!")
            target_state["is_running"] = True
            target_state["is_stopped"] = False
            threading.Thread(target=self._run_wms_worker, args=(box_id, wh_code, target_state), daemon=True).start()

    def _start_wms_thread(self):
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
        current_state = self._batch_states[self._active_batch]
        if current_state.get("is_running", False):
            messagebox.showinfo("Đang chạy", f"Lô {current_state.get('batch_num', 1)} đang chạy WMS!")
            return

        valid = [r for r in current_state["order_rows"] if r["tracking"] not in current_state["error_trackings"] and "Lỗi" not in r["check"]]
        if not valid:
            messagebox.showwarning("Thông báo", "Không có đơn hàng hợp lệ để xử lý trong Lô này!")
            return
        if current_state["error_trackings"]:
            if not messagebox.askyesno("Cảnh báo", f"Còn {len(current_state['error_trackings'])} đơn lỗi chưa xóa.\nTiếp tục xử lý các đơn HỢP LỆ?"):
                return

        box_id = self.ent_box.get().strip().upper()
        if not box_id and not self.is_fake_mode:
            messagebox.showwarning("Thiếu Box ID", "Vui lòng nhập Mã Box ID!")
            return

        wh_code = self.cmb_wh.get().strip() or "VNDL"
        b_num = current_state.get("batch_num", self._active_batch + 1)
        current_state["box_id"] = box_id
        current_state["wh_code"] = wh_code
        self._save_config()

        # Kiểm tra điều phối Kho & Box ID qua WarehouseCoordinator
        can_run, status = self.coordinator.can_start_batch(b_num, wh_code, box_id)
        if not can_run:
            if status == "QUEUED":
                self._append_wms_log(f"⏳ [Lô {b_num}] Khác kho đang chạy ({self.coordinator.active_wh}) -> Tự động đưa vào hàng đợi thông minh!")
                messagebox.showinfo(
                    "Đã xếp hàng đợi",
                    f"Lô {b_num} ({wh_code}) đã được xếp vào hàng đợi! Khi Lô đang chạy kho {self.coordinator.active_wh} hoàn tất, hệ thống sẽ tự động chuyển kho sang {wh_code} và kích hoạt Lô {b_num}."
                )
                return
            elif "ERROR_BOX_COLLISION" in status:
                messagebox.showerror("Trùng Mã Box ID", status)
                return
            else:
                messagebox.showwarning("Không thể bắt đầu", f"Trạng thái: {status}")
                return

        current_state["is_running"] = True
        current_state["is_stopped"] = False
        self.btn_wms.configure(state="disabled", text="⏳  Đang chạy WMS...")
        self.btn_stop.configure(state="normal")

        threading.Thread(target=self._run_wms_worker, args=(box_id, wh_code, current_state), daemon=True).start()

    def _run_wms_worker(self, box_id: str, wh_code: str, batch_state: dict = None):
        if batch_state is None:
            batch_state = self._batch_states[self._active_batch]

        b_num = batch_state.get("batch_num", 1)
        rows = batch_state["order_rows"]
        err_trackings = batch_state["error_trackings"]

        log = lambda m: self._append_wms_log(f"[Lô {b_num}] {m}")
        log(f"Bắt đầu chạy WMS: Box={box_id} | Kho={wh_code}")

        valid_trackings = []
        seen = set()
        for r in rows:
            t = r["tracking"]
            if t not in seen and t not in err_trackings and "Lỗi" not in r["check"] and "OK" not in r["wms_status"]:
                seen.add(t)
                valid_trackings.append(t)

        if not valid_trackings:
            log("Không có đơn mới cần xử lý.")
            batch_state["is_running"] = False
            self.coordinator.release_batch(b_num)
            self._finish_wms(batch_state)
            return

        client = WMSApiClient(self.session_cookies, self.session_csrf, self.api_patterns, wh_code, is_fake=self.is_fake_mode)
        success_cnt = fail_cnt = 0

        for idx, trk in enumerate(valid_trackings):
            if batch_state.get("is_stopped", False):
                log("Đã dừng theo yêu cầu người dùng!")
                break

            items_for_order = [
                {"sku": r["sku"], "qty": r["receive_qty"] if r["receive_qty"] > 0 else r["return_qty"]}
                for r in rows if r["tracking"] == trk and "Lỗi" not in r["check"] and not r["sku"].startswith("---")
            ]
            if not items_for_order:
                log(f"--- Đơn {trk}: Chưa có dữ liệu SKU ---")
                continue
            known_asn = getattr(self, "tracking_to_asn", {}).get(trk, "")
            order_wh = getattr(self, "tracking_to_wh", {}).get(trk) or getattr(self, "tracking_to_wh", {}).get(known_asn)
            if order_wh and client.active_wh != order_wh:
                log(f"  [ĐỔI KHO] Đơn {trk} thuộc kho {order_wh} -> Chuyển phiên WMS sang {order_wh}...")
                client.switch_warehouse(order_wh)

            ok, msg = client.auto_process_order(trk, items_for_order, box_id, log_func=log, known_asn=known_asn)
            if ok:
                success_cnt += 1
                for r in rows:
                    if r["tracking"] == trk:
                        r["wms_status"] = "WMS Hoàn tất (OK)"
                if hasattr(self, "history_mgr") and self.history_mgr:
                    try:
                        self._sync_order_to_history(trk, batch_state=batch_state)
                        self.history_mgr.mark_order_done(trk, wms_status="WMS Hoàn tất (OK)")
                        self.root.after(0, self._update_history_button_badge)
                        self.root.after(0, self._refresh_history_dialog_if_open)
                    except Exception:
                        pass
            else:
                fail_cnt += 1
                for r in rows:
                    if r["tracking"] == trk:
                        r["wms_status"] = f"Lỗi WMS ({msg[:20]})"
                if hasattr(self, "history_mgr") and self.history_mgr:
                    try:
                        self._sync_order_to_history(trk, batch_state=batch_state)
                        self.root.after(0, self._update_history_button_badge)
                        self.root.after(0, self._refresh_history_dialog_if_open)
                    except Exception:
                        pass

            b_idx = self._batch_states.index(batch_state) if batch_state in self._batch_states else self._active_batch
            self.root.after(0, lambda idx=b_idx: self._refresh_batch_table(idx))
            time.sleep(0.4)

        log("=" * 50)
        log(f"KẾT THÚC Lô {b_num}! Thành công: {success_cnt}/{len(valid_trackings)}  |  Thất bại: {fail_cnt}")
        batch_state["is_running"] = False
        self.coordinator.release_batch(b_num)
        self._finish_wms(batch_state)

    def _finish_wms(self, batch_state: dict = None):
        def _ui():
            if batch_state and batch_state in self._batch_states:
                b_idx = self._batch_states.index(batch_state)
                self._update_tab_title_for_batch(b_idx)
            curr = self._batch_states[self._active_batch] if self._batch_states else None
            if curr == batch_state or (curr and not curr.get("is_running", False)):
                self.btn_wms.configure(state="normal", text="▶  RUN WMS (QC→RECEIVE)")
                self.btn_stop.configure(state="disabled")
                if hasattr(self, "ent_qc_scan"):
                    self.ent_qc_scan.configure(state="normal")
            self._update_batch_label()
        self.root.after(0, _ui)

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
                self.history_mgr = ScannedHistoryManager(getattr(self, "base_dir", None))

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
            self.history_mgr = ScannedHistoryManager(getattr(self, "base_dir", None))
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
        if restored_count > 0:
            self._alert(f"🚀 Đã khôi phục thành công {restored_count} đơn chưa chạy vào Lô {self._active_batch + 1}!", "SUCCESS")
            SoundService.beep_success()
        else:
            self._alert("Tất cả đơn chờ đã có trong bảng hiện tại!", "INFO")

