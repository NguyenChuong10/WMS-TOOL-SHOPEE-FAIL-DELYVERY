from session_state_manager import SessionStateManager
# =============================================================================
# MAIN APPLICATION UI & SESSION CONTROLLER – Shopee WMS Smart RPA v4
# =============================================================================

import os
import time
import json
import datetime
import platform
import tkinter as tk
from tkinter import ttk, messagebox
import customtkinter as ctk

from constants import (
    PLAYWRIGHT_OK,
    REQUIRED_PATTERNS,
    DEFAULT_PATTERNS,
)
from sound_service import SoundService
from api_learner import APILearner
from tab_arriving import ArrivingTabMixin
from tab_qc import QCTabMixin


class ShopeeWMSApp(ArrivingTabMixin, QCTabMixin):
    def __init__(self, root: ctk.CTk):
        self.root = root
        self.root.title("Shopee WMS Smart RPA  –  v4 (CustomTkinter 2026 Edition)")
        self.root.geometry("1420x920")
        self.root.minsize(1150, 780)

        # Cài đặt Theme CustomTkinter: Light mode, phong cách tươi sáng hiện đại
        ctk.set_appearance_mode("Light")
        ctk.set_default_color_theme("blue")
        self.root.configure(fg_color="#f8fafc")

        base_dir = os.path.dirname(os.path.abspath(__file__))
        self.base_dir        = base_dir
        self.config_path     = os.path.join(base_dir, "config.json")
        self.patterns_path   = os.path.join(base_dir, "api_patterns.json")
        self.profile_path    = os.path.join(base_dir, "wms_chrome_profile")

        # ── Tab 2 (QC) state ──────────────────────────────────────
        self.expected_data: dict    = {}
        self.order_rows: list       = []
        self._row_counter           = 0
        self.current_tracking       = ""
        self.scanned_trackings: set = set()
        self.error_trackings: set   = set()
        self.upc_map: dict          = {}
        self.alias_to_tracking: dict = {}

        # ── Multi-batch (notebook tabs) state ─────────────────────
        self._batch_states: list    = []
        self._active_batch: int     = 0
        self.current_batch_num: int = 1

        # ── Tab 1 (Arriving) state ────────────────────────────────
        self.arriving_rows: list    = []
        self.arriving_scanned: set  = set()

        # ── API / Session state ───────────────────────────────────
        self.api_patterns: dict     = dict(DEFAULT_PATTERNS)
        self.session_cookies: dict  = {}
        self.session_csrf: str      = ""
        self.session_ts: float      = 0
        self.learner                = None
        self.is_stopped             = False
        self.is_fake_mode: bool     = False

        self._configure_treeview_styles()
        self._build_ui()
        self._load_saved_config()
        self._load_api_patterns()
        self._update_session_status()

        base_dir = os.path.dirname(os.path.abspath(__file__))
        self.state_cache_path = os.path.join(base_dir, "wms_session_cache.json")
        self.state_mgr = SessionStateManager(self.state_cache_path)
        self._load_cached_session_state()

    # =========================================================================
    # TREEVIEW THEME (Phẳng, hiện đại, viền mờ)
    # =========================================================================
    def _configure_treeview_styles(self):
        style = ttk.Style()
        style.theme_use("clam")

        font_family = "Segoe UI" if platform.system() == "Windows" else ".AppleSystemUIFont"

        style.configure("Treeview",
                        background="#ffffff",
                        foreground="#0f172a",
                        fieldbackground="#ffffff",
                        font=(font_family, 10, "bold"),
                        rowheight=32,
                        borderwidth=0,
                        relief="flat")
        style.configure("Treeview.Heading",
                        background="#cbd5e1",
                        foreground="#0f172a",
                        font=(font_family, 10, "bold"),
                        relief="flat",
                        padding=(6, 7))
        style.map("Treeview.Heading", background=[("active", "#e2e8f0")])
        style.map("Treeview", background=[], foreground=[])

        # Notebook tabs (cho batch multi-tabs)
        style.configure("TNotebook", background="#ffffff", borderwidth=0)
        style.configure("TNotebook.Tab",
                        background="#f1f5f9",
                        foreground="#475569",
                        font=(font_family, 9, "bold"),
                        padding=(16, 6),
                        borderwidth=0)
        style.map("TNotebook.Tab",
                  background=[("selected", "#2563eb")],
                  foreground=[("selected", "#ffffff")])

        style.configure("Vertical.TScrollbar", background="#cbd5e1", troughcolor="#f8fafc", borderwidth=0, arrowsize=12)
        style.configure("Horizontal.TScrollbar", background="#cbd5e1", troughcolor="#f8fafc", borderwidth=0, arrowsize=12)

    # =========================================================================
    # CONFIG & PATTERNS
    # =========================================================================
    def _load_saved_config(self):
        if os.path.exists(self.config_path):
            try:
                with open(self.config_path, "r", encoding="utf-8") as f:
                    cfg = json.load(f)
                if cfg.get("wh_code"):
                    self.cmb_wh.set(cfg["wh_code"])
                if cfg.get("box_id"):
                    self.ent_box.delete(0, tk.END)
                    self.ent_box.insert(0, cfg["box_id"])
            except Exception as e:
                print(f"[Config load error]: {e}")

    def _save_config(self):
        cfg = {"box_id": self.ent_box.get().strip(), "wh_code": self.cmb_wh.get()}
        try:
            with open(self.config_path, "w", encoding="utf-8") as f:
                json.dump(cfg, f, ensure_ascii=False, indent=4)
        except Exception as e:
            print(f"[Config save error]: {e}")

    def _load_api_patterns(self):
        self.api_patterns = dict(DEFAULT_PATTERNS)
        if not os.path.exists(self.patterns_path):
            return
        try:
            with open(self.patterns_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            loaded_pat = data.get("patterns", {})
            self.api_patterns.update(loaded_pat)
            self.session_cookies = data.get("cookies", {})
            self.session_csrf    = data.get("csrf", "")
            self.session_ts      = data.get("captured_at_ts", 0)
            if not self.session_ts and self.session_cookies:
                self.session_ts = time.time()
        except Exception as e:
            print(f"[Patterns load error]: {e}")

    def _save_api_patterns(self, learner: APILearner):
        merged_patterns = {**self.api_patterns, **learner.captured}
        cookies_to_save = learner.cookies if learner.cookies else self.session_cookies
        csrf_to_save = learner.csrf if learner.csrf else self.session_csrf
        data = {
            "patterns":       merged_patterns,
            "cookies":        cookies_to_save,
            "csrf":           csrf_to_save,
            "captured_at":    datetime.datetime.now().isoformat(),
            "captured_at_ts": time.time(),
            "wh_code":        self.cmb_wh.get(),
        }
        try:
            with open(self.patterns_path, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
        except Exception as e:
            self._log(f"[Lỗi lưu patterns]: {e}")
        self.api_patterns    = merged_patterns
        self.session_cookies = cookies_to_save
        self.session_csrf    = csrf_to_save
        self.session_ts      = time.time()

    def _has_valid_session(self) -> bool:
        if getattr(self, "is_fake_mode", False):
            return True
        if self.learner and self.learner.cookies:
            self.session_cookies = dict(self.learner.cookies)
            self.session_csrf = self.learner.csrf or self.session_cookies.get("csrftoken", "")
            self.session_ts = time.time()
        if not self.session_cookies:
            return False
        has_token = bool(self.session_cookies.get("csrftoken") or self.session_cookies.get("wms_user_skey") or self.session_csrf)
        if not has_token:
            return False
        if not self.session_ts or self.session_ts <= 0:
            return True
        age_hours = (time.time() - self.session_ts) / 3600
        return age_hours < 168

    # =========================================================================
    # UI BUILDER (100% CẤU TRÚC GỐC, TOÀN BỘ BẰNG CUSTOMTKINTER)
    # =========================================================================
    def _build_ui(self):
        self.root.columnconfigure(0, weight=1)
        self.root.rowconfigure(0, weight=0)   # shared topbar
        self.root.rowconfigure(1, weight=1)   # main container

        # ── 1. Shared Top Bar Card (CustomTkinter) ─────────────────
        self._build_shared_topbar()

        # ── 2. Main Container ─────────────────────────────────────
        self.main_container = ctk.CTkFrame(self.root, fg_color="transparent")
        self.main_container.grid(row=1, column=0, sticky="nsew", padx=12, pady=(0, 12))
        self.main_container.columnconfigure(0, weight=1)
        self.main_container.rowconfigure(0, weight=1)

        self.tab_arriving = ctk.CTkFrame(self.main_container, fg_color="transparent")
        self._build_arriving_tab(self.tab_arriving)
        self.tab_arriving.grid(row=0, column=0, sticky="nsew")

        self.tab_qc = ctk.CTkFrame(self.main_container, fg_color="transparent")
        self._build_qc_tab(self.tab_qc)
        self.tab_qc.grid(row=0, column=0, sticky="nsew")

        # Mặc định hiện Arriving
        self.tab_arriving.tkraise()

    def _on_task_change(self, val=None):
        task = self.cmb_task.get()
        if "Arriving" in task:
            self.tab_arriving.tkraise()
        else:
            self.tab_qc.tkraise()
        # Luôn cho phép người dùng chọn 3PL và Status ở bất kỳ Tab nào
        self.cmb_3pl.configure(state="normal")
        self.cmb_status.configure(state="normal")

    def _build_shared_topbar(self):
        """Thanh công cụ chung: Task, Kho (WH), 3PL, Status, Session, Capture, Patterns."""
        card_top = ctk.CTkFrame(self.root, corner_radius=10, fg_color="#ffffff",
                                border_width=1, border_color="#e2e8f0")
        card_top.grid(row=0, column=0, sticky="ew", padx=12, pady=(10, 8))
        card_top.columnconfigure(8, weight=1)

        # 1. Task Dropdown
        ctk.CTkLabel(card_top, text="Task:", font=("Segoe UI", 11, "bold"), text_color="#1e293b").grid(
            row=0, column=0, sticky="w", padx=(14, 4), pady=10)
        self.cmb_task = ctk.CTkOptionMenu(card_top, values=["Arriving", "QC-Judge-Receive"],
                                          command=self._on_task_change, width=170,
                                          fg_color="#f1f5f9", text_color="#0f172a",
                                          button_color="#cbd5e1", button_hover_color="#94a3b8",
                                          font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.cmb_task.set("Arriving")
        self.cmb_task.grid(row=0, column=1, sticky="w", padx=(0, 16))

        # 2. WHs Dropdown
        ctk.CTkLabel(card_top, text="Kho (WH):", font=("Segoe UI", 11, "bold"), text_color="#1e293b").grid(
            row=0, column=2, sticky="w", padx=(0, 4))
        self.cmb_wh = ctk.CTkOptionMenu(card_top, values=["VNDL", "VNDB"],
                                        width=90, fg_color="#f1f5f9", text_color="#0f172a",
                                        button_color="#cbd5e1", button_hover_color="#94a3b8",
                                        font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.cmb_wh.set("VNDL")
        self.cmb_wh.grid(row=0, column=3, sticky="w", padx=(0, 16))

        # 3. 3PL Dropdown
        ctk.CTkLabel(card_top, text="3PL:", font=("Segoe UI", 11, "bold"), text_color="#1e293b").grid(
            row=0, column=4, sticky="w", padx=(0, 4))
        self.cmb_3pl = ctk.CTkOptionMenu(card_top, values=["Chọn 3PL", "SPX", "GHN", "WH"],
                                         width=110, fg_color="#f1f5f9", text_color="#0f172a",
                                         button_color="#cbd5e1", button_hover_color="#94a3b8",
                                         font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.cmb_3pl.set("Chọn 3PL")
        self.cmb_3pl.grid(row=0, column=5, sticky="w", padx=(0, 16))

        # 4. Status Dropdown
        ctk.CTkLabel(card_top, text="Status:", font=("Segoe UI", 11, "bold"), text_color="#1e293b").grid(
            row=0, column=6, sticky="w", padx=(0, 4))
        self.cmb_status = ctk.CTkOptionMenu(card_top, values=["Good", "Damage"],
                                           width=100, fg_color="#f1f5f9", text_color="#0f172a",
                                           button_color="#cbd5e1", button_hover_color="#94a3b8",
                                           font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.cmb_status.set("Good")
        self.cmb_status.grid(row=0, column=7, sticky="w", padx=(0, 16))

        # Session status & Fake API Toggle
        frm_sess = ctk.CTkFrame(card_top, fg_color="transparent")
        frm_sess.grid(row=0, column=8, sticky="w", padx=(0, 12))

        self.sw_fake = ctk.CTkSwitch(frm_sess, text="Fake API (Demo)",
                                     command=self._toggle_fake_mode,
                                     font=("Segoe UI", 10, "bold"),
                                     progress_color="#2563eb",
                                     button_color="#3b82f6",
                                     button_hover_color="#1d4ed8")
        self.sw_fake.pack(side="left", padx=(0, 10))
        if self.is_fake_mode:
            self.sw_fake.select()
        else:
            self.sw_fake.deselect()

        self.lbl_session = ctk.CTkLabel(frm_sess, text="[!] Chưa có session",
                                        font=("Segoe UI", 10, "bold"), text_color="#d97706")
        self.lbl_session.pack(side="left")

        # Capture buttons
        self.btn_capture = ctk.CTkButton(card_top, text="⚡  KẾT NỐI & HỌC API",
                                         command=self._start_capture, width=175,
                                         fg_color="#4f46e5", hover_color="#4338ca",
                                         font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.btn_capture.grid(row=0, column=9, sticky="e", padx=4)

        self.btn_done_capture = ctk.CTkButton(card_top, text="✓  HOÀN TẤT",
                                              command=self._stop_capture, width=110,
                                              fg_color="#059669", hover_color="#047857",
                                              font=("Segoe UI", 11, "bold"), corner_radius=6,
                                              state="disabled")
        self.btn_done_capture.grid(row=0, column=10, sticky="e", padx=4)

        # Mode label
        self.lbl_mode = ctk.CTkLabel(card_top, text="Chế độ: —",
                                     font=("Segoe UI", 10, "bold"), text_color="#64748b")
        self.lbl_mode.grid(row=0, column=11, sticky="e", padx=(8, 14))

        # Pattern progress frame
        frm_prog = ctk.CTkFrame(card_top, fg_color="#f8fafc", corner_radius=6, border_width=1, border_color="#e2e8f0")
        frm_prog.grid(row=1, column=0, columnspan=12, sticky="ew", padx=12, pady=(0, 10))

        ctk.CTkLabel(frm_prog, text="API Patterns: ", font=("Segoe UI", 9, "bold"), text_color="#64748b").grid(row=0, column=0, padx=(10, 4), pady=4)

        self.pattern_labels: dict = {}
        for idx, name in enumerate(REQUIRED_PATTERNS):
            lbl = ctk.CTkLabel(frm_prog, text=f"[ ] {name}",
                               font=("Consolas", 10), text_color="#94a3b8")
            lbl.grid(row=0, column=idx + 1, padx=8, pady=4)
            self.pattern_labels[name] = lbl

    def _toggle_fake_mode(self):
        self.is_fake_mode = bool(self.sw_fake.get())
        if self.is_fake_mode:
            self._log("[CHẾ ĐỘ] Đã BẬT Fake API (Demo). Bạn có thể test scan và chạy WMS mà không cần đăng nhập!")
        else:
            self._log("[CHẾ ĐỘ] Đã TẮT Fake API. Hệ thống sẽ sử dụng Live Session WMS thực tế.")
        self._update_session_status()

    # =========================================================================
    # CAPTURE / LEARN MODE
    # =========================================================================
    def _update_session_status(self):
        if getattr(self, "is_fake_mode", False):
            self.lbl_session.configure(
                text="[🧪 DEMO] Sẵn sàng test",
                text_color="#2563eb")
            self.lbl_mode.configure(text="Chế độ: 🧪 Giả lập WMS API", text_color="#2563eb")
            for name, lbl in self.pattern_labels.items():
                lbl.configure(text=f"[✓] {name} (Demo)", text_color="#2563eb")
            return

        if self._has_valid_session():
            age_h = (time.time() - self.session_ts) / 3600
            self.lbl_session.configure(
                text=f"[✓] Session hợp lệ ({age_h:.1f}h trước)",
                text_color="#059669")
            self.lbl_mode.configure(text="Chế độ: ⚡ API (Tốc độ cao)", text_color="#059669")
        elif self.api_patterns:
            self.lbl_session.configure(text="[!] Session hết hạn – cần học lại", text_color="#dc2626")
            self.lbl_mode.configure(text="Chế độ: ⚠️ Cần kết nối lại", text_color="#d97706")
        else:
            self.lbl_session.configure(text="[!] Chưa có session – bấm Kết nối & Học API", text_color="#d97706")
            self.lbl_mode.configure(text="Chế độ: Playwright (chậm hơn)", text_color="#64748b")

        for name, lbl in self.pattern_labels.items():
            if name in self.api_patterns:
                lbl.configure(text=f"[✓] {name}", text_color="#059669")
            else:
                lbl.configure(text=f"[ ] {name}", text_color="#94a3b8")

    def _start_capture(self):
        if not PLAYWRIGHT_OK:
            messagebox.showerror("Lỗi", "Playwright chưa được cài đặt!\nVui lòng cài đặt: pip install playwright && playwright install chromium")
            return

        # Tắt chế độ Fake API khi bắt đầu kết nối & học API thực tế
        if getattr(self, "is_fake_mode", False):
            self.is_fake_mode = False
            if hasattr(self, "sw_fake"):
                self.sw_fake.deselect()

        missing = [n for n in REQUIRED_PATTERNS if n not in self.api_patterns]
        already  = [n for n in REQUIRED_PATTERNS if n in self.api_patterns]

        self.btn_capture.configure(state="disabled", text="⏳  Đang mở Chrome...")
        self.btn_done_capture.configure(state="normal")
        if hasattr(self, "btn_web_sync"):
            self.btn_web_sync.configure(state="disabled", text="⏳ Đang mở Chrome...")
        self._log("=" * 60)
        self._log("🎓 BẮT ĐẦU CHẾ ĐỘ HỌC API (CAPTURE MODE)")
        if already:
            self._log(f"   [✓] Đã có sẵn: {already}")
        if missing:
            self._log(f"   [ ] Cần học thêm: {missing}")
            self._log("   → Hãy thao tác các bước còn thiếu trên trang Shopee WMS.")
        else:
            self._log("   [✓] Đã học đủ tất cả patterns! Lần này sẽ cập nhật session cookies mới.")
        self._log("Bấm '✓ HOÀN TẤT' khi xong.")
        self._log("=" * 60)

        # Cập nhật nhãn patterns
        for name, lbl in self.pattern_labels.items():
            if name in self.api_patterns:
                lbl.configure(text=f"[✓] {name}", text_color="#059669")
            else:
                lbl.configure(text=f"[ ] {name}", text_color="#94a3b8")

        self.learner = APILearner(self.profile_path)
        self.learner.captured = {k: v for k, v in self.api_patterns.items()}
        self.learner.start_capture_thread(
            wh_code=self.cmb_wh.get(),
            on_progress=lambda name: self.root.after(0, lambda n=name: self._on_pattern_learned(n)),
            on_done=lambda ok: self.root.after(0, lambda s=ok: self._on_capture_done(s)),
            on_log=lambda msg: self.root.after(0, lambda m=msg: self._log(m)),
            on_order_captured=lambda ord_info: self.root.after(0, lambda o=ord_info: self._on_web_order_captured(o)),
        )

    def _on_web_order_captured(self, order_info: dict):
        trk = order_info.get("tracking") or order_info.get("inbound_id") or ""
        asn = order_info.get("inbound_id") or ""
        items = order_info.get("items") or []
        wh_code = order_info.get("wh_code") or ""
        if not trk or not items:
            return

        if not hasattr(self, "tracking_to_wh"):
            self.tracking_to_wh = {}
        if wh_code:
            self.tracking_to_wh[trk] = wh_code
            if asn:
                self.tracking_to_wh[asn] = wh_code

        selected_wh = (self.cmb_wh.get() or "VNDL").strip().upper()
        if wh_code and selected_wh and wh_code != selected_wh:
            self._append_wms_log(f"⚠️ [WEB SYNC BỎ QUA] Đơn {trk} thuộc kho {wh_code} (Khác kho {selected_wh} đang chọn) -> Không đưa vào lô!")
            return

        if asn and asn != trk:
            self.alias_to_tracking[asn] = trk
            self.alias_to_tracking[asn.upper()] = trk
            if not hasattr(self, "tracking_to_asn"):
                self.tracking_to_asn = {}
            self.tracking_to_asn[trk] = asn

        task_id = order_info.get("task_id") or ""
        if task_id:
            if not hasattr(self, "tracking_to_task_id"):
                self.tracking_to_task_id = {}
            self.tracking_to_task_id[trk] = task_id
            if asn:
                self.tracking_to_task_id[asn] = task_id

        for it in items:
            s_code = it.get("sku", "")
            for bc in it.get("barcodes", []):
                if bc and s_code:
                    self.upc_map[bc] = s_code
                    self.upc_map[bc.upper()] = s_code

        # Hợp nhất danh sách SKU vào expected_data[trk] (hỗ trợ cả gói danh sách và gói chi tiết từng SKU get_qc_sku_info)
        prev_items = self.expected_data.get(trk, [])
        merged_map = {p["sku"]: dict(p) for p in prev_items if p.get("sku")}
        for it in items:
            s_code = it.get("sku", "")
            if not s_code:
                continue
            if s_code in merged_map:
                merged_map[s_code]["return_qty"] = int(it.get("return_qty", merged_map[s_code].get("return_qty", 1)))
                if it.get("item_name"):
                    merged_map[s_code]["item_name"] = it["item_name"]
                if it.get("image"):
                    merged_map[s_code]["image"] = it["image"]
                prev_bcs = list(merged_map[s_code].get("barcodes", []))
                for bc in it.get("barcodes", []):
                    if bc not in prev_bcs:
                        prev_bcs.append(bc)
                merged_map[s_code]["barcodes"] = prev_bcs
            else:
                merged_map[s_code] = dict(it)

        merged_items = list(merged_map.values())
        self.expected_data[trk] = merged_items
        auto_fill = bool(self.sw_auto_qty.get()) if hasattr(self, "sw_auto_qty") else False

        if trk not in self.scanned_trackings:
            self._scan_tracking(trk)
            tot_q = sum(int(it.get("return_qty", 1)) for it in merged_items)
            self._append_wms_log(f"⚡ [WMS Web Sync] Đã bắt đơn {trk}: {len(merged_items)} SKU ({tot_q} món)")
        else:
            # Nếu đơn đã được quét trước đó hoặc đang hiển thị dòng 'Chưa có data trên WMS'
            existing_rows = [r for r in self.order_rows if r["tracking"] == trk]
            has_placeholder = any("Chưa có data" in str(r.get("sku", "")) for r in existing_rows)

            if has_placeholder:
                # Xóa sạch dòng placeholder chưa có data in-place và thay bằng các SKU thật vừa bắt được!
                self.order_rows[:] = [r for r in self.order_rows if not (r["tracking"] == trk and "Chưa có data" in str(r.get("sku", "")))]
                for it in merged_items:
                    ret_q = int(it.get("return_qty", 1))
                    recv_q = ret_q if auto_fill else 0
                    chk_st = "Đủ ✓" if auto_fill else f"Chờ kiểm (0/{ret_q})"
                    self._add_row(trk, it["sku"], ret_q, recv_q, chk_st, "", is_combo=len(merged_items) > 1, item_name=it.get("item_name", ""), barcodes=it.get("barcodes", []), image=it.get("image", ""))
                if hasattr(self, "_sync_order_to_history"):
                    self._sync_order_to_history(trk)
                self._refresh_table()
                tot_q = sum(int(it.get("return_qty", 1)) for it in merged_items)
                self._alert(f"Đã bắt đơn {trk}: {len(merged_items)} SKU ({tot_q} món)", "SUCCESS")
                self._append_wms_log(f"⚡ [WMS Web Sync] Đã cập nhật data đơn {trk}: {len(merged_items)} SKU ({tot_q} món)")
                SoundService.speak("Có")
                return

            if existing_rows:
                item_map = {it["sku"]: it for it in merged_items}
                updated = False
                is_combo = len(merged_items) > 1 or sum(int(x.get("return_qty", 1)) for x in merged_items) > 1
                for r in existing_rows:
                    if r.get("is_combo") != is_combo:
                        r["is_combo"] = is_combo
                        updated = True
                    if r["sku"] in item_map:
                        it_info = item_map[r["sku"]]
                        new_eq = int(it_info.get("return_qty", 1))
                        if new_eq != r["return_qty"]:
                            r["return_qty"] = new_eq
                            if auto_fill:
                                r["receive_qty"] = new_eq
                                r["check"] = "Đủ ✓"
                            else:
                                if r["receive_qty"] >= new_eq:
                                    r["check"] = "Đủ ✓"
                                elif r["receive_qty"] > 0:
                                    r["check"] = f"Đang kiểm {r['receive_qty']}/{new_eq}"
                                else:
                                    r["check"] = f"Chờ kiểm (0/{new_eq})"
                            updated = True
                        if it_info.get("item_name") and not r.get("item_name"):
                            r["item_name"] = it_info["item_name"]
                            updated = True
                        if it_info.get("image") and not r.get("image"):
                            r["image"] = it_info["image"]
                            updated = True
                        for bc in it_info.get("barcodes", []):
                            if bc not in r.get("barcodes", []):
                                r.setdefault("barcodes", []).append(bc)
                                updated = True
                # Bổ sung SKU còn thiếu trong đơn Combo nếu gói tin sau trả về thêm SKU mới
                existing_skus = {r["sku"] for r in existing_rows}
                for it in merged_items:
                    if it["sku"] not in existing_skus:
                        ret_q = int(it.get("return_qty", 1))
                        recv_q = ret_q if auto_fill else 0
                        chk_st = "Đủ ✓" if auto_fill else f"Chờ kiểm (0/{ret_q})"
                        self._add_row(trk, it["sku"], ret_q, recv_q, chk_st, "", is_combo=is_combo, item_name=it.get("item_name", ""), barcodes=it.get("barcodes", []), image=it.get("image", ""))
                        updated = True
                if updated:
                    if hasattr(self, "_sync_order_to_history"):
                        self._sync_order_to_history(trk)
                    self._refresh_table()

    def _on_pattern_learned(self, name: str):
        if name == "__cookies__":
            if self.learner and self.learner.cookies:
                self._save_api_patterns(self.learner)
                self._update_session_status()
                if hasattr(self, "btn_web_sync"):
                    self.btn_web_sync.configure(state="normal", text="🟢 Đang Sync Web (Live)", fg_color="#10b981")
            return
        lbl = self.pattern_labels.get(name)
        if lbl:
            lbl.configure(text=f"[✓] {name}", text_color="#059669")
        learned = sum(1 for n in REQUIRED_PATTERNS if n in self.learner.captured)
        self.btn_capture.configure(text=f"⏳ Đã học {learned}/{len(REQUIRED_PATTERNS)}...")

    def _stop_capture(self):
        if self.learner:
            self.learner.stop()
        self.btn_done_capture.configure(state="disabled")

    def _on_capture_done(self, success: bool):
        self.btn_capture.configure(state="normal", text="⚡  KẾT NỐI & HỌC API")
        self.btn_done_capture.configure(state="disabled")
        if hasattr(self, "btn_web_sync"):
            self.btn_web_sync.configure(state="normal", text="🌐  MỞ WEB QC & BẮT ĐƠN (SYNC)", fg_color="#8b5cf6")
        if not self.learner:
            return
        learned = list(self.learner.captured.keys())
        self._log(f"\n📊 Kết quả: Đã học {len(learned)}/{len(REQUIRED_PATTERNS)} patterns")
        for name in REQUIRED_PATTERNS:
            status = "[✓]" if name in self.learner.captured else "[✕]"
            self._log(f"   {status} {name}")
        if learned or self.learner.cookies:
            self._save_api_patterns(self.learner)
            self._log("💾 Đã lưu session cookies và patterns vào api_patterns.json")
        missing = [n for n in REQUIRED_PATTERNS if n not in self.learner.captured]
        if missing:
            self._log(f"⚠️ Chưa học được: {missing}")
        else:
            self._log("🎉 Đã học đủ tất cả 6 patterns!")
        self._update_session_status()

    # =========================================================================
    # SOUND & ALERT (CustomTkinter Rounded Banners)
    # =========================================================================
    def _alert(self, text: str, level: str = "SUCCESS"):
        _map = {
            "SUCCESS": ("#dcfce7", "#15803d", "[✓]"),
            "ERROR":   ("#fee2e2", "#b91c1c", "[!]"),
            "WARN":    ("#fef9c3", "#854d0e", "[!]"),
            "NODATA":  ("#fef9c3", "#854d0e", "[⚠️ KHÔNG CÓ DATA]"),
            "COMBO":   ("#fff7ed", "#c2410c", "[★ COMBO]"),
            "INFO":    ("#eff6ff", "#1e40af", "[i]"),
        }
        bg, fg, icon = _map.get(level, _map["INFO"])
        self.lbl_alert.configure(text=f"  {icon}  {text}", fg_color=bg, text_color=fg)
        if level == "ERROR":
            SoundService.beep_error()
        elif level in ("WARN", "NODATA"):
            SoundService.beep_error()
        elif level == "SUCCESS":
            SoundService.beep_success()

    def _arriving_alert(self, text: str, level: str = "SUCCESS"):
        _map = {
            "SUCCESS": ("#dcfce7", "#15803d", "[✓]"),
            "ERROR":   ("#fee2e2", "#b91c1c", "[!]"),
            "WARN":    ("#fef9c3", "#854d0e", "[!]"),
            "NODATA":  ("#fef9c3", "#854d0e", "[⚠️ KHÔNG CÓ DATA]"),
            "INFO":    ("#eff6ff", "#1e40af", "[i]"),
        }
        bg, fg, icon = _map.get(level, _map["INFO"])
        self.arr_alert.configure(text=f"  {icon}  {text}", fg_color=bg, text_color=fg)

    # =========================================================================
    # LOGGING
    # =========================================================================
    def _log(self, text: str):
        ts = time.strftime("%H:%M:%S")
        line = f"[{ts}] {text}\n"
        if hasattr(self, "txt_wms_log"):
            try:
                self.txt_wms_log.insert(tk.END, line)
                self.txt_wms_log.see(tk.END)
            except Exception:
                pass
        if hasattr(self, "arr_log_txt"):
            try:
                self.arr_log_txt.insert(tk.END, line)
                self.arr_log_txt.see(tk.END)
            except Exception:
                pass

    def _append_wms_log(self, text: str):
        self._log(text)

    def _clear_wms_log(self):
        try:
            self.txt_wms_log.delete("1.0", tk.END)
        except Exception:
            pass

    def _append_arr_log(self, text: str):
        self._log(text)

    def _clear_arr_log(self):
        try:
            self.arr_log_txt.delete("1.0", tk.END)
        except Exception:
            pass


    # ── ZERO DATA LOSS SESSION STATE MANAGEMENT ─────────────
    def _auto_save_state(self):
        try:
            if not hasattr(self, "state_mgr"):
                return
            b_states = getattr(self, "_batch_states", [])
            act_b = getattr(self, "_active_batch", 0)
            self.state_mgr.save_all(
                arriving_rows=getattr(self, "arriving_rows", []),
                arriving_scanned=getattr(self, "arriving_scanned", set()),
                order_rows=getattr(self, "order_rows", []),
                scanned_trackings=getattr(self, "scanned_trackings", set()),
                error_trackings=getattr(self, "error_trackings", set()),
                tracking_to_asn=getattr(self, "tracking_to_asn", {}),
                tracking_to_task_id=getattr(self, "tracking_to_task_id", {}),
                tracking_to_wh=getattr(self, "tracking_to_wh", {}),
                expected_data=getattr(self, "expected_data", {}),
                upc_map=getattr(self, "upc_map", {}),
                alias_to_tracking=getattr(self, "alias_to_tracking", {}),
                current_tracking=getattr(self, "current_tracking", ""),
                batch_states=b_states,
                active_batch=act_b,
                box_id=getattr(self, "ent_box", None).get().strip() if hasattr(self, "ent_box") else "",
                wh_code=getattr(self, "cmb_wh", None).get() if hasattr(self, "cmb_wh") else ""
            )
        except Exception as e:
            print(f"[AutoSave Error Tkinter]: {e}")

    def _load_cached_session_state(self):
        try:
            if not hasattr(self, "state_mgr"):
                return
            cache = self.state_mgr.load_all()
            if not cache:
                return
            arr_rows = cache.get("arriving_rows", [])
            qc_rows = cache.get("order_rows", [])
            if not arr_rows and not qc_rows:
                return

            if arr_rows and hasattr(self, "_render_arriving_table"):
                self.arriving_rows = arr_rows
                self.arriving_scanned = cache.get("arriving_scanned", set())
                self._render_arriving_table()

            if qc_rows and hasattr(self, "_render_qc_table"):
                self.order_rows = qc_rows
                self.scanned_trackings = cache.get("scanned_trackings", set())
                self.error_trackings = cache.get("error_trackings", set())
                self.current_tracking = cache.get("current_tracking", "")
                self.tracking_to_asn = cache.get("tracking_to_asn", {})
                self.tracking_to_task_id = cache.get("tracking_to_task_id", {})
                self.tracking_to_wh = cache.get("tracking_to_wh", {})
                self.expected_data = cache.get("expected_data", {})
                self.upc_map = cache.get("upc_map", {})
                self.alias_to_tracking = cache.get("alias_to_tracking", {})
                self._batch_states = cache.get("batch_states", [])
                self._active_batch = cache.get("active_batch", 0)
                self._render_qc_table()

            saved_t = cache.get("updated_at", "")
            msg = f"💾 [BẢO VỆ DỮ LIỆU] Đã khôi phục an toàn {len(arr_rows)} đơn Arrive và {len(qc_rows)} dòng QC từ phiên trước ({saved_t})."
            if hasattr(self, "_log_arr"):
                self._log_arr(msg)
            if hasattr(self, "_log"):
                self._log(msg)
            if hasattr(self, "_alert"):
                self._alert("💾 Đã tự động khôi phục dữ liệu phiên trước (tránh mất mát do Not Responding)!", "SUCCESS")
        except Exception as e:
            print(f"[Restore Error Tkinter]: {e}")
