# =============================================================================
# TAB 1: ARRIVING UI & LOGIC – Shopee WMS Smart RPA v4
# =============================================================================

import os
import time
import datetime
import platform
import threading
import tkinter as tk
from tkinter import ttk, messagebox, filedialog
import customtkinter as ctk

from config.settings import pd
from core.sound_service import SoundService
from core.wms_api_client import WMSApiClient


def build_arriving_export_rows(arriving_rows: list):
    """Tách danh sách Arriving thành 2 cột riêng biệt (Đơn VNDL, Đơn VNDB) và bảng chi tiết đầy đủ."""
    vndl_list = [r for r in arriving_rows if str(r.get("whs", "")).strip().upper() == "VNDL"]
    vndb_list = [r for r in arriving_rows if str(r.get("whs", "")).strip().upper() == "VNDB"]
    other_list = [r for r in arriving_rows if str(r.get("whs", "")).strip().upper() not in ("VNDL", "VNDB")]

    max_len = max(len(vndl_list), len(vndb_list), len(other_list), 1)
    rows = []
    for i in range(max_len):
        dl = vndl_list[i] if i < len(vndl_list) else {}
        db = vndb_list[i] if i < len(vndb_list) else {}
        row = {
            "STT": i + 1,
            "Đơn VNDL": dl.get("tracking", ""),
            "Trạng thái VNDL": dl.get("status", ""),
            "Đơn VNDB": db.get("tracking", ""),
            "Trạng thái VNDB": db.get("status", ""),
        }
        if other_list:
            ot = other_list[i] if i < len(other_list) else {}
            row["Đơn Khác / Chưa rõ"] = ot.get("tracking", "")
            row["Kho Khác"] = ot.get("whs", "")
        rows.append(row)

    detail_rows = [{
        "STT": idx + 1,
        "Kho (WH)": r.get("whs", ""),
        "Đơn vị vận chuyển": r.get("carrier", ""),
        "LM Tracking Number": r.get("tracking", ""),
        "Trạng thái hàng": r.get("cond", ""),
        "Trạng thái WMS": r.get("status", ""),
    } for idx, r in enumerate(arriving_rows)]
    return rows, detail_rows


class ArrivingTabMixin:
    # ─────────────────────────────────────────────────────────────
    # TAB 1: ARRIVING (CustomTkinter UI)
    # ─────────────────────────────────────────────────────────────
    def _build_arriving_tab(self, parent):
        parent.columnconfigure(0, weight=1)
        parent.rowconfigure(0, weight=0)   # scan bar
        parent.rowconfigure(1, weight=0)   # alert + stats
        parent.rowconfigure(2, weight=1)   # table
        parent.rowconfigure(3, weight=0)   # buttons
        parent.rowconfigure(4, weight=0)   # log

        # ── Scan bar ─────────────────────────────────────────────
        frm_scan = ctk.CTkFrame(parent, fg_color="#ffffff", corner_radius=10, border_width=1, border_color="#e2e8f0")
        frm_scan.grid(row=0, column=0, sticky="ew", pady=(0, 8))
        frm_scan.columnconfigure(1, weight=1)

        ctk.CTkLabel(frm_scan, text="⌕  BẮN MÃ TẠI ĐÂY:",
                     font=("Segoe UI", 13, "bold"), text_color="#1e293b").grid(row=0, column=0, sticky="w", padx=(16, 10), pady=10)
        self.ent_arr_scan = ctk.CTkEntry(frm_scan, font=("Segoe UI", 16, "bold"),
                                         height=44, corner_radius=6, border_width=1, border_color="#3b82f6",
                                         fg_color="#ffffff", text_color="#0f172a")
        self.ent_arr_scan.grid(row=0, column=1, sticky="ew", padx=(0, 16), pady=10)
        self.ent_arr_scan.focus()
        self.ent_arr_scan.bind("<Return>", self._on_arriving_scan)

        # ── Alert bar ────────────────────────────────────────────
        frm_alert_row = ctk.CTkFrame(parent, fg_color="transparent")
        frm_alert_row.grid(row=1, column=0, sticky="ew", pady=(0, 8))
        frm_alert_row.columnconfigure(0, weight=1)

        self.arr_alert = ctk.CTkLabel(frm_alert_row,
                                      text="  [HƯỚNG DẪN] Chọn 3PL bên trên rồi bắt đầu quét mã vận đơn!",
                                      font=("Segoe UI", 12, "bold"),
                                      fg_color="#e0f2fe", text_color="#0369a1",
                                      corner_radius=8, anchor="w", height=44, padx=14)
        self.arr_alert.grid(row=0, column=0, sticky="ew", padx=(0, 8))

        self.arr_lbl_total = ctk.CTkLabel(frm_alert_row,
                                          text="Tổng: 0  |  SPX: 0  |  GHN: 0  |  WH: 0",
                                          font=("Segoe UI", 11, "bold"), text_color="#2563eb",
                                          fg_color="#ffffff", corner_radius=8, height=38, padx=14)
        self.arr_lbl_total.grid(row=0, column=1, sticky="e")

        # ── Arriving Table ───────────────────────────────────────
        card_tbl = ctk.CTkFrame(parent, corner_radius=10, fg_color="#ffffff", border_width=1, border_color="#e2e8f0")
        card_tbl.grid(row=2, column=0, sticky="nsew", pady=(0, 8))
        card_tbl.columnconfigure(0, weight=1)
        card_tbl.rowconfigure(1, weight=1)

        ctk.CTkLabel(card_tbl, text="DANH SÁCH ĐƠN ARRIVING", font=("Segoe UI", 11, "bold"),
                     text_color="#1e293b").grid(row=0, column=0, sticky="w", padx=16, pady=(10, 6))

        frm_tree_container = tk.Frame(card_tbl, bg="#ffffff")
        frm_tree_container.grid(row=1, column=0, sticky="nsew", padx=12, pady=(0, 10))
        frm_tree_container.columnconfigure(0, weight=1)
        frm_tree_container.rowconfigure(0, weight=1)

        arr_cols = ("stt", "whs", "carrier", "tracking", "wms_status", "action")
        self.arr_tree = ttk.Treeview(frm_tree_container, columns=arr_cols, show="headings", selectmode="none")
        _arr_col_defs = [
            ("stt",        "STT",                    55,  "center"),
            ("whs",        "WHs",                   110,  "center"),
            ("carrier",    "Đơn vị vận chuyển",     180,  "center"),
            ("tracking",   "LM Tracking Number",    420,  "w"),
            ("wms_status", "Trạng thái WMS",        180,  "center"),
            ("action",     "Thao tác",               90,  "center"),
        ]
        for cid, heading, width, anchor in _arr_col_defs:
            self.arr_tree.heading(cid, text=heading)
            self.arr_tree.column(cid, width=width, anchor=anchor, minwidth=width)

        arr_vsb = ttk.Scrollbar(frm_tree_container, orient="vertical", command=self.arr_tree.yview)
        arr_hsb = ttk.Scrollbar(frm_tree_container, orient="horizontal", command=self.arr_tree.xview)
        self.arr_tree.configure(yscrollcommand=arr_vsb.set, xscrollcommand=arr_hsb.set)
        arr_vsb.grid(row=0, column=1, sticky="ns")
        arr_hsb.grid(row=1, column=0, sticky="ew")
        self.arr_tree.grid(row=0, column=0, sticky="nsew")

        font_family = "Segoe UI" if platform.system() == "Windows" else ".AppleSystemUIFont"
        self.arr_tree.tag_configure("arr_ok",      background="#16a34a", foreground="#ffffff", font=(font_family, 11, "bold"))
        self.arr_tree.tag_configure("arr_err",     background="#ef4444", foreground="#ffffff", font=(font_family, 11, "bold"))
        self.arr_tree.tag_configure("arr_nodata",  background="#facc15", foreground="#422006", font=(font_family, 11, "bold"))
        self.arr_tree.tag_configure("arr_pending", background="#60a5fa", foreground="#0f172a", font=(font_family, 11, "bold"))

        self.arr_tree.bind("<Button-1>", self._arr_tree_click)
        self.arr_tree.bind("<MouseWheel>",
            lambda e: self.arr_tree.yview_scroll(int(-1*(e.delta/120)), "units"))

        # ── Buttons ──────────────────────────────────────────────
        frm_btns = ctk.CTkFrame(parent, fg_color="transparent")
        frm_btns.grid(row=3, column=0, sticky="ew", pady=(0, 8))

        self.btn_arr_clear = ctk.CTkButton(frm_btns, text="✕  XÓA TẤT CẢ",
                                           command=self._clear_arriving_rows,
                                           width=150, fg_color="#ef4444", hover_color="#dc2626",
                                           font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.btn_arr_clear.pack(side="left", padx=4)

        self.btn_arr_export = ctk.CTkButton(frm_btns, text="↓  XUẤT EXCEL",
                                            command=self._export_arriving_excel,
                                            width=150, fg_color="#0284c7", hover_color="#0369a1",
                                            font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.btn_arr_export.pack(side="left", padx=4)

        self.btn_arr_import = ctk.CTkButton(frm_btns, text="📋  IMPORT LIST",
                                            command=self._open_arriving_import_dialog,
                                            width=155, fg_color="#16a34a", hover_color="#15803d",
                                            font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.btn_arr_import.pack(side="left", padx=4)

        self.btn_arr_upload = ctk.CTkButton(frm_btns, text="↑  UPLOAD FILE",
                                            command=self._upload_arriving_file,
                                            width=155, fg_color="#ee4d2d", hover_color="#d73211",
                                            font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.btn_arr_upload.pack(side="left", padx=4)

        self.btn_arr_stop = ctk.CTkButton(frm_btns, text="■  DỪNG",
                                          command=self._stop_arriving_wms,
                                          width=110, fg_color="#94a3b8", hover_color="#64748b",
                                          font=("Segoe UI", 11, "bold"), corner_radius=6,
                                          state="disabled")
        self.btn_arr_stop.pack(side="right", padx=4)

        self.btn_arr_run = ctk.CTkButton(frm_btns, text="▶  RUN WMS (ARRIVING)",
                                         command=self._start_arriving_wms,
                                         width=230, fg_color="#2563eb", hover_color="#1d4ed8",
                                         font=("Segoe UI", 11, "bold"), corner_radius=6)
        self.btn_arr_run.pack(side="right", padx=4)

        # ── Arriving Log ─────────────────────────────────────────
        card_log = ctk.CTkFrame(parent, corner_radius=10, fg_color="#ffffff", border_width=1, border_color="#e2e8f0")
        card_log.grid(row=4, column=0, sticky="ew")

        ctk.CTkLabel(card_log, text="NHẬT KÝ ARRIVING", font=("Segoe UI", 10, "bold"),
                     text_color="#64748b").pack(anchor="w", padx=14, pady=(6, 2))

        self.arr_log_txt = ctk.CTkTextbox(card_log, height=65, corner_radius=6,
                                          font=("Consolas", 10), fg_color="#0f172a", text_color="#38bdf8")
        self.arr_log_txt.pack(fill="x", padx=10, pady=(0, 8))

    # =========================================================================
    # TAB 1: ARRIVING METHODS
    # =========================================================================
    def _on_arriving_scan(self, event):
        raw_val = self.ent_arr_scan.get()
        self.ent_arr_scan.delete(0, tk.END)
        value = self._clean_code_str(raw_val) if hasattr(self, "_clean_code_str") else raw_val.strip()
        if not value:
            return

        now_m = time.monotonic()
        if (
            value == getattr(self, "_last_arr_scan_code", None)
            and (now_m - float(getattr(self, "_last_arr_scan_ts", 0.0))) < 0.35
        ):
            return
        self._last_arr_scan_code = value
        self._last_arr_scan_ts = now_m

        carrier = self.cmb_3pl.get()
        if carrier == "Chọn 3PL" or not carrier:
            self._arriving_alert("LỖI! Hãy chọn 3PL (Đơn vị vận chuyển) trước khi scan!", "ERROR")
            SoundService.beep_error()
            return

        if value in self.arriving_scanned:
            self._arriving_alert(f"MÃ TRÙNG!  {value}  đã được scan trước đó!", "ERROR")
            SoundService.beep_error()
            return

        whs = self.cmb_wh.get()
        status_cond = self.cmb_status.get()

        self.arriving_rows.append({
            "tracking": value,
            "whs":      whs,
            "carrier":  carrier,
            "status":   "Chờ Arrive",
            "cond":     status_cond
        })
        self.arriving_scanned.add(value)
        self._refresh_arriving_table()
        if hasattr(self, "_schedule_auto_save"):
            self._schedule_auto_save()
        elif hasattr(self, "_auto_save_state"):
            self._auto_save_state()
        self._arriving_alert(
            f"Đã ghi nhận {value} → {carrier} | Tổng: {len(self.arriving_rows)} đơn",
            "SUCCESS")

        SoundService.speak("Có")

    def _parse_tracking_list_text(self, raw_text: str) -> list:
        """Tách danh sách mã vận đơn từ văn bản dán (xuống dòng, dấu phẩy, chấm phẩy, tab, khoảng trắng)."""
        import re
        tokens = re.split(r"[\r\n,;\t\s]+", str(raw_text or "").strip())
        seen = set()
        out = []
        for tok in tokens:
            t = tok.strip()
            if not t or len(t) < 4:
                continue
            t_up = t.upper()
            if t_up in ("TRACKING", "LM", "STT", "MÃ", "MA", "ORDER"):
                continue
            if t not in seen:
                seen.add(t)
                out.append(t)
        return out

    def _extract_trackings_from_file(self, fpath: str) -> list:
        """Đọc danh sách mã vận đơn từ file Excel (.xlsx/.xls) hoặc CSV/TXT."""
        extracted = []
        ext = os.path.splitext(fpath)[1].lower()
        if ext in (".xlsx", ".xls") and pd is not None:
            df = pd.read_excel(fpath, dtype=str)
            if not df.empty:
                col_pick = None
                for c in df.columns:
                    cl = str(c).lower()
                    if any(k in cl for k in ("tracking", "vận đơn", "van don", "sheet", "order", "mã đơn", "ma don")):
                        col_pick = c
                        break
                if col_pick is None:
                    col_pick = df.columns[0]
                for v in df[col_pick].dropna().tolist():
                    extracted.extend(self._parse_tracking_list_text(str(v)))
        else:
            with open(fpath, "r", encoding="utf-8-sig", errors="ignore") as f:
                extracted = self._parse_tracking_list_text(f.read())
        return extracted

    def _bulk_add_arriving_trackings(self, codes: list, carrier: str, whs: str, cond: str):
        """Nạp hàng loạt mã vận đơn vào danh sách Arriving, lọc trùng và lưu cache tức thì."""
        if hasattr(self, "cmb_3pl") and carrier in ("SPX", "GHN", "WH"):
            self.cmb_3pl.set(carrier)
        added = 0
        skipped = 0
        for code in codes:
            if code in self.arriving_scanned:
                skipped += 1
                continue
            self.arriving_rows.append({
                "tracking": code,
                "whs": whs,
                "carrier": carrier,
                "status": "Chờ Arrive",
                "cond": cond,
            })
            self.arriving_scanned.add(code)
            added += 1

        self._refresh_arriving_table()
        if hasattr(self, "_auto_save_state"):
            self._auto_save_state()
        msg = f"Đã nạp {added} đơn → {carrier} (Kho {whs})"
        if skipped:
            msg += f" | Bỏ qua {skipped} mã trùng"
        self._arriving_alert(msg, "SUCCESS" if added else "INFO")
        self._append_arr_log(f"📋 {msg}")
        if added:
            SoundService.beep_success()
        return added, skipped

    def _upload_arriving_file(self):
        """Upload trực tiếp file Excel/CSV/TXT chứa hàng loạt mã vận đơn vào tab Arriving."""
        carrier = self.cmb_3pl.get() if hasattr(self, "cmb_3pl") else "SPX"
        if carrier not in ("SPX", "GHN", "WH"):
            carrier = "SPX"
        whs = self.cmb_wh.get() if hasattr(self, "cmb_wh") else "VNDL"
        if whs not in ("VNDL", "VNDB"):
            whs = "VNDL"
        cond = self.cmb_status.get() if hasattr(self, "cmb_status") else "Good"
        if cond not in ("Good", "Damage"):
            cond = "Good"

        fpath = filedialog.askopenfilename(
            parent=self.root,
            title="Upload file danh sách mã vận đơn (Arriving)",
            filetypes=[
                ("Excel / CSV / Text", "*.xlsx;*.xls;*.csv;*.txt"),
                ("Excel Files", "*.xlsx;*.xls"),
                ("Text / CSV Files", "*.txt;*.csv"),
                ("All Files", "*.*"),
            ],
        )
        if not fpath:
            return
        try:
            codes = self._extract_trackings_from_file(fpath)
        except Exception as exc:
            messagebox.showerror("Lỗi đọc file", f"Không thể đọc file:\n{exc}", parent=self.root)
            return
        if not codes:
            messagebox.showwarning("Trống", "Không tìm thấy mã vận đơn hợp lệ trong file!", parent=self.root)
            return
        added, skipped = self._bulk_add_arriving_trackings(codes, carrier, whs, cond)
        messagebox.showinfo(
            "Upload thành công",
            f"✅ Đã upload {added} mã vận đơn từ file:\n{os.path.basename(fpath)}\n"
            + (f"⏭️ Bỏ qua {skipped} mã trùng." if skipped else ""),
            parent=self.root,
        )

    def _open_arriving_import_dialog(self):
        """Mở hộp thoại Dán / Import danh sách mã vận đơn (từ Clipboard hoặc Excel/CSV/TXT) vào tab Arriving."""
        dlg = ctk.CTkToplevel(self.root)
        dlg.title("Import Danh Sách Mã Vận Đơn (Arriving)")
        dlg.geometry("560x470")
        dlg.transient(self.root)
        dlg.grab_set()
        dlg.configure(fg_color="#fff7f4")

        ctk.CTkLabel(
            dlg,
            text="📋 IMPORT DANH SÁCH MÃ VẬN ĐƠN VÀO ARRIVING",
            font=("Segoe UI", 13, "bold"),
            text_color="#ee4d2d",
        ).pack(anchor="w", padx=16, pady=(14, 4))

        ctk.CTkLabel(
            dlg,
            text="Dán trực tiếp danh sách mã (mỗi dòng 1 mã hoặc copy từ Excel), hoặc bấm chọn file Excel/CSV/TXT.",
            font=("Segoe UI", 10),
            text_color="#475569",
        ).pack(anchor="w", padx=16, pady=(0, 8))

        frm_opt = ctk.CTkFrame(dlg, fg_color="#ffffff", corner_radius=8, border_width=1, border_color="#fed7aa")
        frm_opt.pack(fill="x", padx=16, pady=(0, 8))

        cur_3pl = self.cmb_3pl.get() if hasattr(self, "cmb_3pl") else "SPX"
        if cur_3pl not in ("SPX", "GHN", "WH"):
            cur_3pl = "SPX"
        cur_wh = self.cmb_wh.get() if hasattr(self, "cmb_wh") else "VNDL"
        cur_cond = self.cmb_status.get() if hasattr(self, "cmb_status") else "Good"

        ctk.CTkLabel(frm_opt, text="3PL:", font=("Segoe UI", 10, "bold"), text_color="#334155").pack(side="left", padx=(10, 4), pady=8)
        cmb_imp_3pl = ctk.CTkComboBox(frm_opt, values=["SPX", "GHN", "WH"], width=90, state="readonly")
        cmb_imp_3pl.set(cur_3pl)
        cmb_imp_3pl.pack(side="left", padx=(0, 12), pady=8)

        ctk.CTkLabel(frm_opt, text="Kho:", font=("Segoe UI", 10, "bold"), text_color="#334155").pack(side="left", padx=(4, 4), pady=8)
        cmb_imp_wh = ctk.CTkComboBox(frm_opt, values=["VNDL", "VNDB"], width=90, state="readonly")
        cmb_imp_wh.set(cur_wh if cur_wh in ("VNDL", "VNDB") else "VNDL")
        cmb_imp_wh.pack(side="left", padx=(0, 12), pady=8)

        ctk.CTkLabel(frm_opt, text="Hàng:", font=("Segoe UI", 10, "bold"), text_color="#334155").pack(side="left", padx=(4, 4), pady=8)
        cmb_imp_cond = ctk.CTkComboBox(frm_opt, values=["Good", "Damage"], width=95, state="readonly")
        cmb_imp_cond.set(cur_cond if cur_cond in ("Good", "Damage") else "Good")
        cmb_imp_cond.pack(side="left", padx=(0, 10), pady=8)

        txt_box = ctk.CTkTextbox(dlg, font=("Consolas", 11), fg_color="#ffffff", text_color="#0f172a", border_width=1, border_color="#cbd5e1")
        txt_box.pack(fill="both", expand=True, padx=16, pady=(0, 10))
        txt_box.focus()

        def _load_from_file():
            fpath = filedialog.askopenfilename(
                parent=dlg,
                title="Chọn file danh sách mã vận đơn",
                filetypes=[
                    ("Excel / CSV / Text", "*.xlsx;*.xls;*.csv;*.txt"),
                    ("Excel Files", "*.xlsx;*.xls"),
                    ("Text / CSV Files", "*.txt;*.csv"),
                    ("All Files", "*.*"),
                ],
            )
            if not fpath:
                return
            try:
                extracted = self._extract_trackings_from_file(fpath)
            except Exception as exc:
                messagebox.showerror("Lỗi đọc file", f"Không thể đọc file:\n{exc}", parent=dlg)
                return

            if not extracted:
                messagebox.showwarning("Trống", "Không tìm thấy mã vận đơn hợp lệ trong file!", parent=dlg)
                return
            existing = txt_box.get("1.0", tk.END).strip()
            new_content = (existing + "\n" if existing else "") + "\n".join(extracted)
            txt_box.delete("1.0", tk.END)
            txt_box.insert("1.0", new_content)

        def _apply_import():
            raw = txt_box.get("1.0", tk.END)
            codes = self._parse_tracking_list_text(raw)
            if not codes:
                messagebox.showwarning("Chưa có dữ liệu", "Hãy dán hoặc chọn file chứa ít nhất 1 mã vận đơn!", parent=dlg)
                return
            self._bulk_add_arriving_trackings(codes, cmb_imp_3pl.get(), cmb_imp_wh.get(), cmb_imp_cond.get())
            dlg.destroy()

        frm_act = ctk.CTkFrame(dlg, fg_color="transparent")
        frm_act.pack(fill="x", padx=16, pady=(0, 14))
        ctk.CTkButton(frm_act, text="📂 Chọn file Excel / TXT", command=_load_from_file, width=170, fg_color="#0284c7", hover_color="#0369a1").pack(side="left")
        ctk.CTkButton(frm_act, text="Hủy", command=dlg.destroy, width=80, fg_color="#94a3b8", hover_color="#64748b").pack(side="right", padx=(6, 0))
        ctk.CTkButton(frm_act, text="✅ Nạp vào danh sách", command=_apply_import, width=170, fg_color="#ee4d2d", hover_color="#d73211", font=("Segoe UI", 11, "bold")).pack(side="right")

    def _refresh_arriving_table(self):
        for item in self.arr_tree.get_children():
            self.arr_tree.delete(item)

        spx_cnt = ghn_cnt = wh_cnt = 0

        for idx, row in enumerate(self.arriving_rows):
            carrier = row["carrier"]
            status  = row["status"]

            if carrier == "SPX":   spx_cnt += 1
            elif carrier == "GHN": ghn_cnt += 1
            elif carrier == "WH":  wh_cnt += 1

            st_l = status.lower()
            if "không tìm thấy" in st_l or "cannot find" in st_l or "không có data" in st_l or "nodata" in st_l:
                tag = "arr_nodata"
                action_text = "✕ Xóa"
            elif "ok" in st_l or "arrived" in st_l or "thành công" in st_l:
                tag = "arr_ok"
                action_text = "---"
            elif "lỗi" in st_l or "err" in st_l:
                tag = "arr_err"
                action_text = "✕ Xóa"
            else:
                tag = "arr_pending"
                action_text = "✕ Xóa"

            iid = f"a_{row['tracking']}"
            self.arr_tree.insert(
                "", tk.END, iid=iid,
                values=(idx + 1, row["whs"], carrier, row["tracking"], status, action_text),
                tags=(tag,)
            )

        total = len(self.arriving_rows)
        self.arr_lbl_total.configure(
            text=f"Tổng: {total}  |  SPX: {spx_cnt}  |  GHN: {ghn_cnt}  |  WH: {wh_cnt}")

    def _arr_tree_click(self, event):
        region = self.arr_tree.identify_region(event.x, event.y)
        col    = self.arr_tree.identify_column(event.x)
        if region == "cell" and col == "#6":
            iid = self.arr_tree.identify_row(event.y)
            if iid:
                self._delete_arriving_row(iid)

    def _delete_arriving_row(self, iid: str):
        tracking = iid[2:]
        target = next((r for r in self.arriving_rows if r["tracking"] == tracking), None)
        if target and "OK" in target["status"]:
            self._arriving_alert("Không thể xóa đơn đã xử lý hoàn tất!", "WARN")
            return

        if not messagebox.askyesno("Xác nhận xóa", f"Bạn có chắc chắn muốn xóa đơn {tracking} không?"):
            return

        self.arriving_rows = [r for r in self.arriving_rows if r["tracking"] != tracking]
        self.arriving_scanned.discard(tracking)
        self._refresh_arriving_table()
        if hasattr(self, "_auto_save_state"):
            self._auto_save_state()
        self._arriving_alert(f"Đã xóa đơn {tracking}. Sẵn sàng scan tiếp.", "SUCCESS")

    def _clear_arriving_rows(self):
        if not self.arriving_rows:
            return
        if not messagebox.askyesno("Xác nhận", "Xóa toàn bộ danh sách arriving để scan đợt mới?"):
            return
        self.arriving_rows = []
        self.arriving_scanned.clear()
        self._refresh_arriving_table()
        if hasattr(self, "_auto_save_state"):
            self._auto_save_state(immediate=True)
        self._arriving_alert("Đã xóa danh sách arriving!", "INFO")

    def _export_arriving_excel(self):
        if not self.arriving_rows:
            messagebox.showwarning("Thông báo", "Chưa có dữ liệu arriving để xuất!", parent=self.root)
            return

        default_name = f"arriving_report_{datetime.datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
        path = filedialog.asksaveasfilename(
            parent=self.root,
            title="Lưu báo cáo Arriving Excel",
            defaultextension=".xlsx",
            filetypes=[("Excel Files (*.xlsx)", "*.xlsx"), ("All Files (*.*)", "*.*")],
            initialfile=default_name
        )
        if not path:
            return

        rows, detail_rows = build_arriving_export_rows(self.arriving_rows)

        try:
            if pd is not None:
                df_split = pd.DataFrame(rows)
                df_detail = pd.DataFrame(detail_rows)
                with pd.ExcelWriter(path) as writer:
                    df_split.to_excel(writer, sheet_name="Tach_VNDL_VNDB", index=False)
                    df_detail.to_excel(writer, sheet_name="Chi_Tiet_Tat_Ca", index=False)
            else:
                raise ImportError("pandas/openpyxl is None")

            n_total = len(self.arriving_rows)
            self._arriving_alert(f"Đã xuất báo cáo: {os.path.basename(path)} ({n_total} đơn)", "SUCCESS")
            self._append_arr_log(f"📁 Xuất file báo cáo thành công: {path}")
            messagebox.showinfo("Thành công", f"✅ Đã xuất {n_total} đơn (tách riêng 2 cột VNDL & VNDB) ra file:\n\n{path}", parent=self.root)
        except PermissionError:
            err_msg = f"Không thể lưu file vì file đang được mở trong Excel!\nVui lòng đóng file Excel '{os.path.basename(path)}' rồi bấm xuất lại."
            self._arriving_alert(err_msg, "ERROR")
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
                self._arriving_alert(f"Đã xuất báo cáo CSV: {os.path.basename(csv_path)} ({len(rows)} đơn)", "SUCCESS")
                self._append_arr_log(f"📁 Xuất file báo cáo thành công (CSV): {csv_path}")
                messagebox.showinfo("Thành công", f"✅ Đã xuất {len(rows)} đơn ra file CSV:\n\n{csv_path}", parent=self.root)
            except Exception as e2:
                err_msg = f"Lỗi khi xuất file Excel: {e}"
                self._arriving_alert(err_msg, "ERROR")
                self._append_arr_log(f"❌ {err_msg}")
                messagebox.showerror("Lỗi xuất Excel", err_msg, parent=self.root)

    def _load_demo_arriving(self):
        carrier = self.cmb_3pl.get()
        if carrier == "Chọn 3PL" or not carrier:
            carrier = "SPX"
            self.cmb_3pl.set("SPX")

        whs = self.cmb_wh.get()
        status_cond = self.cmb_status.get()

        demo_orders = [
            {"tracking": "SPXVN0345678901A", "whs": whs, "carrier": "SPX", "status": "Chờ Arrive", "cond": status_cond},
            {"tracking": "SPXVN0987654321B", "whs": whs, "carrier": "SPX", "status": "Chờ Arrive", "cond": status_cond},
            {"tracking": "GHNVN0112233445C", "whs": whs, "carrier": "GHN", "status": "Chờ Arrive", "cond": status_cond},
        ]
        added = 0
        for d in demo_orders:
            if d["tracking"] not in self.arriving_scanned:
                self.arriving_rows.append(d)
                self.arriving_scanned.add(d["tracking"])
                added += 1

        self._refresh_arriving_table()
        self._arriving_alert(f"Đã nạp {added} đơn mẫu Arriving! Bấm '▶ RUN WMS (ARRIVING)' để chạy thử.", "SUCCESS")
        SoundService.beep_success()

    def _start_arriving_wms(self):
        if not self.arriving_rows:
            messagebox.showwarning("Thông báo", "Chưa có đơn nào để Arrive!")
            return
        if not self._has_valid_session():
            ans = messagebox.askyesno(
                "Chưa có Session Shopee WMS",
                "Tool chưa có Session đăng nhập Shopee WMS (hoặc Session đã hết hạn).\n\n"
                "👉 Bạn có muốn mở Chrome để ĐĂNG NHẬP & KẾT NỐI ngay bây giờ không?\n\n"
                "• Chọn 'Yes' để mở Chrome kết nối tự động.\n"
                "• Chọn 'No' nếu bạn muốn bật công tắc 'Fake API (Demo)' để chạy thử nghiệm."
            )
            if ans:
                self._start_capture()
            return

        self.btn_arr_run.configure(state="disabled", text="⏳  Đang arrive...")
        self.btn_arr_stop.configure(state="normal")
        self.is_stopped = False
        self._clear_arr_log()
        threading.Thread(target=self._run_arriving_wms, daemon=True).start()

    def _stop_arriving_wms(self):
        self.is_stopped = True
        self._append_arr_log("🛑 Đã gửi lệnh dừng Arriving...")
        self.btn_arr_stop.configure(state="disabled")

    def _run_arriving_wms(self):
        log = self._append_arr_log
        try:
            client = WMSApiClient(
                cookies=self.session_cookies,
                csrf=self.session_csrf,
                patterns=self.api_patterns,
                wh_code=self.cmb_wh.get(),
                is_fake=self.is_fake_mode,
            )
            total = len(self.arriving_rows)
            ok = fail = 0
            log(f"Bắt đầu arrive {total} đơn... (WHs: {self.cmb_wh.get()})")

            for idx, row in enumerate(self.arriving_rows):
                if self.is_stopped:
                    log("\nĐã dừng theo yêu cầu!")
                    break
                tracking = row["tracking"]
                cond = row.get("cond", "Good")
                try:
                    resp = client.arriving(tracking, cond=cond)
                    self.session_csrf = client.csrf
                    if isinstance(resp, dict) and resp.get("detected_wh"):
                        self.arriving_rows[idx]["whs"] = resp["detected_wh"]
                    if client.is_ok(resp):
                        self.arriving_rows[idx]["status"] = "Arrived (OK) ✓"
                        ok += 1
                        log(f"  [✓] [{idx+1}/{total}] {tracking}: Arrive thành công")
                        self.root.after(0, lambda t=tracking, o=ok, tot=total: self._arriving_alert(
                            f"Arrive thành công: {t} ({o}/{tot} đơn hoàn tất)", "SUCCESS"))
                    else:
                        msg = str(resp.get("message", "unknown"))
                        msg_low = msg.lower()
                        clean_msg = msg.replace("GRPC ERROR:", "").strip()
                        if "cannot find any inbound orders" in msg_low or "no related ri" in msg_low or "doesn't exist" in msg_low:
                            self.arriving_rows[idx]["status"] = "WMS không tìm thấy mã đơn"
                            fail += 1
                            log(f"  [⚠️] [{idx+1}/{total}] {tracking}: Trang Arriving WMS báo không tìm thấy mã đơn này ({clean_msg})")
                        elif "not in pending/in transit status" in msg_low or "already" in msg_low:
                            self.arriving_rows[idx]["status"] = "Đã Arrive trước đó (OK) ✓"
                            ok += 1
                            log(f"  [✓] [{idx+1}/{total}] {tracking}: Đơn đã được Arrive trước đó trên WMS")
                            self.root.after(0, lambda t=tracking, o=ok, tot=total: self._arriving_alert(
                                f"Đơn {t} đã Arrive trên WMS ({o}/{tot} đơn hoàn tất)", "SUCCESS"))
                        else:
                            self.arriving_rows[idx]["status"] = f"Lỗi ({clean_msg[:30]})"
                            fail += 1
                            log(f"  [!] [{idx+1}/{total}] {tracking}: {clean_msg}")
                except Exception as e:
                    self.arriving_rows[idx]["status"] = "Lỗi"
                    fail += 1
                    log(f"  [✕] [{idx+1}/{total}] {tracking}: {e}")

                self.root.after(0, self._refresh_arriving_table)
                time.sleep(0.3)

            log("=" * 50)
            log(f"HOÀN TẤT ARRIVING!  Thành công: {ok}/{total}  |  Thất bại: {fail}")
            if ok > 0 and fail == 0:
                self.root.after(0, lambda o=ok, tot=total: self._arriving_alert(
                    f"HOÀN TẤT ARRIVING! Thành công {o}/{tot} đơn ✓", "SUCCESS"))
                SoundService.beep_success()
            elif ok > 0:
                self.root.after(0, lambda o=ok, f=fail, tot=total: self._arriving_alert(
                    f"Hoàn tất Arriving: Thành công {o}/{tot} đơn | Lỗi {f} đơn", "WARN"))
        except Exception as e:
            log(f"[LỖI] {e}")
        finally:
            self.root.after(0, lambda: self.btn_arr_run.configure(state="normal", text="▶  RUN WMS (ARRIVING)"))
            self.root.after(0, lambda: self.btn_arr_stop.configure(state="disabled"))

