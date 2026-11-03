# =============================================================================
# Shopee WMS Smart RPA  –  v4 (PySide6 Ultra Modern Edition)
# Thiết kế hoàn toàn bằng PySide6 (Qt6):
#  • Bảng QTableWidget mượt mà, phân loại màu trạng thái sắc nét
#  • Tự động căn giữa, bo góc Fluent Design hiện đại
#  • Giữ nguyên 100% logic: Nhận diện kho VNDL <-> VNDB, Auto-Arrive,
#    QC -> Judge -> Receive chuẩn 7 bước, lọc is_abnormal = 0
# =============================================================================

import os
import sys
import json
import time
import datetime
import threading
import pandas as pd

from PySide6.QtWidgets import (
    QApplication, QMainWindow, QWidget, QVBoxLayout, QHBoxLayout,
    QGridLayout, QLabel, QLineEdit, QPushButton, QComboBox, QCheckBox,
    QTabWidget, QTableWidget, QTableWidgetItem, QHeaderView, QTextEdit,
    QMessageBox, QFileDialog, QFrame, QAbstractItemView, QSizePolicy
)
from PySide6.QtCore import Qt, QTimer, Signal, QObject
from PySide6.QtGui import QFont, QColor, QBrush, QIcon

# Import logic RPA từ các module lõi hiện hữu
from constants import (
    WMS_BASE,
    URL_ARRIVING,
    URL_QC,
    URL_RECEIVE,
    URL_JUDGE,
    REQUIRED_PATTERNS,
    DEFAULT_PATTERNS,
    PANDAS_OK,
    PLAYWRIGHT_OK
)
from sound_service import SoundService
from api_learner import APILearner
from wms_api_client import WMSApiClient
from session_state_manager import SessionStateManager


class WorkerSignals(QObject):
    log_arr = Signal(str)
    log_wms = Signal(str)
    refresh_arr_table = Signal()
    refresh_qc_table = Signal()
    alert_arr = Signal(str, str)
    alert_qc = Signal(str, str)
    web_order_captured = Signal(dict)
    capture_done = Signal(bool)
    wms_finished = Signal()
    arr_finished = Signal()
    auto_save = Signal()
    order_lookup_done = Signal(str, str, str, list, str)
    order_lookup_error = Signal(str, str)


class ModernWMSApp(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("Shopee WMS Smart RPA  –  v4 (PySide6 Edition 2026)")
        self.resize(1440, 930)
        self.setMinimumSize(1180, 780)

        self.signals = WorkerSignals()
        self._bind_signals()

        base_dir = os.path.dirname(os.path.abspath(__file__))
        self.base_dir = base_dir
        self.config_path = os.path.join(base_dir, "config.json")
        self.patterns_path = os.path.join(base_dir, "api_patterns.json")
        self.profile_path = os.path.join(base_dir, "wms_chrome_profile")
        self.block_path = os.path.join(base_dir, "sku_block.json")
        self.state_cache_path = os.path.join(base_dir, "wms_session_cache.json")
        self.state_mgr = SessionStateManager(self.state_cache_path)

        # ── State ──────────────────────────────────────────────────
        self.api_patterns = dict(DEFAULT_PATTERNS)
        self.session_cookies = {}
        self.session_csrf = ""
        self.session_ts = 0
        self.is_stopped = False
        self.is_fake_mode = False
        self.learner = None

        # Arriving state
        self.arriving_rows = []
        self.arriving_scanned = set()

        # QC state
        self.expected_data = {}
        self.order_rows = []
        self._row_counter = 0
        self.current_tracking = ""
        self.scanned_trackings = set()
        self.error_trackings = set()
        self.upc_map = {}
        self.alias_to_tracking = {}
        self.tracking_to_wh = {}
        self.tracking_to_asn = {}
        self.tracking_to_task_id = {}

        # Multi-batch state
        self._batch_states = []
        self._active_batch = 0
        self.current_batch_num = 1

        self._load_qss()
        self._build_ui()
        self._load_saved_config()
        self._load_api_patterns()
        self._load_sku_block()
        self._update_session_badge()
        self._load_cached_session_state()

    def _load_qss(self):
        qss_file = os.path.join(self.base_dir, "style_pyside.qss")
        if os.path.exists(qss_file):
            try:
                with open(qss_file, "r", encoding="utf-8") as f:
                    self.setStyleSheet(f.read())
            except Exception:
                pass

    def _bind_signals(self):
        self.signals.log_arr.connect(self._append_arr_log)
        self.signals.log_wms.connect(self._append_wms_log)
        self.signals.refresh_arr_table.connect(self._refresh_arriving_table)
        self.signals.refresh_qc_table.connect(self._refresh_qc_table)
        self.signals.alert_arr.connect(self._set_arriving_alert)
        self.signals.alert_qc.connect(self._set_qc_alert)
        self.signals.web_order_captured.connect(self._on_web_order_captured)
        self.signals.capture_done.connect(self._on_capture_done)
        self.signals.wms_finished.connect(self._on_wms_finished)
        self.signals.arr_finished.connect(self._on_arr_finished)
        self.signals.auto_save.connect(self._auto_save_state)
        self.signals.order_lookup_done.connect(self._on_order_lookup_done)
        self.signals.order_lookup_error.connect(self._on_order_lookup_error)

    # =========================================================================
    # UI BUILDER
    # =========================================================================
    def _build_ui(self):
        central = QWidget()
        self.setCentralWidget(central)
        root_layout = QVBoxLayout(central)
        root_layout.setContentsMargins(14, 10, 14, 12)
        root_layout.setSpacing(10)

        # ── 1. Top Header Bar ─────────────────────────────────────
        root_layout.addWidget(self._create_top_bar())

        # ── 2. Main Tabbed Workspace (Arriving & QC) ──────────────
        self.main_tabs = QTabWidget()
        self.main_tabs.addTab(self._create_arriving_tab(), "  📥 1. ARRIVING (Nhận Bàn Giao)  ")
        self.main_tabs.addTab(self._create_qc_tab(), "  📦 2. QC → JUDGE → RECEIVE (3-in-1)  ")
        self.main_tabs.currentChanged.connect(self._on_main_tab_changed)
        root_layout.addWidget(self.main_tabs, 1)

    def _create_top_bar(self) -> QFrame:
        card = QFrame()
        card.setObjectName("cardTop")
        lay = QHBoxLayout(card)
        lay.setContentsMargins(14, 8, 14, 8)
        lay.setSpacing(12)

        # Task Selector
        lbl_task = QLabel("Task:")
        lbl_task.setFont(QFont("Segoe UI", 9, QFont.Bold))
        self.cmb_task = QComboBox()
        self.cmb_task.addItems(["Arriving", "QC-Judge-Receive"])
        self.cmb_task.currentIndexChanged.connect(lambda i: self.main_tabs.setCurrentIndex(i))

        # Warehouse Selector
        lbl_wh = QLabel("Kho (WH):")
        lbl_wh.setFont(QFont("Segoe UI", 9, QFont.Bold))
        self.cmb_wh = QComboBox()
        self.cmb_wh.addItems(["VNDL", "VNDB"])
        self.cmb_wh.currentTextChanged.connect(self._on_wh_changed)

        # 3PL Carrier Selector
        lbl_3pl = QLabel("3PL:")
        lbl_3pl.setFont(QFont("Segoe UI", 9, QFont.Bold))
        self.cmb_3pl = QComboBox()
        self.cmb_3pl.addItems(["SPX", "GHN", "WH", "Chọn 3PL"])

        # Quality Status
        lbl_st = QLabel("Status:")
        lbl_st.setFont(QFont("Segoe UI", 9, QFont.Bold))
        self.cmb_status = QComboBox()
        self.cmb_status.addItems(["Good", "Damage", "Lost"])

        # Fake API Demo Switch
        self.chk_fake = QCheckBox("Fake API (Demo)")
        self.chk_fake.toggled.connect(self._on_toggle_fake)

        # Session Status Badge
        self.lbl_session = QLabel("[●] Session chưa kết nối")
        self.lbl_session.setStyleSheet("color: #64748b; font-weight: bold;")

        # Web Sync / Capture Button
        self.btn_capture = QPushButton("🌐 Mở Chrome Đăng Nhập WMS")
        self.btn_capture.setObjectName("btnPrimary")
        self.btn_capture.clicked.connect(self._start_capture)

        self.btn_finish_sync = QPushButton("✓ HOÀN TẤT")
        self.btn_finish_sync.setObjectName("btnSuccess")
        self.btn_finish_sync.setVisible(False)
        self.btn_finish_sync.clicked.connect(self._stop_capture)

        lay.addWidget(lbl_task)
        lay.addWidget(self.cmb_task)
        lay.addWidget(lbl_wh)
        lay.addWidget(self.cmb_wh)
        lay.addWidget(lbl_3pl)
        lay.addWidget(self.cmb_3pl)
        lay.addWidget(lbl_st)
        lay.addWidget(self.cmb_status)
        lay.addWidget(self.chk_fake)
        lay.addWidget(self.lbl_session)
        lay.addStretch(1)
        lay.addWidget(self.btn_capture)
        lay.addWidget(self.btn_finish_sync)

        return card

    # =========================================================================
    # TAB 1: ARRIVING UI
    # =========================================================================
    def _create_arriving_tab(self) -> QWidget:
        w = QWidget()
        lay = QVBoxLayout(w)
        lay.setContentsMargins(0, 8, 0, 0)
        lay.setSpacing(8)

        # Scan Bar
        card_scan = QFrame()
        card_scan.setObjectName("cardControl")
        h_scan = QHBoxLayout(card_scan)
        h_scan.setContentsMargins(14, 10, 14, 10)
        h_scan.setSpacing(10)

        lbl = QLabel("BẮN MÃ TẠI ĐÂY:")
        lbl.setFont(QFont("Segoe UI", 10, QFont.Bold))
        lbl.setStyleSheet("color: #0284c7;")
        self.ent_arr_scan = QLineEdit()
        self.ent_arr_scan.setObjectName("scanInput")
        self.ent_arr_scan.setPlaceholderText("Quét mã vận đơn (LM Tracking Number / Return TN) để Arrive...")
        self.ent_arr_scan.returnPressed.connect(self._on_arriving_scan)

        self.btn_arr_run = QPushButton("▶  RUN ARRIVING WMS")
        self.btn_arr_run.setObjectName("btnPrimary")
        self.btn_arr_run.setMinimumHeight(38)
        self.btn_arr_run.clicked.connect(self._start_arriving_wms)

        self.btn_arr_stop = QPushButton("■  DỪNG")
        self.btn_arr_stop.setObjectName("btnDanger")
        self.btn_arr_stop.setMinimumHeight(38)
        self.btn_arr_stop.setEnabled(False)
        self.btn_arr_stop.clicked.connect(self._stop_wms)

        h_scan.addWidget(lbl)
        h_scan.addWidget(self.ent_arr_scan, 1)
        h_scan.addWidget(self.btn_arr_run)
        h_scan.addWidget(self.btn_arr_stop)
        lay.addWidget(card_scan)

        # Alert Bar
        self.lbl_arr_alert = QLabel("  [SẴN SÀNG] Bắn mã vận đơn để ghi nhận danh sách Arrive hàng.")
        self.lbl_arr_alert.setObjectName("alertBanner")
        self.lbl_arr_alert.setStyleSheet("background-color: #ecfdf5; color: #065f46;")
        lay.addWidget(self.lbl_arr_alert)

        # Table & Controls
        self.tbl_arr = QTableWidget()
        self.tbl_arr.setColumnCount(6)
        self.tbl_arr.setHorizontalHeaderLabels(["STT", "Kho (WH)", "Đơn Vị VC (3PL)", "LM Tracking Number", "Trạng Thái Arrive", "Thao Tác"])
        self.tbl_arr.horizontalHeader().setSectionResizeMode(3, QHeaderView.Stretch)
        self.tbl_arr.horizontalHeader().setSectionResizeMode(0, QHeaderView.ResizeToContents)
        self.tbl_arr.horizontalHeader().setSectionResizeMode(1, QHeaderView.ResizeToContents)
        self.tbl_arr.horizontalHeader().setSectionResizeMode(2, QHeaderView.ResizeToContents)
        self.tbl_arr.horizontalHeader().setSectionResizeMode(4, QHeaderView.ResizeToContents)
        self.tbl_arr.horizontalHeader().setSectionResizeMode(5, QHeaderView.ResizeToContents)
        self.tbl_arr.setSelectionBehavior(QAbstractItemView.SelectRows)
        self.tbl_arr.setEditTriggers(QAbstractItemView.NoEditTriggers)
        lay.addWidget(self.tbl_arr, 1)

        # Bottom Bar
        h_bot = QHBoxLayout()
        self.btn_arr_clear = QPushButton("✕ Xóa Tất Cả")
        self.btn_arr_clear.setObjectName("btnDanger")
        self.btn_arr_clear.clicked.connect(self._clear_arriving_rows)

        self.btn_arr_export = QPushButton("↓  Xuất Excel")
        self.btn_arr_export.setObjectName("btnInfo")
        self.btn_arr_export.clicked.connect(self._export_arriving_excel)

        self.lbl_arr_summary = QLabel("Đã quét: 0 đơn")
        self.lbl_arr_summary.setFont(QFont("Segoe UI", 10, QFont.Bold))
        self.lbl_arr_summary.setStyleSheet("color: #2563eb;")

        h_bot.addWidget(self.btn_arr_clear)
        h_bot.addWidget(self.btn_arr_export)
        h_bot.addWidget(self.lbl_arr_summary)
        h_bot.addStretch(1)
        lay.addLayout(h_bot)

        # Log Console
        self.txt_arr_log = QTextEdit()
        self.txt_arr_log.setObjectName("logBox")
        self.txt_arr_log.setMaximumHeight(85)
        self.txt_arr_log.setReadOnly(True)
        lay.addWidget(self.txt_arr_log)

        return w

    # =========================================================================
    # TAB 2: QC → JUDGE → RECEIVE UI
    # =========================================================================
    def _create_qc_tab(self) -> QWidget:
        w = QWidget()
        lay = QVBoxLayout(w)
        lay.setContentsMargins(0, 8, 0, 0)
        lay.setSpacing(8)

        # Top Control Row
        h_top = QHBoxLayout()
        h_top.setSpacing(10)

        # Left Card (Box + Scan Input)
        card_scan = QFrame()
        card_scan.setObjectName("cardControl")
        l_scan = QGridLayout(card_scan)
        l_scan.setContentsMargins(14, 10, 14, 10)
        l_scan.setHorizontalSpacing(10)
        l_scan.setVerticalSpacing(8)

        lbl_box = QLabel("Mã Box ID:")
        lbl_box.setFont(QFont("Segoe UI", 9, QFont.Bold))
        self.ent_box = QLineEdit()
        self.ent_box.setPlaceholderText("VD: rib00123")
        self.ent_box.setMaximumWidth(140)

        lbl_s = QLabel("BẮN MÃ QC TẠI ĐÂY:")
        lbl_s.setFont(QFont("Segoe UI", 10, QFont.Bold))
        lbl_s.setStyleSheet("color: #2563eb;")
        self.ent_qc_scan = QLineEdit()
        self.ent_qc_scan.setObjectName("scanInput")
        self.ent_qc_scan.setPlaceholderText("Quét Mã Vận Đơn hộp → Quét mã SKU từng món...")
        self.ent_qc_scan.returnPressed.connect(self._on_qc_scan)

        l_scan.addWidget(lbl_box, 0, 0)
        l_scan.addWidget(self.ent_box, 0, 1)
        l_scan.addWidget(lbl_s, 0, 2)
        l_scan.addWidget(self.ent_qc_scan, 0, 3)

        # Action Buttons Row
        h_act = QHBoxLayout()
        self.btn_web_sync = QPushButton("⚡ Đang Sync Web (Live)")
        self.btn_web_sync.setObjectName("btnSuccess")
        self.btn_web_sync.clicked.connect(self._start_capture)

        self.btn_import_excel = QPushButton("↑ Tải File In-Transit")
        self.btn_import_excel.setObjectName("btnInfo")
        self.btn_import_excel.clicked.connect(self._upload_file)

        self.btn_clear_data = QPushButton("✕ Xóa Data")
        self.btn_clear_data.setObjectName("btnDanger")
        self.btn_clear_data.clicked.connect(self._clear_data)

        self.chk_auto_qty = QCheckBox("Tự động nhận đủ SL khi quét hộp")
        self.chk_auto_qty.setFont(QFont("Segoe UI", 9))

        self.btn_fill_curr = QPushButton("✓ NHẬN ĐỦ ĐƠN NÀY")
        self.btn_fill_curr.setObjectName("btnSuccess")
        self.btn_fill_curr.clicked.connect(self._set_current_order_full)

        self.btn_wms = QPushButton("▶  RUN WMS (QC→RECEIVE)")
        self.btn_wms.setObjectName("btnPrimary")
        self.btn_wms.setMinimumHeight(34)
        self.btn_wms.clicked.connect(self._start_wms_thread)

        self.btn_stop = QPushButton("■  DỪNG")
        self.btn_stop.setObjectName("btnDanger")
        self.btn_stop.setEnabled(False)
        self.btn_stop.clicked.connect(self._stop_wms)

        h_act.addWidget(self.btn_web_sync)
        h_act.addWidget(self.btn_import_excel)
        h_act.addWidget(self.btn_clear_data)
        h_act.addWidget(self.chk_auto_qty)
        h_act.addStretch(1)
        h_act.addWidget(self.btn_fill_curr)
        h_act.addWidget(self.btn_stop)
        h_act.addWidget(self.btn_wms)

        l_scan.addLayout(h_act, 1, 0, 1, 4)
        h_top.addWidget(card_scan, 1)

        # Right Card: SKU Block
        card_block = QFrame()
        card_block.setObjectName("cardBlock")
        card_block.setMaximumWidth(280)
        l_block = QVBoxLayout(card_block)
        l_block.setContentsMargins(10, 8, 10, 8)
        l_block.setSpacing(4)

        lbl_bl = QLabel("⊘ SKU BLOCK (CHẶN)")
        lbl_bl.setFont(QFont("Segoe UI", 10, QFont.Bold))
        lbl_bl.setStyleSheet("color: #b91c1c;")
        self.txt_block = QTextEdit()
        self.txt_block.setPlaceholderText("Mỗi dòng 1 SKU...")
        self.btn_save_block = QPushButton("💾 Lưu SKU Chặn")
        self.btn_save_block.clicked.connect(self._save_sku_block)

        l_block.addWidget(lbl_bl)
        l_block.addWidget(self.txt_block, 1)
        l_block.addWidget(self.btn_save_block)
        h_top.addWidget(card_block)

        lay.addLayout(h_top)

        # Alert Banner
        self.lbl_qc_alert = QLabel("  [SẴN SÀNG] B1: Quét Mã Vận Đơn của hộp  →  B2: Quét Mã SKU từng món để kiểm đủ số lượng!")
        self.lbl_qc_alert.setObjectName("alertBanner")
        self.lbl_qc_alert.setStyleSheet("background-color: #eff6ff; color: #1e40af;")
        lay.addWidget(self.lbl_qc_alert)

        # QC Table
        self.tbl_qc = QTableWidget()
        self.tbl_qc.setColumnCount(8)
        self.tbl_qc.setHorizontalHeaderLabels(["STT", "LM Tracking Number", "SKU ID / Chi Tiết Món", "Return Qty", "Receive Qty", "Kiểm Tra", "Trạng Thái WMS", "Thao Tác"])
        self.tbl_qc.horizontalHeader().setSectionResizeMode(1, QHeaderView.ResizeToContents)
        self.tbl_qc.horizontalHeader().setSectionResizeMode(2, QHeaderView.Stretch)
        self.tbl_qc.horizontalHeader().setSectionResizeMode(0, QHeaderView.ResizeToContents)
        self.tbl_qc.horizontalHeader().setSectionResizeMode(3, QHeaderView.ResizeToContents)
        self.tbl_qc.horizontalHeader().setSectionResizeMode(4, QHeaderView.ResizeToContents)
        self.tbl_qc.horizontalHeader().setSectionResizeMode(5, QHeaderView.ResizeToContents)
        self.tbl_qc.horizontalHeader().setSectionResizeMode(6, QHeaderView.ResizeToContents)
        self.tbl_qc.horizontalHeader().setSectionResizeMode(7, QHeaderView.ResizeToContents)
        self.tbl_qc.setSelectionBehavior(QAbstractItemView.SelectRows)
        self.tbl_qc.setEditTriggers(QAbstractItemView.NoEditTriggers)
        self.tbl_qc.doubleClicked.connect(self._on_table_double_clicked)
        lay.addWidget(self.tbl_qc, 1)

        # Summary & Export Row
        h_bot = QHBoxLayout()
        self.lbl_stat_ord = QLabel("Đơn đã scan: 0")
        self.lbl_stat_ord.setFont(QFont("Segoe UI", 10, QFont.Bold))
        self.lbl_stat_ord.setStyleSheet("color: #2563eb;")

        self.lbl_stat_sku = QLabel("SKU nhận: 0")
        self.lbl_stat_sku.setFont(QFont("Segoe UI", 10, QFont.Bold))
        self.lbl_stat_sku.setStyleSheet("color: #059669;")

        self.btn_export_qc = QPushButton("↓  Xuất Báo Cáo Excel")
        self.btn_export_qc.setObjectName("btnInfo")
        self.btn_export_qc.clicked.connect(self._export_qc_excel)

        h_bot.addWidget(self.lbl_stat_ord)
        h_bot.addWidget(self.lbl_stat_sku)
        h_bot.addStretch(1)
        h_bot.addWidget(self.btn_export_qc)
        lay.addLayout(h_bot)

        # WMS Log Console
        self.txt_wms_log = QTextEdit()
        self.txt_wms_log.setObjectName("logBox")
        self.txt_wms_log.setMaximumHeight(85)
        self.txt_wms_log.setReadOnly(True)
        lay.addWidget(self.txt_wms_log)

        return w

    # =========================================================================
    # CORE LOGIC & EVENT HANDLERS
    # =========================================================================
    def _on_main_tab_changed(self, idx: int):
        self.cmb_task.setCurrentIndex(idx)
        if idx == 0:
            self.ent_arr_scan.setFocus()
        else:
            self.ent_qc_scan.setFocus()

    def _on_wh_changed(self, val: str):
        self._save_config()

    def _on_toggle_fake(self, checked: bool):
        self.is_fake_mode = checked
        self._update_session_badge()

    def _update_session_badge(self):
        if self.is_fake_mode:
            self.lbl_session.setText("[✓] Fake API (Demo)")
            self.lbl_session.setStyleSheet("color: #0284c7; font-weight: bold;")
            return
        if self._has_valid_session():
            age_h = (time.time() - self.session_ts) / 3600 if self.session_ts else 0
            self.lbl_session.setText(f"[✓] Session WMS hợp lệ ({age_h:.1f}h)")
            self.lbl_session.setStyleSheet("color: #10b981; font-weight: bold;")
        else:
            self.lbl_session.setText("[●] Chưa có Session WMS")
            self.lbl_session.setStyleSheet("color: #ef4444; font-weight: bold;")

    def _has_valid_session(self) -> bool:
        if self.is_fake_mode:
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

    def _load_saved_config(self):
        if os.path.exists(self.config_path):
            try:
                with open(self.config_path, "r", encoding="utf-8") as f:
                    cfg = json.load(f)
                if cfg.get("wh_code"):
                    self.cmb_wh.setCurrentText(cfg["wh_code"])
                if cfg.get("box_id"):
                    self.ent_box.setText(cfg["box_id"])
            except Exception:
                pass

    def _save_config(self):
        cfg = {"box_id": self.ent_box.text().strip(), "wh_code": self.cmb_wh.currentText()}
        try:
            with open(self.config_path, "w", encoding="utf-8") as f:
                json.dump(cfg, f, ensure_ascii=False, indent=4)
        except Exception:
            pass

    def _load_api_patterns(self):
        self.api_patterns = dict(DEFAULT_PATTERNS)
        if os.path.exists(self.patterns_path):
            try:
                with open(self.patterns_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                self.api_patterns.update(data.get("patterns", {}))
                self.session_cookies = data.get("cookies", {})
                self.session_csrf = data.get("csrf", "")
                self.session_ts = data.get("captured_at_ts", 0)
            except Exception:
                pass

    def _save_api_patterns(self, learner: APILearner):
        merged_patterns = {**self.api_patterns, **learner.captured}
        cookies_to_save = learner.cookies if learner.cookies else self.session_cookies
        csrf_to_save = learner.csrf if learner.csrf else self.session_csrf
        data = {
            "patterns": merged_patterns,
            "cookies": cookies_to_save,
            "csrf": csrf_to_save,
            "captured_at": datetime.datetime.now().isoformat(),
            "captured_at_ts": time.time(),
            "wh_code": self.cmb_wh.currentText(),
        }
        try:
            with open(self.patterns_path, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
        except Exception:
            pass
        self.api_patterns = merged_patterns
        self.session_cookies = cookies_to_save
        self.session_csrf = csrf_to_save
        self.session_ts = time.time()

    def _load_sku_block(self):
        if os.path.exists(self.block_path):
            try:
                with open(self.block_path, "r", encoding="utf-8") as f:
                    skus = json.load(f)
                if isinstance(skus, list):
                    self.txt_block.setText("\n".join(skus))
            except Exception:
                pass

    def _save_sku_block(self):
        content = self.txt_block.toPlainText().strip()
        skus = [x.strip() for x in content.splitlines() if x.strip()]
        try:
            with open(self.block_path, "w", encoding="utf-8") as f:
                json.dump(skus, f, ensure_ascii=False, indent=2)
            QMessageBox.information(self, "Thành công", f"Đã lưu {len(skus)} SKU bị chặn!")
        except Exception as e:
            QMessageBox.warning(self, "Lỗi", f"Không thể lưu: {e}")

    def _get_block_skus(self) -> set:
        content = self.txt_block.toPlainText().strip()
        return {x.strip() for x in content.splitlines() if x.strip()}

    # ── LOGS & ALERTS ─────────────────────────────────────────
    def _append_arr_log(self, text: str):
        t = datetime.datetime.now().strftime("[%H:%M:%S] ")
        self.txt_arr_log.append(f"{t}{text}")
        self.txt_arr_log.moveCursor(self.txt_arr_log.textCursor().MoveOperation.End)

    def _append_wms_log(self, text: str):
        t = datetime.datetime.now().strftime("[%H:%M:%S] ")
        self.txt_wms_log.append(f"{t}{text}")
        self.txt_wms_log.moveCursor(self.txt_wms_log.textCursor().MoveOperation.End)

    def _set_arriving_alert(self, text: str, level: str = "INFO"):
        bg, fg = "#eff6ff", "#1e40af"
        if level == "SUCCESS":
            bg, fg = "#ecfdf5", "#065f46"
        elif level == "ERROR":
            bg, fg = "#fef2f2", "#991b1b"
        elif level == "WARN":
            bg, fg = "#fffbeb", "#92400e"
        self.lbl_arr_alert.setText(f"  {text}")
        self.lbl_arr_alert.setStyleSheet(f"background-color: {bg}; color: {fg}; font-weight: bold; border-radius: 8px;")

    def _set_qc_alert(self, text: str, level: str = "INFO"):
        bg, fg = "#eff6ff", "#1e40af"
        if level == "SUCCESS":
            bg, fg = "#ecfdf5", "#065f46"
        elif level == "ERROR":
            bg, fg = "#fef2f2", "#991b1b"
        elif level == "WARN" or level == "COMBO":
            bg, fg = "#fffbeb", "#92400e"
        self.lbl_qc_alert.setText(f"  {text}")
        self.lbl_qc_alert.setStyleSheet(f"background-color: {bg}; color: {fg}; font-weight: bold; border-radius: 8px;")

    # =========================================================================
    # TAB 1: ARRIVING ACTIONS
    # =========================================================================
    def _on_arriving_scan(self):
        val = self.ent_arr_scan.text().strip()
        self.ent_arr_scan.clear()
        if not val:
            return

        carrier = self.cmb_3pl.currentText()
        if carrier == "Chọn 3PL" or not carrier:
            self._set_arriving_alert("LỖI! Hãy chọn 3PL (Đơn vị vận chuyển) trước khi scan!", "ERROR")
            SoundService.beep_error()
            return

        if val in self.arriving_scanned:
            self._set_arriving_alert(f"MÃ TRÙNG! {val} đã được scan trước đó!", "ERROR")
            SoundService.beep_error()
            return

        whs = self.cmb_wh.currentText()
        status_cond = self.cmb_status.currentText()

        self.arriving_rows.append({
            "tracking": val,
            "whs": whs,
            "carrier": carrier,
            "status": "Chờ Arrive",
            "cond": status_cond
        })
        self.arriving_scanned.add(val)
        self._refresh_arriving_table()
        self._set_arriving_alert(f"Đã ghi nhận {val} → {carrier} | Tổng: {len(self.arriving_rows)} đơn", "SUCCESS")
        SoundService.speak("Có")

    def _refresh_arriving_table(self):
        self.tbl_arr.setRowCount(len(self.arriving_rows))
        for idx, row in enumerate(self.arriving_rows):
            st = row["status"]
            st_l = st.lower()

            item_stt = QTableWidgetItem(str(idx + 1))
            item_stt.setTextAlignment(Qt.AlignCenter)

            item_wh = QTableWidgetItem(row["whs"])
            item_wh.setTextAlignment(Qt.AlignCenter)

            item_3pl = QTableWidgetItem(row["carrier"])
            item_3pl.setTextAlignment(Qt.AlignCenter)

            item_trk = QTableWidgetItem(row["tracking"])
            item_trk.setFont(QFont("Segoe UI", 10, QFont.Bold))

            item_status = QTableWidgetItem(st)
            item_status.setTextAlignment(Qt.AlignCenter)

            # Phân loại màu trạng thái
            bg_color = QColor("#ffffff")
            fg_color = QColor("#0f172a")

            if "ok" in st_l or "thành công" in st_l or "arrived" in st_l:
                bg_color = QColor("#dcfce7")
                fg_color = QColor("#15803d")
            elif "lỗi" in st_l or "sai" in st_l:
                bg_color = QColor("#fee2e2")
                fg_color = QColor("#b91c1c")
            elif "chờ" in st_l:
                bg_color = QColor("#f1f5f9")
                fg_color = QColor("#475569")

            item_status.setBackground(QBrush(bg_color))
            item_status.setForeground(QBrush(fg_color))

            btn_del = QPushButton("✕ Xóa")
            btn_del.setMaximumWidth(70)
            btn_del.clicked.connect(lambda _, t=row["tracking"]: self._delete_arriving_row(t))

            self.tbl_arr.setItem(idx, 0, item_stt)
            self.tbl_arr.setItem(idx, 1, item_wh)
            self.tbl_arr.setItem(idx, 2, item_3pl)
            self.tbl_arr.setItem(idx, 3, item_trk)
            self.tbl_arr.setItem(idx, 4, item_status)
            self.tbl_arr.setCellWidget(idx, 5, btn_del)

        self.lbl_arr_summary.setText(f"Đã quét: {len(self.arriving_rows)} đơn")
        self._auto_save_state()

    def _delete_arriving_row(self, tracking: str):
        self.arriving_rows = [r for r in self.arriving_rows if r["tracking"] != tracking]
        self.arriving_scanned.discard(tracking)
        self._refresh_arriving_table()

    def _clear_arriving_rows(self):
        if not self.arriving_rows:
            return
        if QMessageBox.question(self, "Xác nhận", "Bạn có chắc muốn xóa sạch danh sách Arriving?") == QMessageBox.Yes:
            self.arriving_rows.clear()
            self.arriving_scanned.clear()
            self._refresh_arriving_table()
            self.state_mgr.clear_arriving()

    def _export_arriving_excel(self):
        if not self.arriving_rows:
            QMessageBox.information(self, "Thông báo", "Chưa có đơn nào để xuất Excel!")
            return
        path, _ = QFileDialog.getSaveFileName(self, "Lưu File Excel Arriving", f"Arriving_{datetime.datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx", "Excel Files (*.xlsx)")
        if path:
            try:
                df = pd.DataFrame(self.arriving_rows)
                df.to_excel(path, index=False)
                QMessageBox.information(self, "Thành công", f"Đã xuất file thành công:\n{path}")
            except Exception as e:
                QMessageBox.critical(self, "Lỗi xuất Excel", str(e))

    def _start_arriving_wms(self):
        if not self.arriving_rows:
            QMessageBox.warning(self, "Thông báo", "Chưa có đơn nào để Arrive!")
            return
        if not self._has_valid_session():
            ans = QMessageBox.question(self, "Chưa có Session", "Chưa có Session WMS hợp lệ. Bạn có muốn mở Chrome để đăng nhập không?")
            if ans == QMessageBox.Yes:
                self._start_capture()
            return

        self.btn_arr_run.setEnabled(False)
        self.btn_arr_stop.setEnabled(True)
        self.is_stopped = False
        threading.Thread(target=self._run_arriving_wms_worker, daemon=True).start()

    def _run_arriving_wms_worker(self):
        client = WMSApiClient(
            cookies=self.session_cookies,
            csrf=self.session_csrf,
            patterns=self.api_patterns,
            wh_code=self.cmb_wh.currentText(),
            is_fake=self.is_fake_mode
        )
        total = len(self.arriving_rows)
        ok = fail = 0
        self.signals.log_arr.emit(f"Bắt đầu Arrive {total} đơn (WH: {self.cmb_wh.currentText()})...")

        for idx, row in enumerate(self.arriving_rows):
            if self.is_stopped:
                self.signals.log_arr.emit("\nĐã dừng theo yêu cầu!")
                break
            trk = row["tracking"]
            cond = row.get("cond", "Good")
            try:
                resp = client.arriving(trk, cond=cond)
                if isinstance(resp, dict) and resp.get("detected_wh"):
                    self.arriving_rows[idx]["whs"] = resp["detected_wh"]
                if client.is_ok(resp):
                    self.arriving_rows[idx]["status"] = "Arrived (OK) ✓"
                    ok += 1
                    self.signals.log_arr.emit(f"  [✓] [{idx+1}/{total}] {trk}: Arrive thành công")
                else:
                    msg = str(resp.get("message", "Lỗi"))
                    clean_msg = msg.replace("GRPC ERROR:", "").strip()
                    if "already" in clean_msg.lower() or "not in pending" in clean_msg.lower():
                        self.arriving_rows[idx]["status"] = "Đã Arrive trước đó (OK) ✓"
                        ok += 1
                    else:
                        self.arriving_rows[idx]["status"] = f"Lỗi ({clean_msg[:25]})"
                        fail += 1
                    self.signals.log_arr.emit(f"  [!] [{idx+1}/{total}] {trk}: {clean_msg}")
            except Exception as e:
                self.arriving_rows[idx]["status"] = "Lỗi"
                fail += 1
                self.signals.log_arr.emit(f"  [✕] [{idx+1}/{total}] {trk}: {e}")

            self.signals.refresh_arr_table.emit()
            time.sleep(0.3)

        self.signals.log_arr.emit("=" * 50)
        self.signals.log_arr.emit(f"HOÀN TẤT ARRIVING! Thành công: {ok}/{total} | Thất bại: {fail}")
        self.signals.arr_finished.emit()

    def _on_arr_finished(self):
        self.btn_arr_run.setEnabled(True)
        self.btn_arr_stop.setEnabled(False)

    # =========================================================================
    # TAB 2: QC → JUDGE → RECEIVE ACTIONS
    # =========================================================================
    def _clean_code_str(self, val) -> str:
        s = str(val).strip()
        if s.endswith(".0"):
            s = s[:-2]
        return s

    def _on_qc_scan(self):
        val = self._clean_code_str(self.ent_qc_scan.text())
        self.ent_qc_scan.clear()
        if not val:
            return

        # 1. Nếu đang có đơn hiện tại, ưu tiên kiểm tra xem mã vừa bắn có khớp với SKU / Barcode nào không
        if self.current_tracking:
            matched_curr = self._find_matching_sku_rows(self.current_tracking, val)
            if matched_curr:
                self._scan_sku(val)
                return

        # 2. Nếu mã khớp trong alias hoặc expected_data -> Quét Mã Vận Đơn
        resolved = self._resolve_tracking_alias(val)
        if resolved:
            self._scan_tracking(resolved)
            return

        # 3. Nếu khớp mã vạch phụ đã lưu trong upc_map
        if val in self.upc_map or val.upper() in self.upc_map:
            self._scan_sku(val)
            return

        # 4. Kiểm tra tiền tố Mã Vận Đơn
        val_up = val.upper()
        is_trk_prefix = (
            val_up.startswith(("SPX", "VN", "LM", "SHP", "LEX", "JT", "GHN", "RIVN", "RI", "GYY", "GYR", "GY"))
            and "_" not in val_up
        )

        if is_trk_prefix:
            self._scan_tracking(val)
        elif self.current_tracking:
            self._scan_sku(val)
        else:
            self._scan_tracking(val)

    def _find_matching_sku_rows(self, tracking: str, scanned_code: str) -> list:
        if not tracking or not scanned_code:
            return []
        c_clean = self._clean_code_str(scanned_code).upper()
        mapped = self.upc_map.get(scanned_code) or self.upc_map.get(c_clean) or ""
        mapped_up = mapped.upper() if mapped else ""

        rows = [r for r in self.order_rows if r["tracking"] == tracking]
        matched = []
        for r in rows:
            r_sku = str(r["sku"]).strip().upper()
            r_bcs = [str(b).strip().upper() for b in r.get("barcodes", []) if b]
            if c_clean == r_sku or (mapped_up and mapped_up == r_sku):
                matched.append(r)
                continue
            if c_clean in r_bcs or (mapped_up and mapped_up in r_bcs):
                matched.append(r)
                continue
            if "_" in r_sku:
                parts = [p.strip() for p in r_sku.split("_") if p.strip()]
                if c_clean in parts or (mapped_up and mapped_up in parts):
                    matched.append(r)
                    continue
        return matched

    def _resolve_tracking_alias(self, val: str) -> str:
        if val in self.expected_data:
            return val
        if val in self.alias_to_tracking:
            return self.alias_to_tracking[val]
        if val.upper() in self.alias_to_tracking:
            return self.alias_to_tracking[val.upper()]
        return ""

    def _scan_tracking(self, val: str):
        if self.current_tracking and self._order_has_missing(self.current_tracking):
            self._set_qc_alert(f"Đơn {self.current_tracking} CHƯA KIỂM ĐỦ SỐ LƯỢNG! Hãy quét đủ hoặc bấm 'Nhận đủ đơn này'.", "ERROR")
            SoundService.speak("Lỗi thiếu hàng")
            return

        resolved = self._resolve_tracking_alias(val)
        if resolved:
            val = resolved

        if val in self.scanned_trackings:
            self._set_qc_alert(f"MÃ TRÙNG! Đơn {val} đã được scan trước đó.", "ERROR")
            SoundService.beep_error()
            return

        selected_wh = (self.cmb_wh.currentText() or "VNDL").strip().upper()

        # 1. Kiểm tra nhanh tiền tố ASN xem có lệch kho không
        val_up = val.upper().strip()
        if "RIVNDB" in val_up and selected_wh == "VNDL":
            self._handle_wrong_wh_error(val, "VNDB", selected_wh)
            return
        elif "RIVNDL" in val_up and selected_wh == "VNDB":
            self._handle_wrong_wh_error(val, "VNDL", selected_wh)
            return

        # 2. Kiểm tra nếu đơn đã có thông tin kho từ trước
        known_wh = self.tracking_to_wh.get(val)
        if known_wh and selected_wh and known_wh != selected_wh:
            self._handle_wrong_wh_error(val, known_wh, selected_wh)
            return

        items = self.expected_data.get(val, [])

        # 3. Nếu chưa có dữ liệu, tự động tra cứu WMS trong background thread (Non-blocking, chống Not Responding)
        has_session = self._has_valid_session()
        if not items and has_session:
            self._set_qc_alert(f"⏳ Đang tra cứu đơn {val} trên WMS Shopee (Chống lag / Not Responding)...", "INFO")
            # Nạp tạm dòng chờ và lưu ngay trạng thái để bảo vệ dữ liệu
            self.current_tracking = val
            self.scanned_trackings.add(val)
            self._add_qc_row(val, "— Đang tra cứu SKU từ WMS... —", 1, 0, "⏳ Đang kết nối WMS", "")
            self._refresh_qc_table()

            def fetch_worker():
                try:
                    client = WMSApiClient(self.session_cookies, self.session_csrf, self.api_patterns, selected_wh, is_fake=self.is_fake_mode)
                    asn, task_id, wms_items = client.fetch_order_skus(val)
                    detected_wh = client.active_wh
                    if asn:
                        if "RIVNDB" in asn.upper(): detected_wh = "VNDB"
                        elif "RIVNDL" in asn.upper(): detected_wh = "VNDL"
                    self.signals.order_lookup_done.emit(val, asn or "", task_id or "", wms_items or [], detected_wh or selected_wh)
                except Exception as e:
                    self.signals.order_lookup_error.emit(val, str(e))

            threading.Thread(target=fetch_worker, daemon=True).start()
            return

        self._process_scanned_tracking_items(val, items)

    def _on_order_lookup_done(self, val: str, asn: str, task_id: str, wms_items: list, detected_wh: str):
        # Xóa dòng placeholder tạm
        self.order_rows = [r for r in self.order_rows if not (r["tracking"] == val and "Đang tra cứu" in r["sku"])]

        selected_wh = (self.cmb_wh.currentText() or "VNDL").strip().upper()
        if detected_wh and selected_wh and detected_wh != selected_wh:
            self._handle_wrong_wh_error(val, detected_wh, selected_wh)
            self._refresh_qc_table()
            return

        if asn:
            self.tracking_to_asn[val] = asn
        if task_id:
            self.tracking_to_task_id[val] = task_id
        if wms_items:
            self.expected_data[val] = wms_items
            if asn and asn != val:
                self.alias_to_tracking[asn] = val
                self.alias_to_tracking[asn.upper()] = val
            for it in wms_items:
                s_code = it.get("sku", "")
                for bc in it.get("barcodes", []):
                    if bc and s_code:
                        self.upc_map[bc] = s_code
                        self.upc_map[bc.upper()] = s_code
            if detected_wh:
                self.tracking_to_wh[val] = detected_wh
                if asn: self.tracking_to_wh[asn] = detected_wh

        self._process_scanned_tracking_items(val, wms_items)

    def _on_order_lookup_error(self, val: str, err: str):
        self.order_rows = [r for r in self.order_rows if not (r["tracking"] == val and "Đang tra cứu" in r["sku"])]
        self._process_scanned_tracking_items(val, [])

    def _process_scanned_tracking_items(self, val: str, items: list):
        self.current_tracking = val
        self.scanned_trackings.add(val)

        total_skus = len(items)
        total_qty = sum(int(it.get("return_qty", 1)) for it in items)
        is_combo = (total_skus > 1) or (total_qty > 1)
        auto_fill = self.chk_auto_qty.isChecked()

        if items:
            for item in items:
                sku_b = item["sku"]
                item_name = item.get("item_name", "")
                ret_q = int(item.get("return_qty", 1))
                barcodes = list(item.get("barcodes", []))
                if "_" in sku_b:
                    for p in sku_b.split("_"):
                        if p.strip() and p.strip() not in barcodes:
                            barcodes.append(p.strip())

                recv_q = ret_q if auto_fill else 0
                chk_st = "Đủ ✓" if auto_fill else f"Chờ kiểm (0/{ret_q})"
                self._add_qc_row(val, sku_b, ret_q, recv_q, chk_st, "", is_combo=is_combo, item_name=item_name, barcodes=barcodes)

            if auto_fill:
                SoundService.speak("Đủ")
                self._set_qc_alert(f"✓ Đã nhận đủ đơn {val} ({total_qty} món)", "SUCCESS")
            else:
                if is_combo:
                    SoundService.speak(f"Đơn combo, {total_qty} món")
                    self._set_qc_alert(f"📦 ĐƠN COMBO [{val}] — Gồm {total_skus} mã SKU ({total_qty} món). Hãy bắn mã SKU từng món!", "COMBO")
                else:
                    SoundService.speak(f"Có {total_qty} món")
                    self._set_qc_alert(f"📦 ĐƠN HÀNG [{val}] — Số lượng: {total_qty} món. Hãy bắn mã SKU!", "INFO")
        else:
            self._add_qc_row(val, "— Chưa có data trên WMS —", 0, 0, "Không có data ⚠️", "")
            self._set_qc_alert(f"⚠️ Đơn {val}: Không có data trên hệ thống WMS!", "WARN")
            SoundService.speak("Không có data")
            SoundService.beep_error()

        self._refresh_qc_table()

    def _handle_wrong_wh_error(self, tracking: str, detected_wh: str, selected_wh: str):
        self.scanned_trackings.discard(tracking)
        self.current_tracking = ""
        self.ent_qc_scan.clear()
        self._set_qc_alert(f"❌ LỖI SAI KHO! Đơn {tracking} thuộc KHO {detected_wh}! (Bạn đang chọn kho {selected_wh})", "ERROR")
        SoundService.speak(f"Lỗi, đơn kho {detected_wh}")
        SoundService.beep_error()
        self._append_wms_log(f"⚠️ [LỖI SAI KHO] Đơn {tracking} thuộc kho {detected_wh}! -> Đã từ chối nhận!")
        self._refresh_qc_table()

    def _scan_sku(self, val: str):
        if not self.current_tracking:
            self._set_qc_alert("Chưa có mã đơn hàng! Hãy bắn Mã Vận Đơn của hộp trước.", "WARN")
            SoundService.beep_error()
            return

        val_clean = self._clean_code_str(val)
        mapped_sku = self.upc_map.get(val_clean) or self.upc_map.get(val_clean.upper()) or val_clean

        block_skus = self._get_block_skus()
        if val_clean in block_skus or mapped_sku in block_skus:
            self._set_qc_alert(f"SKU {mapped_sku}: BỊ CHẶN (Không mass check được)!", "ERROR")
            QMessageBox.warning(self, "SKU Bị Chặn", f"SKU: {mapped_sku}\n\nKhông mass check được!\nLiên hệ quản lý trực tiếp.")
            return

        matched_candidates = self._find_matching_sku_rows(self.current_tracking, val_clean)

        # Nếu chưa tìm thấy dòng khớp: Gọi API riqc/scan_sku_id để tra cứu đúng mã SKU chuẩn (is_abnormal = 0)
        if not matched_candidates:
            if not hasattr(self, "tracking_to_task_id"):
                self.tracking_to_task_id = {}
            if not hasattr(self, "tracking_to_asn"):
                self.tracking_to_asn = {}

            task_id = self.tracking_to_task_id.get(self.current_tracking, "")
            asn = self.tracking_to_asn.get(self.current_tracking, "")
            wh = (self.cmb_wh.currentText() or "VNDL").strip().upper()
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
                        # Xóa dòng lỗi lạ trước đó nếu có
                        self.order_rows = [r for r in self.order_rows if not (r["tracking"] == self.current_tracking and r["sku"] == val_clean and "Lỗi" in r["check"])]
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
                    print(f"[Resolve SKU Error]: {e}")

        matched = None
        if matched_candidates:
            matched = next((r for r in matched_candidates if isinstance(r["return_qty"], int) and r["receive_qty"] < r["return_qty"]), matched_candidates[0])

        if matched:
            matched["receive_qty"] += 1
            rq = matched["receive_qty"]
            eq = matched["return_qty"]
            sku_code = matched["sku"]

            if isinstance(eq, int) and rq > eq:
                matched["check"] = f"Lỗi/Dư ({rq}>{eq})"
                self.error_trackings.add(self.current_tracking)
                self._refresh_qc_table()
                self._set_qc_alert(f"CẢNH BÁO DƯ HÀNG! SKU {sku_code} đã quét {rq}/{eq} món!", "ERROR")
                SoundService.speak("Lỗi dư hàng")
                return

            elif isinstance(eq, int) and rq == eq:
                matched["check"] = "Đủ ✓"
                order_rows_curr = [r for r in self.order_rows if r["tracking"] == self.current_tracking]
                rem_skus = [r for r in order_rows_curr if isinstance(r["return_qty"], int) and r["receive_qty"] < r["return_qty"]]

                if not self._order_has_missing(self.current_tracking):
                    self.error_trackings.discard(self.current_tracking)

                self._refresh_qc_table()

                if not rem_skus:
                    SoundService.speak("Đủ")
                    self._set_qc_alert(f"✓ ĐÃ KIỂM ĐỦ 100% ĐƠN {self.current_tracking}! Hãy bắn mã đơn tiếp theo.", "SUCCESS")
                else:
                    SoundService.speak("Đủ món này")
                    self._set_qc_alert(f"✓ SKU {sku_code} ĐÃ ĐỦ ({rq}/{eq})! Đơn còn {len(rem_skus)} SKU cần kiểm.", "SUCCESS")
            else:
                matched["check"] = f"Đang kiểm {rq}/{eq}"
                self._refresh_qc_table()
                SoundService.speak("Có")
                self._set_qc_alert(f"🔍 Đang kiểm SKU {sku_code}: {rq}/{eq} món (Còn thiếu {eq - rq} món)", "INFO")
        else:
            self._add_qc_row(self.current_tracking, val_clean, 0, 1, "Lỗi/SKU lạ", "")
            self.error_trackings.add(self.current_tracking)
            self._refresh_qc_table()
            self._set_qc_alert(f"LỖI SAI MÓN! Mã SKU '{val_clean}' KHÔNG thuộc đơn hàng {self.current_tracking}!", "ERROR")
            SoundService.speak("Lỗi sai món")

    def _order_has_missing(self, tracking: str) -> bool:
        for r in self.order_rows:
            if r["tracking"] == tracking:
                eq = r["return_qty"]
                if isinstance(eq, int) and r["receive_qty"] != eq:
                    return True
        return False

    def _add_qc_row(self, tracking, sku, return_qty, receive_qty, check, wms_status="", is_combo=False, item_name="", barcodes=None):
        self._row_counter += 1
        self.order_rows.append({
            "tracking": tracking,
            "sku": sku,
            "item_name": item_name,
            "return_qty": return_qty,
            "receive_qty": receive_qty,
            "check": check,
            "wms_status": wms_status,
            "is_combo": is_combo,
            "barcodes": list(barcodes) if barcodes else [],
        })

    def _refresh_qc_table(self):
        self.tbl_qc.setRowCount(len(self.order_rows))
        total_recv = 0

        for idx, row in enumerate(self.order_rows):
            rq = row["receive_qty"]
            eq = row["return_qty"]
            chk = row["check"]
            wms_st = row["wms_status"]
            is_combo = row.get("is_combo", False)
            total_recv += rq if isinstance(rq, int) else 0

            item_stt = QTableWidgetItem(str(idx + 1))
            item_stt.setTextAlignment(Qt.AlignCenter)

            trk_str = f"[★ COMBO] {row['tracking']}" if is_combo else row["tracking"]
            item_trk = QTableWidgetItem(trk_str)
            item_trk.setFont(QFont("Segoe UI", 10, QFont.Bold if is_combo else QFont.Normal))

            sku_str = row["sku"]
            if row.get("item_name"):
                sku_str = f"{row['sku']} ({row['item_name']})"
            item_sku = QTableWidgetItem(sku_str)

            item_eq = QTableWidgetItem(str(eq))
            item_eq.setTextAlignment(Qt.AlignCenter)

            item_rq = QTableWidgetItem(str(rq))
            item_rq.setTextAlignment(Qt.AlignCenter)
            item_rq.setFont(QFont("Segoe UI", 10, QFont.Bold))

            item_chk = QTableWidgetItem(chk)
            item_chk.setTextAlignment(Qt.AlignCenter)

            item_wms = QTableWidgetItem(wms_st)
            item_wms.setTextAlignment(Qt.AlignCenter)

            # Màu sắc theo trạng thái
            bg = QColor("#ffffff")
            fg = QColor("#0f172a")
            chk_l = chk.lower()
            wms_l = wms_st.lower()

            if "lỗi" in chk_l or "lỗi" in wms_l or "sai" in chk_l or "dư" in chk_l:
                bg = QColor("#fee2e2")
                fg = QColor("#b91c1c")
            elif "wms" in wms_l and "ok" in wms_l:
                bg = QColor("#dbeafe")
                fg = QColor("#1e40af")
            elif "đủ" in chk_l or (isinstance(eq, int) and eq > 0 and rq == eq):
                bg = QColor("#dcfce7")
                fg = QColor("#15803d")
            elif 0 < rq < eq:
                bg = QColor("#fef9c3")
                fg = QColor("#854d0e")
            elif "không có data" in chk_l:
                bg = QColor("#fef3c7")
                fg = QColor("#b45309")

            for itm in [item_stt, item_trk, item_sku, item_eq, item_rq, item_chk, item_wms]:
                itm.setBackground(QBrush(bg))
                itm.setForeground(QBrush(fg))

            btn_del = QPushButton("✕ Xóa")
            btn_del.setMaximumWidth(65)
            btn_del.clicked.connect(lambda _, row_idx=idx: self._delete_qc_row(row_idx))

            self.tbl_qc.setItem(idx, 0, item_stt)
            self.tbl_qc.setItem(idx, 1, item_trk)
            self.tbl_qc.setItem(idx, 2, item_sku)
            self.tbl_qc.setItem(idx, 3, item_eq)
            self.tbl_qc.setItem(idx, 4, item_rq)
            self.tbl_qc.setItem(idx, 5, item_chk)
            self.tbl_qc.setItem(idx, 6, item_wms)
            self.tbl_qc.setCellWidget(idx, 7, btn_del)

        self.lbl_stat_ord.setText(f"Đơn đã scan: {len(self.scanned_trackings)}")
        self._auto_save_state()
        self.lbl_stat_sku.setText(f"SKU nhận: {total_recv}")

    def _delete_qc_row(self, row_idx: int):
        if 0 <= row_idx < len(self.order_rows):
            trk = self.order_rows[row_idx]["tracking"]
            del self.order_rows[row_idx]
            # Nếu hết SKU thuộc đơn này, xóa tracking khỏi scanned_trackings
            if not any(r["tracking"] == trk for r in self.order_rows):
                self.scanned_trackings.discard(trk)
                self.error_trackings.discard(trk)
                if self.current_tracking == trk:
                    self.current_tracking = ""
            self._refresh_qc_table()
            self.state_mgr.clear_qc()

    def _set_current_order_full(self):
        if not self.current_tracking:
            return
        for r in self.order_rows:
            if r["tracking"] == self.current_tracking:
                r["receive_qty"] = r["return_qty"]
                r["check"] = "Đủ ✓"
        self.error_trackings.discard(self.current_tracking)
        self._refresh_qc_table()
        SoundService.speak("Đủ")
        self._set_qc_alert(f"✓ Đã đặt toàn bộ SKU của đơn {self.current_tracking} về 'Đủ ✓'", "SUCCESS")

    def _on_table_double_clicked(self, index):
        row = index.row()
        if 0 <= row < len(self.order_rows):
            r = self.order_rows[row]
            # Double click để sửa số lượng nhận
            r["receive_qty"] = r["return_qty"]
            r["check"] = "Đủ ✓"
            self._refresh_qc_table()

    def _clear_data(self):
        if not self.order_rows:
            return
        if QMessageBox.question(self, "Xác nhận", "Bạn có chắc muốn xóa toàn bộ dữ liệu bảng QC?") == QMessageBox.Yes:
            self.order_rows.clear()
            self.scanned_trackings.clear()
            self.error_trackings.clear()
            self.current_tracking = ""
            self._refresh_qc_table()
            self.state_mgr.clear_qc()

    def _upload_file(self):
        path, _ = QFileDialog.getOpenFileName(self, "Chọn File In-Transit", "", "Excel Files (*.xlsx *.xls *.csv)")
        if path:
            self._parse_in_transit_file(path)

    def _parse_in_transit_file(self, path: str):
        try:
            df = pd.read_excel(path) if path.endswith((".xlsx", ".xls")) else pd.read_csv(path)
            # Tự động map cột và nạp expected_data
            col_trk = next((c for c in df.columns if any(k in str(c).lower() for k in ["tracking", "vận đơn", "sheet_id"])), df.columns[0])
            col_sku = next((c for c in df.columns if any(k in str(c).lower() for k in ["sku", "item_model"])), None)
            col_qty = next((c for c in df.columns if any(k in str(c).lower() for k in ["qty", "số lượng", "return"])), None)

            agg = {}
            for _, r in df.iterrows():
                t = self._clean_code_str(r[col_trk])
                if not t: continue
                s = self._clean_code_str(r[col_sku]) if col_sku else "SKU_ITEM"
                q = int(r[col_qty]) if col_qty and pd.notna(r[col_qty]) else 1
                agg.setdefault(t, []).append({"sku": s, "return_qty": q, "barcodes": []})

            self.expected_data = agg
            QMessageBox.information(self, "Thành công", f"Đã nạp {len(agg)} đơn hàng từ file!")
        except Exception as e:
            QMessageBox.critical(self, "Lỗi đọc file", str(e))

    def _export_qc_excel(self):
        if not self.order_rows:
            QMessageBox.information(self, "Thông báo", "Chưa có dữ liệu để xuất Excel!")
            return
        path, _ = QFileDialog.getSaveFileName(self, "Lưu Báo Cáo QC WMS", f"QC_WMS_{datetime.datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx", "Excel Files (*.xlsx)")
        if path:
            try:
                df = pd.DataFrame(self.order_rows)
                df.to_excel(path, index=False)
                QMessageBox.information(self, "Thành công", f"Đã xuất báo cáo thành công:\n{path}")
            except Exception as e:
                QMessageBox.critical(self, "Lỗi xuất Excel", str(e))

    # ── RUN WMS WORKER ────────────────────────────────────────
    def _start_wms_thread(self):
        if not self._has_valid_session():
            QMessageBox.warning(self, "Chưa có Session", "Chưa có Session WMS hợp lệ. Vui lòng bấm 'Mở Chrome Đăng Nhập WMS'.")
            return
        box_id = self.ent_box.text().strip()
        if not box_id and not self.is_fake_mode:
            QMessageBox.warning(self, "Thiếu Mã Box", "Vui lòng nhập Mã Box ID trước khi chạy!")
            return

        self._save_config()
        self.btn_wms.setEnabled(False)
        self.btn_stop.setEnabled(True)
        self.is_stopped = False
        wh = self.cmb_wh.currentText()
        threading.Thread(target=self._run_wms_worker, args=(box_id, wh), daemon=True).start()

    def _run_wms_worker(self, box_id: str, wh_code: str):
        log = lambda m: self.signals.log_wms.emit(m)
        log(f"Bắt đầu chạy WMS: Box={box_id} | Kho={wh_code}")

        valid_trackings = []
        seen = set()
        for r in self.order_rows:
            t = r["tracking"]
            if t not in seen and t not in self.error_trackings and "Lỗi" not in r["check"] and "OK" not in r["wms_status"]:
                seen.add(t)
                valid_trackings.append(t)

        if not valid_trackings:
            log("Không có đơn mới cần xử lý.")
            self.signals.wms_finished.emit()
            return

        client = WMSApiClient(self.session_cookies, self.session_csrf, self.api_patterns, wh_code, is_fake=self.is_fake_mode)
        success_cnt = fail_cnt = 0

        for idx, trk in enumerate(valid_trackings):
            if self.is_stopped:
                log("\nĐã dừng theo yêu cầu!")
                break

            items_for_order = [
                {"sku": r["sku"], "qty": r["receive_qty"] if r["receive_qty"] > 0 else r["return_qty"]}
                for r in self.order_rows if r["tracking"] == trk and "Lỗi" not in r["check"] and not r["sku"].startswith("---")
            ]
            if not items_for_order:
                continue

            known_asn = self.tracking_to_asn.get(trk, "")
            order_wh = self.tracking_to_wh.get(trk) or self.tracking_to_wh.get(known_asn)
            if order_wh and client.active_wh != order_wh:
                log(f"  [ĐỔI KHO] Đơn {trk} thuộc kho {order_wh} -> Chuyển phiên WMS sang {order_wh}...")
                client.switch_warehouse(order_wh)

            ok, msg = client.auto_process_order(trk, items_for_order, box_id, log_func=log, known_asn=known_asn)
            if ok:
                success_cnt += 1
                for r in self.order_rows:
                    if r["tracking"] == trk: r["wms_status"] = "WMS Hoàn tất (OK)"
            else:
                fail_cnt += 1
                for r in self.order_rows:
                    if r["tracking"] == trk: r["wms_status"] = f"Lỗi WMS ({msg[:20]})"

            self.signals.refresh_qc_table.emit()
            time.sleep(0.4)

        log("=" * 50)
        log(f"KẾT THÚC! Thành công: {success_cnt}/{len(valid_trackings)} | Thất bại: {fail_cnt}")
        self.signals.wms_finished.emit()

    def _on_wms_finished(self):
        self.btn_wms.setEnabled(True)
        self.btn_stop.setEnabled(False)

    def _stop_wms(self):
        self.is_stopped = True

    # ── WEB SYNC / CHROME CAPTURE ─────────────────────────────
    def _start_capture(self):
        if not PLAYWRIGHT_OK:
            QMessageBox.warning(self, "Lỗi", "Playwright chưa được cài đặt!")
            return
        self.btn_capture.setVisible(False)
        self.btn_finish_sync.setVisible(True)
        self.learner = APILearner(self.profile_path)
        self.learner.captured = {k: v for k, v in self.api_patterns.items()}
        self.learner.start_capture_thread(
            wh_code=self.cmb_wh.currentText(),
            on_progress=lambda n: None,
            on_done=lambda ok: self.signals.capture_done.emit(ok),
            on_log=lambda m: self.signals.log_wms.emit(m),
            on_order_captured=lambda ord_info: self.signals.web_order_captured.emit(ord_info)
        )

    def _stop_capture(self):
        if self.learner:
            self.learner.stop()
        self.btn_capture.setVisible(True)
        self.btn_finish_sync.setVisible(False)

    def _on_capture_done(self, ok: bool):
        self.btn_capture.setVisible(True)
        self.btn_finish_sync.setVisible(False)
        if self.learner and self.learner.cookies:
            self._save_api_patterns(self.learner)
        self._update_session_badge()

    def _on_web_order_captured(self, order_info: dict):
        trk = order_info.get("tracking") or order_info.get("inbound_id") or ""
        asn = order_info.get("inbound_id") or ""
        items = order_info.get("items") or []
        wh_code = order_info.get("wh_code") or ""
        if not trk or not items:
            return

        if wh_code:
            self.tracking_to_wh[trk] = wh_code
            if asn: self.tracking_to_wh[asn] = wh_code

        selected_wh = (self.cmb_wh.currentText() or "VNDL").strip().upper()
        if wh_code and selected_wh and wh_code != selected_wh:
            self._append_wms_log(f"⚠️ [WEB SYNC BỎ QUA] Đơn {trk} thuộc kho {wh_code} -> Không đưa vào lô {selected_wh}!")
            return

        if asn and asn != trk:
            self.alias_to_tracking[asn] = trk
            self.alias_to_tracking[asn.upper()] = trk
            self.tracking_to_asn[trk] = asn

        task_id = order_info.get("task_id") or ""
        if task_id:
            self.tracking_to_task_id[trk] = task_id
            if asn: self.tracking_to_task_id[asn] = task_id

        for it in items:
            s_code = it.get("sku", "")
            for bc in it.get("barcodes", []):
                if bc and s_code:
                    self.upc_map[bc] = s_code
                    self.upc_map[bc.upper()] = s_code

        self.expected_data[trk] = items
        if trk not in self.scanned_trackings:
            self._scan_tracking(trk)
            tot_q = sum(int(it.get("return_qty", 1)) for it in items)
            self._append_wms_log(f"⚡ [WMS Web Sync] Đã bắt đơn {trk}: {len(items)} SKU ({tot_q} món)")


def main():
    app = QApplication(sys.argv)
    window = ModernWMSApp()
    window.show()
    sys.exit(app.exec())


if __name__ == "__main__":
    main()

