# =============================================================================
# MAIN APPLICATION UI & SESSION CONTROLLER – Shopee WMS Smart RPA v4
# =============================================================================

import os
import queue
import time
import json
import datetime
import platform
import threading
import tkinter as tk
from tkinter import ttk, messagebox
import customtkinter as ctk

from config.settings import (
    PROJECT_ROOT,
    DATA_DIR,
    CONFIG_PATH,
    PATTERNS_PATH,
    PROFILE_DIR,
    SESSION_CACHE_PATH,
    PLAYWRIGHT_OK,
    REQUIRED_PATTERNS,
    DEFAULT_PATTERNS,
    save_config_patch,
)
from core.session_state_manager import SessionStateManager
from core.sound_service import SoundService
from core.api_learner import APILearner
from desktop.tab_arriving import ArrivingTabMixin
from desktop.tab_qc import QCTabMixin


class ShopeeWMSApp(ArrivingTabMixin, QCTabMixin):
    def __init__(self, root: ctk.CTk):
        self.root = root
        self.root.title("Shopee WMS Smart RPA  –  v5.1")
        self.root.geometry("1420x920")
        self.root.minsize(1150, 780)

        # Cài đặt Theme CustomTkinter: Light mode, phong cách tươi sáng hiện đại
        ctk.set_appearance_mode("Light")
        ctk.set_default_color_theme("blue")
        self.root.configure(fg_color="#f1f5f9")

        self.base_dir        = PROJECT_ROOT
        self.data_dir        = DATA_DIR
        self.config_path     = CONFIG_PATH
        self.patterns_path   = PATTERNS_PATH
        self.profile_path    = PROFILE_DIR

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
        if hasattr(self, "_retry_missing_onhand_lookups"):
            self._retry_missing_onhand_lookups()

        self.state_cache_path = SESSION_CACHE_PATH
        self.state_mgr = SessionStateManager(self.state_cache_path)
        self._save_io_lock = threading.Lock()
        self._save_debounce_id = None
        self._ui_event_queue: queue.Queue = queue.Queue()
        self._dirty_batch_nums: set = set()
        try:
            self.root.report_callback_exception = self._on_tk_exception
        except Exception:
            pass
        self._bind_global_shortcuts()
        threading.Thread(target=self._cleanup_old_logs, daemon=True).start()
        self.root.after(50, self._drain_ui_events)
        self.root.after(300_000, self._session_keepalive_tick)
        self._last_silent_refresh_ts = 0.0

    def _bind_global_shortcuts(self):
        """Phím tắt rảnh tay cho bàn quét: F1 Nhận đủ, F2 Run WMS, F5 Lô mới, Esc về ô quét."""
        try:
            self.root.bind("<F1>", lambda e: self._set_current_order_full() if hasattr(self, "_set_current_order_full") else None)
            self.root.bind("<F2>", lambda e: self._start_wms_thread() if hasattr(self, "_start_wms_thread") else None)
            self.root.bind("<F5>", lambda e: self._new_batch() if hasattr(self, "_new_batch") else None)
            self.root.bind("<Escape>", self._focus_active_scan_entry)
        except Exception:
            pass

    def _focus_active_scan_entry(self, event=None):
        try:
            task = self.cmb_task.get() if hasattr(self, "cmb_task") else ""
            if "Arriving" in task and hasattr(self, "ent_arr_scan"):
                self.ent_arr_scan.focus_set()
            elif hasattr(self, "ent_scan"):
                self.ent_scan.focus_set()
        except Exception:
            pass

    def _cleanup_old_logs(self, max_age_days: int = 7):
        """Tự động dọn các file log cũ hơn 7 ngày để giữ app nhẹ sau nhiều tháng chạy."""
        try:
            logs_dir = os.path.join(getattr(self, "data_dir", DATA_DIR), "logs")
            if not os.path.isdir(logs_dir):
                return
            cutoff = time.time() - (max_age_days * 86400)
            for fname in os.listdir(logs_dir):
                if not fname.endswith(".log"):
                    continue
                fpath = os.path.join(logs_dir, fname)
                try:
                    if os.path.isfile(fpath) and os.path.getmtime(fpath) < cutoff:
                        os.remove(fpath)
                except Exception:
                    pass
        except Exception:
            pass

    def _on_tk_exception(self, exc, val, tb):
        import traceback
        msg = "".join(traceback.format_exception(exc, val, tb))
        print(f"[Tk Callback Error]: {msg}")
        self.root.protocol("WM_DELETE_WINDOW", self._on_app_close)
        self._load_cached_session_state()

    def _try_silent_cookie_refresh(self) -> bool:
        """Tự động làm mới cookie ngầm từ profile Chrome đã lưu (chống hết phiên giữa ca)."""
        if getattr(self, "is_fake_mode", False):
            return False
        now = time.time()
        if now - getattr(self, "_last_silent_refresh_ts", 0.0) < 60.0:
            return False
        self._last_silent_refresh_ts = now
        cookies, csrf = APILearner.refresh_cookies_silently(self.profile_path)
        if cookies and (cookies.get("csrftoken") or cookies.get("wms_user_skey")):
            self.session_cookies = dict(cookies)
            self.session_csrf = csrf or cookies.get("csrftoken", "")
            self.session_ts = time.time()
            try:
                data = {
                    "patterns": self.api_patterns,
                    "cookies": self.session_cookies,
                    "csrf": self.session_csrf,
                    "captured_at": datetime.datetime.now().isoformat(),
                    "captured_at_ts": self.session_ts,
                    "wh_code": self.cmb_wh.get() if hasattr(self, "cmb_wh") else "VNDL",
                }
                with open(self.patterns_path, "w", encoding="utf-8") as fp:
                    json.dump(data, fp, ensure_ascii=False, indent=2)
            except Exception:
                pass
            if hasattr(self, "_enqueue_ui_event"):
                def _ui_sync():
                    self._update_session_status()
                    if hasattr(self, "_retry_missing_onhand_lookups"):
                        self._retry_missing_onhand_lookups()
                self._enqueue_ui_event({"type": "callable", "fn": _ui_sync})
            self._log("🔄 [AUTO-REFRESH] Đã tự động làm mới phiên đăng nhập WMS thành công!")
            return True
        return False

    def _session_keepalive_tick(self):
        """Ping nhẹ mỗi 5 phút để giữ phiên WMS luôn sống khi treo máy."""
        try:
            if not self.root.winfo_exists():
                return
        except Exception:
            return
        if not getattr(self, "is_fake_mode", False) and self._has_valid_session() and not getattr(self, "learner", None):
            wh = self.cmb_wh.get() if hasattr(self, "cmb_wh") else "VNDL"
            def _ping_bg():
                cli = WMSApiClient(self.session_cookies, self.session_csrf, self.api_patterns, wh, is_fake=False, allow_wh_switch=False)
                if cli.ping_keep_alive():
                    self.session_ts = time.time()
                    if hasattr(self, "_enqueue_ui_event"):
                        self._enqueue_ui_event({"type": "callable", "fn": self._update_session_status})
                else:
                    self._try_silent_cookie_refresh()
            threading.Thread(target=_ping_bg, daemon=True).start()
        try:
            if self.root.winfo_exists():
                self.root.after(300_000, self._session_keepalive_tick)
        except Exception:
            pass

    def _on_app_close(self):
        running = [s for s in getattr(self, "_batch_states", []) if s.get("is_running")]
        if running:
            if not messagebox.askyesno(
                "Đang chạy WMS",
                f"Đang có {len(running)} Lô chạy ngầm đẩy đơn vào Box.\nBạn có chắc chắn muốn dừng tất cả và thoát không?",
            ):
                return
            for s in running:
                ev = s.get("cancel_event")
                if ev is not None:
                    ev.set()
                s["is_stopped"] = True
        try:
            self._auto_save_state(immediate=True)
        except Exception:
            pass
        try:
            self.root.destroy()
        except Exception:
            pass

    def _enqueue_ui_event(self, evt: dict):
        self._ui_event_queue.put(evt)

    def _drain_ui_events(self):
        """Bơm sự kiện thread-safe từ WavePipelineEngine & worker threads về Tk main thread (50ms)."""
        try:
            if not self.root.winfo_exists():
                return
        except Exception:
            return

        processed = 0
        while processed < 120:
            try:
                evt = self._ui_event_queue.get_nowait()
            except queue.Empty:
                break
            processed += 1
            try:
                etype = evt.get("type")
                if etype == "log":
                    self._log_on_main(evt.get("message", ""))
                elif etype == "pipeline_event" and hasattr(self, "_handle_pipeline_ui_event"):
                    self._handle_pipeline_ui_event(evt.get("payload", {}))
                elif etype == "callable":
                    fn = evt.get("fn")
                    if callable(fn):
                        fn()
            except Exception as exc:
                print(f"[CTk UI Queue Error]: {exc}")

        if self._dirty_batch_nums and hasattr(self, "_refresh_batch_by_num"):
            dirty = list(self._dirty_batch_nums)
            self._dirty_batch_nums.clear()
            for b_num in dirty:
                try:
                    self._refresh_batch_by_num(b_num)
                except Exception:
                    pass

        try:
            if self.root.winfo_exists():
                self.root.after(50, self._drain_ui_events)
        except Exception:
            pass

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
                        font=(font_family, 11, "bold"),
                        rowheight=42,
                        borderwidth=0,
                        relief="flat")
        style.configure("Treeview.Heading",
                        background="#f8fafc",
                        foreground="#64748b",
                        font=(font_family, 9, "bold"),
                        relief="flat",
                        padding=(8, 9))
        style.map("Treeview.Heading", background=[("active", "#f1f5f9")])
        style.map("Treeview",
                  background=[("selected", "#fff1ed")],
                  foreground=[("selected", "#0f172a")])

        # Notebook tabs (Pill style: active cam #ee4d2d chữ trắng, inactive xám #f1f5f9)
        style.configure("TNotebook", background="#ffffff", borderwidth=0)
        style.configure("TNotebook.Tab",
                        background="#f1f5f9",
                        foreground="#475569",
                        font=(font_family, 9, "bold"),
                        padding=(14, 6),
                        borderwidth=0)
        style.map("TNotebook.Tab",
                  background=[("selected", "#ee4d2d")],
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
                if cfg.get("fallback_box_id") and hasattr(self, "ent_fallback_box"):
                    self.ent_fallback_box.delete(0, tk.END)
                    self.ent_fallback_box.insert(0, cfg["fallback_box_id"])
                if "auto_fallback" in cfg and hasattr(self, "var_auto_fallback"):
                    self.var_auto_fallback.set(bool(cfg["auto_fallback"]))
                for k, attr in [
                    ("turbo_qc_workers", "ent_qc_w"),
                    ("turbo_judge_workers", "ent_judge_w"),
                    ("turbo_receive_workers", "ent_rcv_w"),
                ]:
                    if cfg.get(k) and hasattr(self, attr):
                        w = getattr(self, attr)
                        w.delete(0, tk.END)
                        w.insert(0, str(cfg[k]))
            except Exception as e:
                print(f"[Config load error]: {e}")

    def _save_config(self):
        cfg = {"box_id": self.ent_box.get().strip(), "wh_code": self.cmb_wh.get()}
        if hasattr(self, "ent_fallback_box"):
            cfg["fallback_box_id"] = self.ent_fallback_box.get().strip()
        if hasattr(self, "var_auto_fallback"):
            cfg["auto_fallback"] = bool(self.var_auto_fallback.get())
        for k, attr in [
            ("turbo_qc_workers", "ent_qc_w"),
            ("turbo_judge_workers", "ent_judge_w"),
            ("turbo_receive_workers", "ent_rcv_w"),
        ]:
            if hasattr(self, attr):
                try:
                    cfg[k] = int(getattr(self, attr).get().strip())
                except Exception:
                    pass
        try:
            save_config_patch(cfg, indent=4)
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
        if val and hasattr(self, "cmb_task") and self.cmb_task.get() != val:
            self.cmb_task.set(val)
        task = str(val or self.cmb_task.get())
        is_arr = "Arriving" in task
        is_dmg = "Damage" in task

        if hasattr(self, "_update_nav_pills"):
            self._update_nav_pills("ARRIVING" if is_arr else ("DAMAGE" if is_dmg else "GOOD"))

        # Chỉ hiện dropdown 3PL ở trang Arriving để tránh rối mắt ở trang QC
        if hasattr(self, "frm_3pl_wrap"):
            if is_arr:
                self.frm_3pl_wrap.grid()
            else:
                self.frm_3pl_wrap.grid_remove()

        if is_arr:
            self.tab_arriving.tkraise()
        elif is_dmg:
            if hasattr(self, "_switch_qc_page_mode"):
                self._switch_qc_page_mode("DAMAGE")
            self.tab_qc.tkraise()
        else:
            if hasattr(self, "_switch_qc_page_mode"):
                self._switch_qc_page_mode("GOOD")
            self.tab_qc.tkraise()
        self.cmb_3pl.configure(state="normal")
        self.cmb_status.configure(state="normal")

    def _update_nav_pills(self, active_key: str):
        active_style = ("#ffffff", "#ffffff", "#0f172a")
        inactive_style = ("#f1f5f9", "#e2e8f0", "#64748b")
        if active_key == "DAMAGE":
            active_style = ("#ffffff", "#fff1f2", "#dc2626")
        btn_map = {
            "ARRIVING": getattr(self, "btn_nav_arriving", None),
            "GOOD":     getattr(self, "btn_nav_qc_good", None),
            "DAMAGE":   getattr(self, "btn_nav_qc_dmg", None),
        }
        for key, btn in btn_map.items():
            if not btn:
                continue
            fg, hv, tc = active_style if key == active_key else inactive_style
            btn.configure(fg_color=fg, hover_color=hv, text_color=tc)

    def _on_wh_change(self, val=None):
        if hasattr(self, "_refresh_box_preset_options"):
            self._refresh_box_preset_options()
        if hasattr(self, "_update_box_parity_badge"):
            self._update_box_parity_badge()

    def _build_shared_topbar(self):
        """Thanh điều hướng trắng hiện đại: Logo cam S, 3 Tab Pill, Kho, Session & Kết nối."""
        card_top = ctk.CTkFrame(self.root, corner_radius=0, fg_color="#ffffff", border_width=1, border_color="#e2e8f0")
        card_top.grid(row=0, column=0, sticky="ew", padx=0, pady=(0, 8))
        card_top.columnconfigure(5, weight=1)

        # 0. Brand Logo ("S" badge + WMS Smart RPA)
        frm_brand = ctk.CTkFrame(card_top, fg_color="transparent")
        frm_brand.grid(row=0, column=0, sticky="w", padx=(16, 14), pady=9)
        lbl_logo = ctk.CTkLabel(
            frm_brand, text="S", width=30, height=30, corner_radius=8,
            fg_color="#ee4d2d", text_color="#ffffff", font=("Segoe UI", 14, "bold"),
        )
        lbl_logo.pack(side="left", padx=(0, 8))
        ctk.CTkLabel(
            frm_brand, text="WMS Smart RPA",
            font=("Segoe UI", 14, "bold"), text_color="#0f172a",
        ).pack(side="left")

        # 1. Segmented Navigation Pills inside light gray pill container
        frm_nav = ctk.CTkFrame(card_top, fg_color="#f1f5f9", corner_radius=10)
        frm_nav.grid(row=0, column=1, sticky="w", padx=(0, 12), pady=7)

        self.btn_nav_arriving = ctk.CTkButton(
            frm_nav, text="Arriving", width=86, height=30, corner_radius=8,
            font=("Segoe UI", 11, "bold"),
            command=lambda: self._on_task_change("Arriving"),
        )
        self.btn_nav_arriving.pack(side="left", padx=(3, 2), pady=3)

        self.btn_nav_qc_good = ctk.CTkButton(
            frm_nav, text="QC Good (Rổ Lẻ)", width=136, height=30, corner_radius=8,
            font=("Segoe UI", 11, "bold"),
            command=lambda: self._on_task_change("QC-Judge-Receive"),
        )
        self.btn_nav_qc_good.pack(side="left", padx=2, pady=3)

        self.btn_nav_qc_dmg = ctk.CTkButton(
            frm_nav, text="QC Damage (Rổ Chẵn)", width=164, height=30, corner_radius=8,
            font=("Segoe UI", 11, "bold"),
            command=lambda: self._on_task_change("QC-Judge-Receive (Damage)"),
        )
        self.btn_nav_qc_dmg.pack(side="left", padx=(2, 3), pady=3)

        # 2. Kho (WH)
        frm_wh = ctk.CTkFrame(card_top, fg_color="transparent")
        frm_wh.grid(row=0, column=2, sticky="w", padx=(0, 8))
        ctk.CTkLabel(frm_wh, text="Kho", font=("Segoe UI", 11), text_color="#64748b").pack(side="left", padx=(0, 6))
        self.cmb_wh = ctk.CTkOptionMenu(
            frm_wh, values=["VNDL", "VNDB"], command=self._on_wh_change,
            width=82, height=30, fg_color="#ffffff", text_color="#0f172a",
            button_color="#f8fafc", button_hover_color="#f1f5f9",
            font=("Segoe UI", 11, "bold"), corner_radius=8,
        )
        self.cmb_wh.set("VNDL")
        self.cmb_wh.pack(side="left")

        # 3. 3PL (Chỉ hiện khi đang ở Arriving)
        self.frm_3pl_wrap = ctk.CTkFrame(card_top, fg_color="transparent")
        self.frm_3pl_wrap.grid(row=0, column=3, sticky="w", padx=(0, 8))
        ctk.CTkLabel(self.frm_3pl_wrap, text="3PL", font=("Segoe UI", 11), text_color="#64748b").pack(side="left", padx=(0, 5))
        self.cmb_3pl = ctk.CTkOptionMenu(
            self.frm_3pl_wrap, values=["Chọn 3PL", "SPX", "GHN", "WH"],
            width=100, height=30, fg_color="#ffffff", text_color="#0f172a",
            button_color="#f8fafc", button_hover_color="#f1f5f9",
            font=("Segoe UI", 11, "bold"), corner_radius=8,
        )
        self.cmb_3pl.set("Chọn 3PL")
        self.cmb_3pl.pack(side="left")

        # 4. Session Badge (Mint green pill)
        self.frm_sess = ctk.CTkFrame(card_top, fg_color="#ecfdf5", corner_radius=14, border_width=1, border_color="#bbf7d0")
        self.frm_sess.grid(row=0, column=4, sticky="w", padx=(4, 8))
        self.lbl_session = ctk.CTkLabel(
            self.frm_sess, text="● Chưa có session",
            font=("Segoe UI", 10, "bold"), text_color="#16a34a",
        )
        self.lbl_session.pack(side="left", padx=12, pady=4)

        # 5. Right action buttons (Kết nối và học API + Xong + Cài đặt)
        frm_right = ctk.CTkFrame(card_top, fg_color="transparent")
        frm_right.grid(row=0, column=6, sticky="e", padx=(4, 14))

        self.btn_capture = ctk.CTkButton(
            frm_right, text="Kết nối và học API", command=self._start_capture,
            width=138, height=32, fg_color="#ffffff", hover_color="#f8fafc",
            border_width=1, border_color="#e2e8f0",
            text_color="#0f172a", font=("Segoe UI", 10, "bold"), corner_radius=8,
        )
        self.btn_capture.pack(side="left", padx=3)

        self.btn_done_capture = ctk.CTkButton(
            frm_right, text="Xong", command=self._stop_capture,
            width=66, height=32, fg_color="#dcfce7", hover_color="#bbf7d0",
            border_width=1, border_color="#bbf7d0",
            text_color="#15803d", font=("Segoe UI", 10, "bold"), corner_radius=8, state="disabled",
        )
        self.btn_done_capture.pack(side="left", padx=3)

        self.btn_settings = ctk.CTkButton(
            frm_right, text="Cài đặt", command=self._open_settings_dialog,
            width=76, height=32, fg_color="#ffffff", hover_color="#f8fafc",
            border_width=1, border_color="#e2e8f0",
            text_color="#0f172a", font=("Segoe UI", 10, "bold"), corner_radius=8,
        )
        self.btn_settings.pack(side="left", padx=(3, 0))

        # ── Hidden compatibility widgets (giữ nguyên 100% logic & test mà không làm rối mặt tiền) ──
        self._frm_tech_hidden = ctk.CTkFrame(card_top)
        self.cmb_task = ctk.CTkOptionMenu(
            self._frm_tech_hidden,
            values=["Arriving", "QC-Judge-Receive", "QC-Judge-Receive (Damage)"],
            command=self._on_task_change,
        )
        self.cmb_task.set("Arriving")
        self.cmb_status = ctk.CTkOptionMenu(self._frm_tech_hidden, values=["Good", "Damage"])
        self.cmb_status.set("Good")
        self.sw_fake = ctk.CTkSwitch(self._frm_tech_hidden, text="Fake API (Demo)", command=self._toggle_fake_mode)
        if self.is_fake_mode:
            self.sw_fake.select()
        else:
            self.sw_fake.deselect()
        self.lbl_mode = ctk.CTkLabel(self._frm_tech_hidden, text="Chế độ: —")
        self.pattern_labels: dict = {}
        for name in REQUIRED_PATTERNS:
            self.pattern_labels[name] = ctk.CTkLabel(self._frm_tech_hidden, text=f"[ ] {name}")

        self._update_nav_pills("ARRIVING")

    def _open_settings_dialog(self):
        """Mở hộp thoại Cài đặt Kỹ thuật (Fake API, Turbo Workers, API Patterns)."""
        dlg = ctk.CTkToplevel(self.root)
        dlg.title("⚙️ Cài đặt Kỹ thuật & Turbo 3-Wave")
        dlg.geometry("520x420")
        dlg.transient(self.root)
        dlg.lift()
        dlg.focus_force()

        ctk.CTkLabel(dlg, text="⚙️ CẤU HÌNH HỆ THỐNG & TURBO", font=("Segoe UI", 13, "bold"), text_color="#0f172a").pack(anchor="w", padx=16, pady=(14, 8))

        # 1. Fake API Demo
        card_demo = ctk.CTkFrame(dlg, fg_color="#f8fafc", corner_radius=8, border_width=1, border_color="#e2e8f0")
        card_demo.pack(fill="x", padx=16, pady=(0, 10))
        sw_dlg_fake = ctk.CTkSwitch(
            card_demo, text="Bật Fake API (Chế độ Demo test không cần mạng WMS)",
            font=("Segoe UI", 11, "bold"), progress_color="#2563eb",
        )
        if self.is_fake_mode:
            sw_dlg_fake.select()
        else:
            sw_dlg_fake.deselect()

        def _toggle_from_dlg():
            if bool(sw_dlg_fake.get()):
                self.sw_fake.select()
            else:
                self.sw_fake.deselect()
            self._toggle_fake_mode()

        sw_dlg_fake.configure(command=_toggle_from_dlg)
        sw_dlg_fake.pack(anchor="w", padx=12, pady=10)

        # 2. Turbo Workers
        card_turbo = ctk.CTkFrame(dlg, fg_color="#f8fafc", corner_radius=8, border_width=1, border_color="#e2e8f0")
        card_turbo.pack(fill="x", padx=16, pady=(0, 10))
        ctk.CTkLabel(card_turbo, text="⚡ Số luồng song song (Turbo 3-Wave):", font=("Segoe UI", 11, "bold"), text_color="#1e293b").pack(anchor="w", padx=12, pady=(8, 4))
        frm_w = ctk.CTkFrame(card_turbo, fg_color="transparent")
        frm_w.pack(fill="x", padx=12, pady=(0, 10))

        def _mk_spin(lbl_txt, src_attr, default_v):
            ctk.CTkLabel(frm_w, text=lbl_txt, font=("Segoe UI", 10, "bold")).pack(side="left", padx=(0, 4))
            e = ctk.CTkEntry(frm_w, width=48, height=28, justify="center", font=("Arial", 11, "bold"))
            cur = getattr(self, src_attr, None)
            e.insert(0, cur.get().strip() if cur else str(default_v))
            e.pack(side="left", padx=(0, 14))
            return e

        e_qc = _mk_spin("QC:", "ent_qc_w", TURBO_QC_WORKERS)
        e_jd = _mk_spin("Judge:", "ent_judge_w", TURBO_JUDGE_WORKERS)
        e_rc = _mk_spin("Receive:", "ent_rcv_w", TURBO_RECEIVE_WORKERS)

        # 3. API Patterns status
        card_api = ctk.CTkFrame(dlg, fg_color="#f8fafc", corner_radius=8, border_width=1, border_color="#e2e8f0")
        card_api.pack(fill="x", padx=16, pady=(0, 10))
        ctk.CTkLabel(card_api, text=f"📡 Trạng thái API Patterns ({self.lbl_mode.cget('text')}):", font=("Segoe UI", 11, "bold"), text_color="#1e293b").pack(anchor="w", padx=12, pady=(8, 4))
        frm_pats = ctk.CTkFrame(card_api, fg_color="transparent")
        frm_pats.pack(fill="x", padx=12, pady=(0, 10))
        for idx, name in enumerate(REQUIRED_PATTERNS):
            ok_p = self.is_fake_mode or (name in self.api_patterns)
            ctk.CTkLabel(
                frm_pats, text=f"{'✓' if ok_p else '○'} {name}",
                font=("Consolas", 10, "bold"),
                text_color="#059669" if ok_p else "#94a3b8",
            ).grid(row=idx // 3, column=idx % 3, sticky="w", padx=(0, 18), pady=3)

        def _save_and_close():
            for src_attr, dlg_e in [("ent_qc_w", e_qc), ("ent_judge_w", e_jd), ("ent_rcv_w", e_rc)]:
                w_target = getattr(self, src_attr, None)
                if w_target is not None:
                    w_target.delete(0, tk.END)
                    w_target.insert(0, dlg_e.get().strip())
            self._save_config()
            dlg.destroy()

        frm_b = ctk.CTkFrame(dlg, fg_color="transparent")
        frm_b.pack(fill="x", padx=16, pady=(4, 12))
        ctk.CTkButton(frm_b, text="💾 Lưu & Đóng", width=130, height=34, fg_color="#2563eb", hover_color="#1d4ed8", font=("Segoe UI", 11, "bold"), command=_save_and_close).pack(side="right")

    def _toggle_fake_mode(self):
        self.is_fake_mode = bool(self.sw_fake.get())
        if self.is_fake_mode:
            self._log("[CHẾ ĐỘ] Đã BẬT Fake API (Demo). Bạn có thể test scan và chạy WMS mà không cần đăng nhập!")
        else:
            self._log("[CHẾ ĐỘ] Đã TẮT Fake API. Hệ thống sẽ sử dụng Live Session WMS thực tế.")
        self._update_session_status()
        if hasattr(self, "_retry_missing_onhand_lookups"):
            self._retry_missing_onhand_lookups()

    # =========================================================================
    # CAPTURE / LEARN MODE
    # =========================================================================
    def _update_session_status(self):
        if getattr(self, "is_fake_mode", False):
            if hasattr(self, "frm_sess"):
                self.frm_sess.configure(fg_color="#eff6ff", border_color="#bfdbfe")
            self.lbl_session.configure(
                text="● [DEMO] Sẵn sàng test",
                text_color="#2563eb")
            self.lbl_mode.configure(text="Chế độ: 🧪 Giả lập WMS API", text_color="#2563eb")
            for name, lbl in self.pattern_labels.items():
                lbl.configure(text=f"[✓] {name} (Demo)", text_color="#2563eb")
            return

        if self._has_valid_session():
            age_h = (time.time() - self.session_ts) / 3600
            if hasattr(self, "frm_sess"):
                self.frm_sess.configure(fg_color="#ecfdf5", border_color="#bbf7d0")
            self.lbl_session.configure(
                text=f"● Session hợp lệ · {age_h:.1f}h",
                text_color="#16a34a")
            self.lbl_mode.configure(text="Chế độ: ⚡ API (Tốc độ cao)", text_color="#059669")
        elif self.api_patterns:
            if hasattr(self, "frm_sess"):
                self.frm_sess.configure(fg_color="#fef2f2", border_color="#fecaca")
            self.lbl_session.configure(text="● Session hết hạn – cần học lại", text_color="#dc2626")
            self.lbl_mode.configure(text="Chế độ: ⚠️ Cần kết nối lại", text_color="#d97706")
        else:
            if hasattr(self, "frm_sess"):
                self.frm_sess.configure(fg_color="#fef2f2", border_color="#fecaca")
            self.lbl_session.configure(text="● Chưa có session – bấm Kết nối", text_color="#dc2626")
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
                if hasattr(self, "_lookup_onhand_locations_async"):
                    self._lookup_onhand_locations_async(trk, merged_items, selected_wh)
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
                if hasattr(self, "_retry_missing_onhand_lookups"):
                    self._retry_missing_onhand_lookups()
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
        if hasattr(self, "_retry_missing_onhand_lookups"):
            self._retry_missing_onhand_lookups()

    # =========================================================================
    # SOUND & ALERT (CustomTkinter Rounded Banners)
    # =========================================================================
    def _alert(self, text: str, level: str = "SUCCESS"):
        _map = {
            "SUCCESS": ("#bbf7d0", "#166534", "✓", 12),
            "ERROR":   ("#dc2626", "#ffffff", "❌ LỖI:", 14),
            "WARN":    ("#fef08a", "#713f12", "⚠️ CẢNH BÁO:", 13),
            "NODATA":  ("#fef08a", "#713f12", "⚠️ KHÔNG CÓ DATA:", 13),
            "COMBO":   ("#ffedd5", "#c2410c", "★ COMBO:", 13),
            "INFO":    ("#eff6ff", "#1d4ed8", "ⓘ", 12),
        }
        bg, fg, icon, fsize = _map.get(level, _map["INFO"])
        self.lbl_alert.configure(
            text=f"  {icon}  {text}",
            fg_color=bg,
            text_color=fg,
            font=("Segoe UI", fsize, "bold"),
        )
        if level == "ERROR":
            SoundService.beep_error()
        elif level in ("WARN", "NODATA"):
            SoundService.beep_error()
        elif level == "SUCCESS":
            SoundService.beep_success()

    def _arriving_alert(self, text: str, level: str = "SUCCESS"):
        _map = {
            "SUCCESS": ("#bbf7d0", "#166534", "✓", 12),
            "ERROR":   ("#dc2626", "#ffffff", "❌ LỖI:", 14),
            "WARN":    ("#fef08a", "#713f12", "⚠️ CẢNH BÁO:", 13),
            "NODATA":  ("#fef08a", "#713f12", "⚠️ KHÔNG CÓ DATA:", 13),
            "INFO":    ("#eff6ff", "#1d4ed8", "ⓘ", 12),
        }
        bg, fg, icon, fsize = _map.get(level, _map["INFO"])
        self.arr_alert.configure(
            text=f"  {icon}  {text}",
            fg_color=bg,
            text_color=fg,
            font=("Segoe UI", fsize, "bold"),
        )

    # =========================================================================
    # LOGGING (Thread-safe qua UI Event Queue)
    # =========================================================================
    def _log_on_main(self, text: str):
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

    def _log(self, text: str):
        if threading.current_thread() is threading.main_thread():
            self._log_on_main(text)
        elif hasattr(self, "_ui_event_queue"):
            self._ui_event_queue.put({"type": "log", "message": text})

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
    def _serialize_batch_states_for_cache(self):
        out = []
        for s in getattr(self, "_batch_states", []):
            out.append({
                "batch_num": s.get("batch_num", 1),
                "box_id": s.get("box_id", ""),
                "fallback_box_id": s.get("fallback_box_id", ""),
                "wh_code": s.get("wh_code", "VNDL"),
                "is_box_locked": bool(s.get("is_box_locked", False)),
                "quality_mode": s.get("quality_mode", "GOOD"),
                "damage_type": int(s.get("damage_type", 6) or 6),
                "damage_degree": int(s.get("damage_degree", 1) or 1),
                "remark": s.get("remark", ""),
                "order_rows": list(s.get("order_rows", [])),
                "scanned_trackings": list(s.get("scanned_trackings", set())),
                "error_trackings": list(s.get("error_trackings", set())),
                "current_tracking": s.get("current_tracking", ""),
                "_row_counter": int(s.get("_row_counter", 0) or 0),
                "order_checkpoints": s.get("order_checkpoints", {}),
            })
        return out

    def _build_save_snapshot(self) -> dict:
        if hasattr(self, "_save_active_batch_state"):
            self._save_active_batch_state()
        return {
            "arriving_rows": list(getattr(self, "arriving_rows", [])),
            "arriving_scanned": set(getattr(self, "arriving_scanned", set())),
            "order_rows": list(getattr(self, "order_rows", [])),
            "scanned_trackings": set(getattr(self, "scanned_trackings", set())),
            "error_trackings": set(getattr(self, "error_trackings", set())),
            "tracking_to_asn": dict(getattr(self, "tracking_to_asn", {})),
            "tracking_to_task_id": dict(getattr(self, "tracking_to_task_id", {})),
            "tracking_to_wh": dict(getattr(self, "tracking_to_wh", {})),
            "expected_data": dict(getattr(self, "expected_data", {})),
            "upc_map": dict(getattr(self, "upc_map", {})),
            "alias_to_tracking": dict(getattr(self, "alias_to_tracking", {})),
            "current_tracking": getattr(self, "current_tracking", ""),
            "batch_states": self._serialize_batch_states_for_cache(),
            "active_batch": getattr(self, "_active_batch", 0),
            "box_id": self.ent_box.get().strip() if hasattr(self, "ent_box") else "",
            "fallback_box_id": self.ent_fallback_box.get().strip() if hasattr(self, "ent_fallback_box") else "",
            "wh_code": self.cmb_wh.get() if hasattr(self, "cmb_wh") else "",
        }

    def _flush_save_snapshot(self, snap: dict):
        lock = getattr(self, "_save_io_lock", None)
        if lock is not None:
            with lock:
                self.state_mgr.save_all(**snap)
        else:
            self.state_mgr.save_all(**snap)

    def _schedule_auto_save(self, delay_ms: int = 180):
        """Lưu cache bất đồng bộ (debounce + background thread) để quét mã không bị khựng UI."""
        try:
            if not hasattr(self, "state_mgr"):
                return
            deb_id = getattr(self, "_save_debounce_id", None)
            if deb_id is not None:
                try:
                    self.root.after_cancel(deb_id)
                except Exception:
                    pass

            def _run_debounced():
                self._save_debounce_id = None
                try:
                    snap = self._build_save_snapshot()
                    threading.Thread(target=self._flush_save_snapshot, args=(snap,), daemon=True).start()
                except Exception as e:
                    print(f"[AutoSave Async Error]: {e}")

            self._save_debounce_id = self.root.after(delay_ms, _run_debounced)
        except Exception as e:
            print(f"[AutoSave Schedule Error]: {e}")

    def _auto_save_state(self, immediate: bool = True):
        try:
            if not hasattr(self, "state_mgr"):
                return
            if not immediate:
                self._schedule_auto_save()
                return
            deb_id = getattr(self, "_save_debounce_id", None)
            if deb_id is not None:
                try:
                    self.root.after_cancel(deb_id)
                except Exception:
                    pass
                self._save_debounce_id = None
            snap = self._build_save_snapshot()
            self._flush_save_snapshot(snap)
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
            saved_batches = cache.get("batch_states", [])
            if not arr_rows and not qc_rows and not saved_batches:
                return

            if arr_rows and hasattr(self, "_refresh_arriving_table"):
                self.arriving_rows = arr_rows
                self.arriving_scanned = set(cache.get("arriving_scanned", set()))
                self._refresh_arriving_table()

            self.tracking_to_asn = cache.get("tracking_to_asn", {}) or {}
            self.tracking_to_task_id = cache.get("tracking_to_task_id", {}) or {}
            self.tracking_to_wh = cache.get("tracking_to_wh", {}) or {}
            self.expected_data = cache.get("expected_data", {}) or {}
            self.upc_map = cache.get("upc_map", {}) or {}
            self.alias_to_tracking = cache.get("alias_to_tracking", {}) or {}

            if saved_batches and hasattr(self, "_batch_states") and self._batch_states:
                first_b = saved_batches[0]
                s0 = self._batch_states[0]
                s0["order_rows"][:] = first_b.get("order_rows", [])
                s0["scanned_trackings"].clear()
                s0["scanned_trackings"].update(first_b.get("scanned_trackings", []))
                s0["error_trackings"].clear()
                s0["error_trackings"].update(first_b.get("error_trackings", []))
                s0["box_id"] = first_b.get("box_id", "")
                s0["fallback_box_id"] = first_b.get("fallback_box_id", "")
                s0["wh_code"] = first_b.get("wh_code", "VNDL")
                s0["quality_mode"] = first_b.get("quality_mode", "GOOD")
                s0["damage_type"] = int(first_b.get("damage_type", 6) or 6)
                s0["damage_degree"] = int(first_b.get("damage_degree", 1) or 1)
                s0["remark"] = first_b.get("remark", "")
                s0["order_checkpoints"] = first_b.get("order_checkpoints", {}) or {}
                for sb in saved_batches[1:]:
                    b_num = int(sb.get("batch_num", self.current_batch_num + 1))
                    self.current_batch_num = max(self.current_batch_num, b_num)
                    self._add_batch_tab(b_num, quality_mode=sb.get("quality_mode", "GOOD"))
                    st = self._batch_states[-1]
                    st["order_rows"][:] = sb.get("order_rows", [])
                    st["scanned_trackings"].update(sb.get("scanned_trackings", []))
                    st["error_trackings"].update(sb.get("error_trackings", []))
                    st["box_id"] = sb.get("box_id", "")
                    st["fallback_box_id"] = sb.get("fallback_box_id", "")
                    st["wh_code"] = sb.get("wh_code", "VNDL")
                    st["quality_mode"] = sb.get("quality_mode", "GOOD")
                    st["damage_type"] = int(sb.get("damage_type", 6) or 6)
                    st["damage_degree"] = int(sb.get("damage_degree", 1) or 1)
                    st["remark"] = sb.get("remark", "")
                    st["order_checkpoints"] = sb.get("order_checkpoints", {}) or {}
                act_idx = min(int(cache.get("active_batch", 0) or 0), len(self._batch_states) - 1)
                self._restore_batch_state(act_idx)
                try:
                    self.batch_notebook.select(act_idx)
                except Exception:
                    pass
                for i in range(len(self._batch_states)):
                    self._refresh_batch_table(i)
            elif qc_rows and hasattr(self, "_refresh_table"):
                self.order_rows[:] = qc_rows
                self.scanned_trackings.update(cache.get("scanned_trackings", set()))
                self.error_trackings.update(cache.get("error_trackings", set()))
                self.current_tracking = cache.get("current_tracking", "")
                self._refresh_table()

            saved_t = cache.get("updated_at", "")
            msg = f"💾 [BẢO VỆ DỮ LIỆU] Đã khôi phục an toàn {len(arr_rows)} đơn Arrive và {len(qc_rows)} dòng QC từ phiên trước ({saved_t})."
            self._log(msg)
            if hasattr(self, "_alert"):
                self._alert("💾 Đã tự động khôi phục dữ liệu phiên trước!", "SUCCESS")
        except Exception as e:
            print(f"[Restore Error Tkinter]: {e}")
