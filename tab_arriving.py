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

from constants import pd
from sound_service import SoundService
from wms_api_client import WMSApiClient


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
        self.ent_arr_scan = ctk.CTkEntry(frm_scan, font=("Arial", 15, "bold"),
                                         height=42, corner_radius=6, border_width=1, border_color="#3b82f6",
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
                                      font=("Segoe UI", 11, "bold"),
                                      fg_color="#e0f2fe", text_color="#0369a1",
                                      corner_radius=8, anchor="w", height=38, padx=14)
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
        self.arr_tree.tag_configure("arr_ok",      background="#4ade80", foreground="#052e16", font=(font_family, 10, "bold"))
        self.arr_tree.tag_configure("arr_err",     background="#f87171", foreground="#450a0a", font=(font_family, 10, "bold"))
        self.arr_tree.tag_configure("arr_nodata",  background="#facc15", foreground="#422006", font=(font_family, 10, "bold"))
        self.arr_tree.tag_configure("arr_pending", background="#93c5fd", foreground="#0f172a", font=(font_family, 10, "bold"))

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

        self.btn_arr_stop = ctk.CTkButton(frm_btns, text="■  DỪNG",
                                          command=self._stop_wms,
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
        value = self.ent_arr_scan.get().strip()
        self.ent_arr_scan.delete(0, tk.END)
        if not value:
            return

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
        self._arriving_alert(
            f"Đã ghi nhận {value} → {carrier} | Tổng: {len(self.arriving_rows)} đơn",
            "SUCCESS")

        SoundService.speak("Có")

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
        self._arriving_alert(f"Đã xóa đơn {tracking}. Sẵn sàng scan tiếp.", "SUCCESS")

    def _clear_arriving_rows(self):
        if not self.arriving_rows:
            return
        if not messagebox.askyesno("Xác nhận", "Xóa toàn bộ danh sách arriving để scan đợt mới?"):
            return
        self.arriving_rows = []
        self.arriving_scanned.clear()
        self._refresh_arriving_table()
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

        rows = [{
            "STT": idx + 1,
            "Kho (WH)": r.get("whs", ""),
            "Đơn vị vận chuyển": r.get("carrier", ""),
            "LM Tracking Number": r.get("tracking", ""),
            "Trạng thái hàng": r.get("cond", ""),
            "Trạng thái WMS": r.get("status", ""),
        } for idx, r in enumerate(self.arriving_rows)]

        try:
            if pd is not None:
                df = pd.DataFrame(rows)
                df.to_excel(path, index=False)
            else:
                raise ImportError("pandas/openpyxl is None")

            self._arriving_alert(f"Đã xuất báo cáo: {os.path.basename(path)} ({len(rows)} đơn)", "SUCCESS")
            self._append_arr_log(f"📁 Xuất file báo cáo thành công: {path}")
            messagebox.showinfo("Thành công", f"✅ Đã xuất {len(rows)} đơn thành công ra file:\n\n{path}", parent=self.root)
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

