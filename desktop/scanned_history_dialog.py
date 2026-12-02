# =============================================================================
# SCANNED ORDERS HISTORY DIALOG – Shopee WMS Smart RPA v4 (CustomTkinter)
# Giao diện xem và quản lý đơn ĐÃ CHẠY & CHƯA CHẠY (Cập nhật Real-time)
# Hỗ trợ: Xóa từng đơn trực tiếp trên dòng, Copy mã đơn, Xuất Excel, Phục hồi tự động
# =============================================================================

import tkinter as tk
from tkinter import ttk, messagebox, filedialog
import customtkinter as ctk
import pandas as pd
import time
from typing import Callable, Optional
from core.scanned_history_manager import ScannedHistoryManager


class ScannedOrdersHistoryDialog(ctk.CTkToplevel):
    def __init__(
        self,
        parent,
        history_mgr: ScannedHistoryManager,
        on_restore_pending: Optional[Callable[[list], None]] = None,
        on_delete_order: Optional[Callable[[str], None]] = None
    ):
        super().__init__(parent)
        self.history_mgr = history_mgr
        self.on_restore_pending = on_restore_pending
        self.on_delete_order = on_delete_order

        self.title("📋 Danh Sách Đơn Đã Quét – Quản Lý Đơn Đã Chạy & Chưa Chạy")
        self.geometry("1120x670")
        self.minsize(920, 520)

        # Nổi lên đầu khi mở nhưng KHÔNG khóa (grab_set) cửa sổ chính để có thể vừa quét vừa xem live
        self.lift()
        self.attributes("-topmost", True)
        self.after(300, lambda: self.attributes("-topmost", False))
        self.focus_force()

        self._build_ui()
        self._load_data()

    def refresh_data(self):
        """Làm mới dữ liệu bảng ngay lập tức (dùng cho cập nhật real-time khi đang mở)."""
        try:
            if self.winfo_exists():
                self._load_data()
        except Exception:
            pass

    def _build_ui(self):
        self.configure(fg_color="#f8fafc")
        root_layout = ctk.CTkFrame(self, fg_color="transparent")
        root_layout.pack(fill="both", expand=True, padx=16, pady=14)

        # ── 1. Top Header Bar ────────────────────────────────────────────────
        header_frame = ctk.CTkFrame(root_layout, fg_color="#ffffff", corner_radius=10, border_width=1, border_color="#e2e8f0")
        header_frame.pack(fill="x", pady=(0, 10), ipady=6)

        lbl_title = ctk.CTkLabel(
            header_frame,
            text="📋 DANH SÁCH ĐƠN HÀNG ĐÃ QUÉT (BẢO TOÀN ZERO-DATA-LOSS)",
            font=("Segoe UI", 14, "bold"),
            text_color="#1e293b"
        )
        lbl_title.pack(anchor="w", padx=16, pady=(6, 2))

        lbl_sub = ctk.CTkLabel(
            header_frame,
            text="Tự động lưu trữ vĩnh viễn toàn bộ đơn quét theo thời gian thực. Bấm '✕ Xóa' ở cột Thao Tác trên từng dòng để xóa đơn đó.",
            font=("Segoe UI", 11),
            text_color="#64748b"
        )
        lbl_sub.pack(anchor="w", padx=16, pady=(0, 6))

        # ── 2. Stat Cards Grid (4 Cards) ────────────────────────────────────
        cards_frame = ctk.CTkFrame(root_layout, fg_color="transparent")
        cards_frame.pack(fill="x", pady=(0, 10))
        cards_frame.columnconfigure((0, 1, 2, 3), weight=1)

        def make_card(parent, col, title, color):
            card = ctk.CTkFrame(parent, fg_color="#ffffff", corner_radius=8, border_width=1, border_color="#e2e8f0")
            card.grid(row=0, column=col, sticky="nsew", padx=4 if col > 0 else (0, 4))
            lbl_val = ctk.CTkLabel(card, text="0", font=("Segoe UI", 18, "bold"), text_color=color)
            lbl_val.pack(anchor="center", pady=(8, 0))
            lbl_tit = ctk.CTkLabel(card, text=title, font=("Segoe UI", 10, "bold"), text_color="#64748b")
            lbl_tit.pack(anchor="center", pady=(0, 8))
            return lbl_val

        self.lbl_card_total   = make_card(cards_frame, 0, "TỔNG ĐƠN ĐÃ QUÉT", "#2563eb")
        self.lbl_card_done    = make_card(cards_frame, 1, "ĐÃ CHẠY WMS (HOÀN TẤT)", "#059669")
        self.lbl_card_pending = make_card(cards_frame, 2, "CHƯA CHẠY WMS (PENDING)", "#d97706")
        self.lbl_card_skus    = make_card(cards_frame, 3, "TỔNG SỐ LƯỢNG SKU", "#0284c7")

        # ── 3. Tabs Navigation (Đơn Chưa Chạy | Đơn Đã Chạy | Tất Cả) ────────
        self.tabview = ctk.CTkTabview(root_layout, corner_radius=8, fg_color="#ffffff", border_width=1, border_color="#e2e8f0")
        self.tabview.pack(fill="both", expand=True, pady=(0, 10))

        self.tab_pending = self.tabview.add("  ⏳ ĐƠN CHƯA CHẠY (PENDING)  ")
        self.tab_done    = self.tabview.add("  ✅ ĐƠN ĐÃ CHẠY (HOÀN TẤT)  ")
        self.tab_all     = self.tabview.add("  🌐 TẤT CẢ LỊCH SỬ  ")

        # Build bảng cho từng tab
        self.tree_pending = self._create_tree(self.tab_pending, is_pending=True)
        self.tree_done    = self._create_tree(self.tab_done, is_pending=False)
        self.tree_all     = self._create_tree(self.tab_all, is_all=True)

        # ── 4. Bottom Controls Bar ──────────────────────────────────────────
        bot_bar = ctk.CTkFrame(root_layout, fg_color="transparent")
        bot_bar.pack(fill="x", pady=2)

        # Nút phục hồi đơn chưa chạy vào Lô
        self.btn_restore = ctk.CTkButton(
            bot_bar,
            text="🚀  PHỤC HỒI ĐƠN CHƯA CHẠY VÀO LÔ HIỆN TẠI",
            fg_color="#059669",
            hover_color="#047857",
            font=("Segoe UI", 11, "bold"),
            height=36,
            command=self._restore_pending_into_batch
        )
        self.btn_restore.pack(side="left", padx=(0, 6))

        # Nút copy mã đơn
        self.btn_copy = ctk.CTkButton(
            bot_bar,
            text="📋  Copy Mã Vận Đơn",
            fg_color="#3b82f6",
            hover_color="#2563eb",
            font=("Segoe UI", 11, "bold"),
            height=36,
            command=self._copy_current_trackings
        )
        self.btn_copy.pack(side="left", padx=4)

        # Nút xuất Excel
        self.btn_export = ctk.CTkButton(
            bot_bar,
            text="📊  Xuất File Excel",
            fg_color="#0284c7",
            hover_color="#0369a1",
            font=("Segoe UI", 11, "bold"),
            height=36,
            command=self._export_excel
        )
        self.btn_export.pack(side="left", padx=4)

        # Nút làm mới
        self.btn_refresh = ctk.CTkButton(
            bot_bar,
            text="🔄 Làm mới",
            fg_color="#e2e8f0",
            hover_color="#cbd5e1",
            text_color="#1e293b",
            font=("Segoe UI", 11, "bold"),
            width=100,
            height=36,
            command=self._load_data
        )
        self.btn_refresh.pack(side="left", padx=4)

        # Nút đóng
        btn_close = ctk.CTkButton(
            bot_bar,
            text="Đóng",
            fg_color="#f1f5f9",
            hover_color="#e2e8f0",
            text_color="#334155",
            font=("Segoe UI", 11, "bold"),
            width=80,
            height=36,
            command=self.destroy
        )
        btn_close.pack(side="right", padx=(6, 0))

        # Nút xóa tất cả lịch sử
        btn_clear = ctk.CTkButton(
            bot_bar,
            text="🗑️ Xóa tất cả lịch sử",
            fg_color="#fee2e2",
            hover_color="#fca5a5",
            text_color="#dc2626",
            font=("Segoe UI", 10, "bold"),
            height=36,
            command=self._clear_history
        )
        btn_clear.pack(side="right", padx=4)

    def _create_tree(self, parent_frame, is_pending=False, is_all=False):
        f = ttk.Frame(parent_frame)
        f.pack(fill="both", expand=True, padx=4, pady=4)

        cols = ("stt", "tracking", "batch", "wh_code", "box_id", "skus", "check", "status", "time", "action")
        tree = ttk.Treeview(f, columns=cols, show="headings", selectmode="extended")

        tree.heading("stt", text="STT")
        tree.heading("tracking", text="Mã Vận Đơn (Tracking)")
        tree.heading("batch", text="Lô")
        tree.heading("wh_code", text="Kho")
        tree.heading("box_id", text="Box ID")
        tree.heading("skus", text="Số SKU")
        tree.heading("check", text="Kiểm Tra")
        tree.heading("status", text="Trạng Thái WMS")
        tree.heading("time", text="Thời Gian Quét / Xử Lý")
        tree.heading("action", text="Thao Tác")

        tree.column("stt", width=44, anchor="center")
        tree.column("tracking", width=185, anchor="w")
        tree.column("batch", width=55, anchor="center")
        tree.column("wh_code", width=58, anchor="center")
        tree.column("box_id", width=85, anchor="center")
        tree.column("skus", width=105, anchor="center")
        tree.column("check", width=118, anchor="center")
        tree.column("status", width=155, anchor="w")
        tree.column("time", width=140, anchor="center")
        tree.column("action", width=80, anchor="center")

        vsb = ttk.Scrollbar(f, orient="vertical", command=tree.yview)
        tree.configure(yscrollcommand=vsb.set)
        vsb.pack(side="right", fill="y")
        tree.pack(side="left", fill="both", expand=True)

        tree.tag_configure("done", background="#4ade80", foreground="#052e16", font=("Segoe UI", 10, "bold"))
        tree.tag_configure("pending", background="#fbbf24", foreground="#451a03", font=("Segoe UI", 10, "bold"))
        tree.tag_configure("error", background="#f87171", foreground="#450a0a", font=("Segoe UI", 10, "bold"))

        tree.bind("<Button-1>", lambda e, t=tree: self._on_tree_click(e, t))
        tree.bind("<Button-3>", lambda e, t=tree: self._on_right_click(e, t))
        tree.bind("<Button-2>", lambda e, t=tree: self._on_right_click(e, t))
        tree.bind("<Delete>", lambda e, t=tree: self._on_delete_key(t))
        return tree

    def _on_tree_click(self, event, tree):
        """Xử lý khi click vào cột 'Thao Tác' (cột #10: ✕ Xóa) trên dòng đơn hàng."""
        region = tree.identify_region(event.x, event.y)
        col = tree.identify_column(event.x)
        if region == "cell" and col == "#10":
            iid = tree.identify_row(event.y)
            if not iid:
                return
            vals = tree.item(iid, "values")
            if not vals or len(vals) < 2:
                return
            trk = str(vals[1]).strip()
            if not trk:
                return
            if messagebox.askyesno("Xác nhận xóa đơn", f"Bạn có chắc chắn muốn xóa đơn {trk} khỏi danh sách không?", parent=self):
                self._delete_single_order(trk)

    def _on_delete_key(self, tree):
        selected = tree.selection()
        if not selected:
            return
        vals = tree.item(selected[0], "values")
        if vals and len(vals) >= 2:
            trk = str(vals[1]).strip()
            if trk and messagebox.askyesno("Xác nhận xóa đơn", f"Bạn có chắc chắn muốn xóa đơn {trk} khỏi danh sách không?", parent=self):
                self._delete_single_order(trk)

    def _on_right_click(self, event, tree):
        iid = tree.identify_row(event.y)
        if not iid:
            return
        tree.selection_set(iid)
        vals = tree.item(iid, "values")
        if not vals or len(vals) < 2:
            return
        trk = str(vals[1]).strip()
        menu = tk.Menu(self, tearoff=0)
        menu.add_command(label=f"📋 Copy mã đơn: {trk}", command=lambda: (self.clipboard_clear(), self.clipboard_append(trk)))
        menu.add_separator()
        menu.add_command(label=f"✕ Xóa đơn {trk} này", command=lambda: self._delete_single_order(trk, ask=True))
        try:
            menu.tk_popup(event.x_root, event.y_root)
        finally:
            menu.grab_release()

    def _delete_single_order(self, trk: str, ask: bool = False):
        if ask:
            if not messagebox.askyesno("Xác nhận xóa đơn", f"Bạn có chắc chắn muốn xóa đơn {trk} khỏi danh sách không?", parent=self):
                return
        self.history_mgr.delete_order(trk)
        if self.on_delete_order:
            try:
                self.on_delete_order(trk)
            except Exception:
                pass
        self._load_data()

    def _load_data(self):
        all_orders = self.history_mgr.get_all_orders()
        pending_orders = self.history_mgr.get_pending_orders()
        done_orders = self.history_mgr.get_done_orders()

        total_skus = sum(o.get("total_qty", 0) for o in all_orders)

        self.lbl_card_total.configure(text=str(len(all_orders)))
        self.lbl_card_done.configure(text=str(len(done_orders)))
        self.lbl_card_pending.configure(text=str(len(pending_orders)))
        self.lbl_card_skus.configure(text=str(total_skus))

        # Nạp bảng Đơn Chưa Chạy (Dòng màu vàng + Cột Thao Tác: ✕ Xóa)
        for it in self.tree_pending.get_children():
            self.tree_pending.delete(it)
        for idx, o in enumerate(pending_orders):
            self.tree_pending.insert(
                "", "end",
                values=(
                    idx + 1,
                    o.get("tracking", ""),
                    f"Lô {o.get('batch_num', 1)}",
                    o.get("wh_code", ""),
                    o.get("box_id", ""),
                    f"{o.get('total_sku_count', 0)} SKU ({o.get('total_qty', 0)} món)",
                    o.get("check_status", "Chờ kiểm"),
                    o.get("wms_status", "⏳ Chờ chạy WMS"),
                    o.get("scanned_at", ""),
                    "✕ Xóa"
                ),
                tags=("pending",)
            )

        # Nạp bảng Đơn Đã Chạy
        for it in self.tree_done.get_children():
            self.tree_done.delete(it)
        for idx, o in enumerate(done_orders):
            self.tree_done.insert(
                "", "end",
                values=(
                    idx + 1,
                    o.get("tracking", ""),
                    f"Lô {o.get('batch_num', 1)}",
                    o.get("wh_code", ""),
                    o.get("box_id", ""),
                    f"{o.get('total_sku_count', 0)} SKU ({o.get('total_qty', 0)} món)",
                    o.get("check_status", "Đủ ✓"),
                    o.get("wms_status", "WMS Hoàn tất (OK)"),
                    o.get("done_at") or o.get("last_updated", ""),
                    "✕ Xóa"
                ),
                tags=("done",)
            )

        # Nạp bảng Tất Cả
        for it in self.tree_all.get_children():
            self.tree_all.delete(it)
        for idx, o in enumerate(all_orders):
            is_d = (o.get("status") == "DONE")
            self.tree_all.insert(
                "", "end",
                values=(
                    idx + 1,
                    o.get("tracking", ""),
                    f"Lô {o.get('batch_num', 1)}",
                    o.get("wh_code", ""),
                    o.get("box_id", ""),
                    f"{o.get('total_sku_count', 0)} SKU ({o.get('total_qty', 0)} món)",
                    o.get("check_status", "Chờ kiểm"),
                    o.get("wms_status", "Chờ chạy"),
                    o.get("scanned_at", ""),
                    "✕ Xóa"
                ),
                tags=("done" if is_d else "pending",)
            )

    def _get_active_tree(self):
        curr_tab = self.tabview.get()
        if "CHƯA CHẠY" in curr_tab:
            return self.tree_pending, self.history_mgr.get_pending_orders(), "Don_Chua_Chay"
        elif "ĐÃ CHẠY" in curr_tab:
            return self.tree_done, self.history_mgr.get_done_orders(), "Don_Da_Chay"
        else:
            return self.tree_all, self.history_mgr.get_all_orders(), "Tat_Ca_Don"

    def _copy_current_trackings(self):
        tree, orders, name = self._get_active_tree()
        trackings = [o.get("tracking", "") for o in orders if o.get("tracking")]
        if not trackings:
            messagebox.showinfo("Thông báo", "Không có mã đơn hàng nào trong danh sách này!", parent=self)
            return
        text_copy = "\n".join(trackings)
        self.clipboard_clear()
        self.clipboard_append(text_copy)
        messagebox.showinfo("Đã Copy", f"Đã copy thành công {len(trackings)} mã vận đơn vào Clipboard!", parent=self)

    def _restore_pending_into_batch(self):
        pending = self.history_mgr.get_pending_orders()
        if not pending:
            messagebox.showinfo("Thông báo", "Hiện không có đơn nào ở trạng thái Chưa Chạy!", parent=self)
            return
        if self.on_restore_pending:
            self.on_restore_pending(pending)

    def _export_excel(self):
        tree, orders, name = self._get_active_tree()
        if not orders:
            messagebox.showwarning("Dữ liệu trống", "Không có dữ liệu để xuất Excel!", parent=self)
            return

        out_rows = []
        for idx, o in enumerate(orders):
            out_rows.append({
                "STT": idx + 1,
                "LM Tracking Number": o.get("tracking", ""),
                "Lô": f"Lô {o.get('batch_num', 1)}",
                "Kho": o.get("wh_code", ""),
                "Box ID": o.get("box_id", ""),
                "Số lượng SKU": o.get("total_sku_count", 0),
                "Tổng số món": o.get("total_qty", 0),
                "Kiểm tra": o.get("check_status", ""),
                "Trạng thái": "ĐÃ CHẠY (WMS OK)" if o.get("status") == "DONE" else "CHƯA CHẠY (PENDING)",
                "Kết quả WMS": o.get("wms_status", ""),
                "Giờ quét": o.get("scanned_at", ""),
                "Giờ hoàn tất": o.get("done_at", "")
            })

        df = pd.DataFrame(out_rows)
        default_name = f"Bao_Cao_{name}_{time.strftime('%Y%m%d_%H%M%S')}.xlsx"
        path = filedialog.asksaveasfilename(parent=self, defaultextension=".xlsx", initialfile=default_name,
                                            filetypes=[("Excel Files", "*.xlsx")])
        if path:
            try:
                df.to_excel(path, index=False)
                messagebox.showinfo("Thành công", f"Đã xuất file thành công:\n{path}", parent=self)
            except Exception as e:
                messagebox.showerror("Lỗi xuất file", str(e), parent=self)

    def _clear_history(self):
        if messagebox.askyesno("Xác nhận xóa", "Bạn có chắc chắn muốn xóa toàn bộ lịch sử đơn đã quét?\n(Thao tác này không thể hoàn tác)", parent=self):
            self.history_mgr.clear_all()
            self._load_data()
            messagebox.showinfo("Thành công", "Đã xóa toàn bộ lịch sử lưu trữ!", parent=self)
