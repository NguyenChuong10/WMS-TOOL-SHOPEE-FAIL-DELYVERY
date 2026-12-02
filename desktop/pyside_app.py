# =============================================================================
# Shopee WMS Smart RPA  –  v5.0 Turbo (PySide6 Ultra Modern Edition)
# Thiết kế hoàn toàn bằng PySide6 (Qt6):
#  • 3-Wave Concurrent Pipeline (QC -> Judge -> Receive) cho 50–100+ đơn vào Box
#  • Phân loại lỗi 3 Tầng + Box phụ (Fallback Box) + Cảnh báo Rổ vật lý
#  • Batch Paste 50–100 đơn, Bộ lọc kết quả, Tách lỗi sang Lô mới
#  • Giữ nguyên 100% logic: Nhận diện kho VNDL <-> VNDB, Auto-Arrive,
#    QC -> Judge -> Receive chuẩn 7 bước, lọc is_abnormal = 0
# =============================================================================

import os
import re
import sys
import json
import time
import datetime
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Optional
import pandas as pd

from PySide6.QtWidgets import (
    QApplication, QMainWindow, QWidget, QVBoxLayout, QHBoxLayout,
    QGridLayout, QLabel, QLineEdit, QPushButton, QComboBox, QCheckBox,
    QTabWidget, QTableWidget, QTableWidgetItem, QHeaderView, QTextEdit,
    QMessageBox, QFileDialog, QFrame, QAbstractItemView, QSizePolicy,
    QProgressBar, QDialog, QInputDialog, QSpinBox
)
from PySide6.QtCore import Qt, QTimer, Signal, QObject
from PySide6.QtGui import QFont, QColor, QBrush, QIcon

# Import logic RPA từ các module lõi hiện hữu
from config.settings import (
    PROJECT_ROOT,
    DATA_DIR,
    CONFIG_PATH,
    PATTERNS_PATH,
    PROFILE_DIR,
    SKU_BLOCK_PATH,
    SESSION_CACHE_PATH,
    QSS_STYLE_PATH,
    WMS_BASE,
    URL_ARRIVING,
    URL_QC,
    URL_RECEIVE,
    URL_JUDGE,
    REQUIRED_PATTERNS,
    DEFAULT_PATTERNS,
    PANDAS_OK,
    PLAYWRIGHT_OK,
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
    save_config_patch,
)
from core.sound_service import SoundService
from core.api_learner import APILearner
from core.wms_api_client import WMSApiClient
from core.session_state_manager import SessionStateManager
from core.warehouse_coordinator import WarehouseCoordinator
from core.scanned_history_manager import ScannedHistoryManager
from core.wave_pipeline import WaveConfig, WavePipelineEngine



class BatchContext:
    """Đại diện cho trạng thái độc lập của một Lô QC (Batch)."""

    def __init__(self, batch_num: int, quality_mode: str = "GOOD"):
        self.batch_num = batch_num
        self.quality_mode = "DAMAGE" if str(quality_mode).upper() == "DAMAGE" else "GOOD"
        self.name = f"🔴 Lô D{batch_num}" if self.quality_mode == "DAMAGE" else f"🟢 Lô {batch_num}"
        self.damage_type = DEFAULT_DAMAGE_TYPE
        self.damage_degree = DEFAULT_DAMAGE_DEGREE
        self.remark = ""
        self.box_id = ""
        self.fallback_box_id = ""
        self.auto_fallback = True
        self.is_box_locked = False
        self.wh_code = "VNDL"
        self.order_rows = []
        self.scanned_trackings = set()
        self.error_trackings = set()
        self.current_tracking = ""
        self._row_counter = 0
        self.is_running = False
        self.is_stopped = False
        self.cancel_event = None
        self.status_text = "Sẵn sàng"
        self.progress_pct = 0
        self.progress_label = ""
        self.filter_mode = "all"
        self.last_summary = None
        self.has_unread_result = False
        self.order_checkpoints = {}
        self.queued_run_opts = None
        self.success_cnt = 0
        self.fail_cnt = 0

    def to_dict(self):
        return {
            "batch_num": self.batch_num,
            "name": self.name,
            "quality_mode": getattr(self, "quality_mode", "GOOD"),
            "damage_type": int(getattr(self, "damage_type", DEFAULT_DAMAGE_TYPE) or DEFAULT_DAMAGE_TYPE),
            "damage_degree": int(getattr(self, "damage_degree", DEFAULT_DAMAGE_DEGREE) or DEFAULT_DAMAGE_DEGREE),
            "remark": getattr(self, "remark", ""),
            "box_id": self.box_id,
            "fallback_box_id": getattr(self, "fallback_box_id", ""),
            "auto_fallback": getattr(self, "auto_fallback", True),
            "is_box_locked": getattr(self, "is_box_locked", False),
            "wh_code": self.wh_code,
            "order_rows": self.order_rows,
            "scanned_trackings": list(self.scanned_trackings),
            "error_trackings": list(self.error_trackings),
            "current_tracking": self.current_tracking,
            "_row_counter": self._row_counter,
            "order_checkpoints": getattr(self, "order_checkpoints", {}),
            "is_running": False,
            "status_text": "Sẵn sàng" if self.status_text in ["Đang xử lý...", "Đang chạy", "Đang dừng..."] else self.status_text,
        }

    @classmethod
    def from_dict(cls, data: dict):
        q_mode = data.get("quality_mode", "GOOD")
        b = cls(data.get("batch_num", 1), quality_mode=q_mode)
        b.name = data.get("name", f"🔴 Lô D{b.batch_num}" if b.quality_mode == "DAMAGE" else f"🟢 Lô {b.batch_num}")
        b.damage_type = int(data.get("damage_type", DEFAULT_DAMAGE_TYPE) or DEFAULT_DAMAGE_TYPE)
        b.damage_degree = int(data.get("damage_degree", DEFAULT_DAMAGE_DEGREE) or DEFAULT_DAMAGE_DEGREE)
        b.remark = data.get("remark", "")
        b.box_id = data.get("box_id", "")
        b.fallback_box_id = data.get("fallback_box_id", "")
        b.auto_fallback = data.get("auto_fallback", True)
        b.is_box_locked = data.get("is_box_locked", False)
        b.wh_code = data.get("wh_code", "VNDL")
        b.order_rows = data.get("order_rows", [])
        b.scanned_trackings = set(data.get("scanned_trackings", []))
        b.error_trackings = set(data.get("error_trackings", []))
        b.current_tracking = data.get("current_tracking", "")
        b._row_counter = data.get("_row_counter", len(b.order_rows))
        b.order_checkpoints = dict(data.get("order_checkpoints") or {})
        b.status_text = data.get("status_text", "Sẵn sàng")
        b.is_running = False
        b.is_stopped = False
        b.cancel_event = None
        return b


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
    batch_status_changed = Signal(int, str)
    batch_row_updated = Signal(int, int, bool, str)
    batch_finished = Signal(int, int, int)
    batch_queue_ready = Signal(int, str, str)
    pipeline_event = Signal(dict)
    bulk_import_done = Signal(int, list, bool)


class ModernWMSApp(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("Shopee WMS Smart RPA  –  v5.0 Turbo (PySide6 Edition)")
        self.resize(1460, 950)
        self.setMinimumSize(1200, 780)

        self.signals = WorkerSignals()
        self._bind_signals()

        self.base_dir = PROJECT_ROOT
        self.data_dir = DATA_DIR
        self.config_path = CONFIG_PATH
        self.patterns_path = PATTERNS_PATH
        self.profile_path = PROFILE_DIR
        self.block_path = SKU_BLOCK_PATH
        self.state_cache_path = SESSION_CACHE_PATH
        self.state_mgr = SessionStateManager(self.state_cache_path)
        self.history_mgr = ScannedHistoryManager(self.data_dir)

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
        self._visible_row_indices = []
        self._row_counter = 0
        self.current_tracking = ""
        self.scanned_trackings = set()
        self.error_trackings = set()
        self.upc_map = {}
        self.alias_to_tracking = {}
        self.tracking_to_wh = {}
        self.tracking_to_asn = {}
        self.tracking_to_task_id = {}

        # Coordinator & Multi-batch state
        self.coordinator = WarehouseCoordinator()
        self.coordinator.on_queue_ready_callback = lambda b_id, wh, box: self.signals.batch_queue_ready.emit(b_id, wh, box)
        self.batches = [BatchContext(1)]
        self.active_batch_idx = 0
        self.order_rows = self.batches[0].order_rows
        self.scanned_trackings = self.batches[0].scanned_trackings
        self.error_trackings = self.batches[0].error_trackings
        self.current_batch_num = 1

        # UI Coalescing timer (100ms) cho luồng Turbo 50-100+ đơn không giật lag
        self._dirty_batches = set()
        self._ui_coalesce_timer = QTimer(self)
        self._ui_coalesce_timer.setInterval(100)
        self._ui_coalesce_timer.timeout.connect(self._flush_dirty_batches)
        self._ui_coalesce_timer.start()

        self._load_qss()
        self._build_ui()
        self._load_saved_config()
        self._load_api_patterns()
        self._load_sku_block()
        self._update_session_badge()
        self._load_cached_session_state()

    def _load_qss(self):
        qss_file = QSS_STYLE_PATH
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
        self.signals.batch_queue_ready.connect(self._on_coordinator_queue_ready)
        self.signals.batch_row_updated.connect(self._on_batch_row_updated)
        self.signals.batch_finished.connect(self._on_batch_finished)
        self.signals.batch_status_changed.connect(self._on_batch_status_changed)
        self.signals.pipeline_event.connect(self._handle_pipeline_event)
        self.signals.bulk_import_done.connect(self._on_bulk_import_done)

    # =========================================================================
    # UI BUILDER
    # =========================================================================
    def _build_ui(self):
        self._qc_page_mode = "GOOD"
        self._last_batch_idx_by_mode = {"GOOD": 0, "DAMAGE": None}
        central = QWidget()
        self.setCentralWidget(central)
        root_layout = QVBoxLayout(central)
        root_layout.setContentsMargins(14, 10, 14, 12)
        root_layout.setSpacing(10)

        # ── 1. Top Header Bar ─────────────────────────────────────
        root_layout.addWidget(self._create_top_bar())

        # ── 2. Main Tabbed Workspace (Arriving, QC Good, QC Damage) ─
        self.main_tabs = QTabWidget()
        self.main_tabs.addTab(self._create_arriving_tab(), "  📥 1. ARRIVING (Nhận Bàn Giao)  ")

        self._tab_qc_good_holder = QWidget()
        self._lay_qc_good = QVBoxLayout(self._tab_qc_good_holder)
        self._lay_qc_good.setContentsMargins(0, 0, 0, 0)

        self._tab_qc_dmg_holder = QWidget()
        self._lay_qc_dmg = QVBoxLayout(self._tab_qc_dmg_holder)
        self._lay_qc_dmg.setContentsMargins(0, 0, 0, 0)

        self.qc_workspace_widget = self._create_qc_tab()
        self._lay_qc_good.addWidget(self.qc_workspace_widget)

        self.main_tabs.addTab(self._tab_qc_good_holder, "  🟢 2. QC → JUDGE → RECEIVE (Good - Rổ Lẻ)  ")
        self.main_tabs.addTab(self._tab_qc_dmg_holder, "  🔴 3. QC → JUDGE → RECEIVE (Damage - Rổ Chẵn)  ")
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
        self.cmb_task.addItems(["Arriving", "QC-Judge-Receive", "QC-Judge-Receive (Damage)"])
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
        self.btn_arr_stop.clicked.connect(self._stop_arriving_wms)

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

        self.lbl_box_title = QLabel("Mã Box ID:")
        self.lbl_box_title.setFont(QFont("Segoe UI", 9, QFont.Bold))

        h_box_wrapper = QHBoxLayout()
        h_box_wrapper.setContentsMargins(0, 0, 0, 0)
        h_box_wrapper.setSpacing(4)

        self.ent_box = QLineEdit()
        self.ent_box.setPlaceholderText("VD: rib00123")
        self.ent_box.setMaximumWidth(102)
        self.ent_box.textChanged.connect(self._update_box_parity_badge)

        self.cmb_box_preset = QComboBox()
        self.cmb_box_preset.addItems(["Rổ Lẻ VNDL..."] + list(GOOD_BOX_PRESETS.get("VNDL", [])))
        self.cmb_box_preset.setMaximumWidth(115)
        self.cmb_box_preset.currentTextChanged.connect(self._on_pick_box_preset)

        self.lbl_box_parity = QLabel("🟢 Rổ Lẻ")
        self.lbl_box_parity.setStyleSheet("background: #dcfce7; color: #166534; border-radius: 5px; padding: 3px 6px; font-weight: bold; font-size: 10px;")

        self.btn_lock_box = QPushButton("🔓 Khóa")
        self.btn_lock_box.setCursor(Qt.PointingHandCursor)
        self.btn_lock_box.setStyleSheet("background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 8px; font-weight: bold; font-size: 11px;")
        self.btn_lock_box.clicked.connect(self._toggle_lock_box)

        h_box_wrapper.addWidget(self.ent_box)
        h_box_wrapper.addWidget(self.cmb_box_preset)
        h_box_wrapper.addWidget(self.lbl_box_parity)
        h_box_wrapper.addWidget(self.btn_lock_box)

        lbl_s = QLabel("BẮN MÃ QC TẠI ĐÂY:")
        lbl_s.setFont(QFont("Segoe UI", 10, QFont.Bold))
        lbl_s.setStyleSheet("color: #2563eb;")
        self.ent_qc_scan = QLineEdit()
        self.ent_qc_scan.setObjectName("scanInput")
        self.ent_qc_scan.setPlaceholderText("Quét Mã Vận Đơn hộp → Quét mã SKU từng món...")
        self.ent_qc_scan.returnPressed.connect(self._on_qc_scan)

        l_scan.addWidget(self.lbl_box_title, 0, 0)
        l_scan.addLayout(h_box_wrapper, 0, 1)
        l_scan.addWidget(lbl_s, 0, 2)
        l_scan.addWidget(self.ent_qc_scan, 0, 3)

        # Row 0b: Box phụ (Fallback Box cho lỗi Similar SKU) + Cấu hình Turbo 3-Wave
        h_turbo = QHBoxLayout()
        h_turbo.setSpacing(6)

        lbl_fb = QLabel("Box phụ:")
        lbl_fb.setFont(QFont("Segoe UI", 9, QFont.Bold))
        lbl_fb.setStyleSheet("color: #7c3aed;")
        self.ent_fallback_box = QLineEdit()
        self.ent_fallback_box.setPlaceholderText("VD: rib03309 (Similar SKU)")
        self.ent_fallback_box.setMaximumWidth(155)

        self.chk_auto_fallback = QCheckBox("Tự đẩy Similar SKU → Box phụ")
        self.chk_auto_fallback.setChecked(True)
        self.chk_auto_fallback.setFont(QFont("Segoe UI", 9))

        lbl_w = QLabel("⚡ Turbo Luồng:")
        lbl_w.setFont(QFont("Segoe UI", 9, QFont.Bold))
        lbl_w.setStyleSheet("color: #0284c7;")

        self.spn_qc_w = QSpinBox()
        self.spn_qc_w.setRange(1, 12)
        self.spn_qc_w.setValue(TURBO_QC_WORKERS)
        self.spn_qc_w.setPrefix("QC:")
        self.spn_qc_w.setMaximumWidth(68)

        self.spn_judge_w = QSpinBox()
        self.spn_judge_w.setRange(1, 12)
        self.spn_judge_w.setValue(TURBO_JUDGE_WORKERS)
        self.spn_judge_w.setPrefix("Jg:")
        self.spn_judge_w.setMaximumWidth(68)

        self.spn_rcv_w = QSpinBox()
        self.spn_rcv_w.setRange(1, 6)
        self.spn_rcv_w.setValue(TURBO_RECEIVE_WORKERS)
        self.spn_rcv_w.setPrefix("Rcv:")
        self.spn_rcv_w.setMaximumWidth(74)

        h_turbo.addWidget(lbl_fb)
        h_turbo.addWidget(self.ent_fallback_box)
        h_turbo.addWidget(self.chk_auto_fallback)
        h_turbo.addStretch(1)
        h_turbo.addWidget(lbl_w)
        h_turbo.addWidget(self.spn_qc_w)
        h_turbo.addWidget(self.spn_judge_w)
        h_turbo.addWidget(self.spn_rcv_w)
        l_scan.addLayout(h_turbo, 1, 0, 1, 4)

        # Row 0c: Thanh Cấu Hình Hàng Damage (Hiện khi chọn trang QC-Judge-Receive (Damage))
        self.frm_damage_bar = QFrame()
        self.frm_damage_bar.setStyleSheet("QFrame { background: #fef2f2; border: 1px solid #fca5a5; border-radius: 6px; }")
        v_dmg = QVBoxLayout(self.frm_damage_bar)
        v_dmg.setContentsMargins(8, 5, 8, 5)
        v_dmg.setSpacing(4)

        h_dmg1 = QHBoxLayout()
        h_dmg1.setSpacing(6)
        lbl_dmg_hdr = QLabel("🔴 QC DAMAGE (RỔ CHẴN):")
        lbl_dmg_hdr.setFont(QFont("Segoe UI", 9, QFont.Bold))
        lbl_dmg_hdr.setStyleSheet("color: #991b1b; border: none;")

        lbl_dt = QLabel("Loại hư hỏng:")
        lbl_dt.setStyleSheet("color: #7f1d1d; font-weight: bold; border: none;")
        self.cmb_damage_type = QComboBox()
        for code, label in DAMAGE_TYPES:
            self.cmb_damage_type.addItem(label, code)
        idx_dt = next((i for i, (c, _) in enumerate(DAMAGE_TYPES) if c == DEFAULT_DAMAGE_TYPE), 0)
        self.cmb_damage_type.setCurrentIndex(idx_dt)
        self.cmb_damage_type.currentIndexChanged.connect(self._on_damage_preset_changed)

        lbl_dd = QLabel("Mức độ (%):")
        lbl_dd.setStyleSheet("color: #7f1d1d; font-weight: bold; border: none;")
        self.cmb_damage_degree = QComboBox()
        for code, label in DAMAGE_DEGREES:
            self.cmb_damage_degree.addItem(label, code)
        idx_dd = next((i for i, (c, _) in enumerate(DAMAGE_DEGREES) if c == DEFAULT_DAMAGE_DEGREE), 0)
        self.cmb_damage_degree.setCurrentIndex(idx_dd)
        self.cmb_damage_degree.currentIndexChanged.connect(self._on_damage_preset_changed)

        self.btn_apply_dmg_batch = QPushButton("⚡ Áp cho cả Lô")
        self.btn_apply_dmg_batch.setStyleSheet("background: #dc2626; color: #ffffff; border-radius: 5px; padding: 3px 10px; font-weight: bold; font-size: 11px;")
        self.btn_apply_dmg_batch.clicked.connect(self._apply_damage_preset_to_active_batch)

        h_dmg1.addWidget(lbl_dmg_hdr)
        h_dmg1.addWidget(lbl_dt)
        h_dmg1.addWidget(self.cmb_damage_type, 1)
        h_dmg1.addWidget(lbl_dd)
        h_dmg1.addWidget(self.cmb_damage_degree)
        h_dmg1.addWidget(self.btn_apply_dmg_batch)
        v_dmg.addLayout(h_dmg1)

        h_dmg2 = QHBoxLayout()
        h_dmg2.setSpacing(5)
        lbl_rm = QLabel("📝 Remark:")
        lbl_rm.setStyleSheet("color: #7f1d1d; font-weight: bold; border: none;")
        self.ent_damage_remark = QLineEdit()
        self.ent_damage_remark.setPlaceholderText("Ghi chú tình trạng hư hỏng (Remark)...")
        self.ent_damage_remark.setStyleSheet("background: #ffffff; border: 1px solid #fca5a5; border-radius: 4px; padding: 2px 6px;")
        self.ent_damage_remark.textChanged.connect(self._on_damage_preset_changed)
        h_dmg2.addWidget(lbl_rm)
        h_dmg2.addWidget(self.ent_damage_remark, 1)

        for chip_txt in REMARK_QUICK_PRESETS[:5]:
            b_chip = QPushButton(chip_txt)
            b_chip.setCursor(Qt.PointingHandCursor)
            b_chip.setStyleSheet("background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; border-radius: 4px; padding: 2px 6px; font-size: 10px; font-weight: bold;")
            b_chip.clicked.connect(lambda checked=False, t=chip_txt: self.ent_damage_remark.setText(t))
            h_dmg2.addWidget(b_chip)
        v_dmg.addLayout(h_dmg2)

        self.frm_damage_bar.setVisible(False)
        l_scan.addWidget(self.frm_damage_bar, 2, 0, 1, 4)

        # Action Buttons Row
        h_act = QHBoxLayout()
        self.btn_web_sync = QPushButton("⚡ Đang Sync Web (Live)")
        self.btn_web_sync.setObjectName("btnSuccess")
        self.btn_web_sync.clicked.connect(self._start_capture)

        self.btn_import_excel = QPushButton("↑ Tải File In-Transit")
        self.btn_import_excel.setObjectName("btnInfo")
        self.btn_import_excel.clicked.connect(self._upload_file)

        self.btn_batch_paste = QPushButton("📋 Dán Loạt (50-100)")
        self.btn_batch_paste.setObjectName("btnInfo")
        self.btn_batch_paste.clicked.connect(self._open_batch_paste_dialog)

        self.btn_load_from_file = QPushButton("⚡ Nạp từ File")
        self.btn_load_from_file.setObjectName("btnSuccess")
        self.btn_load_from_file.clicked.connect(self._load_orders_from_intransit_file)

        self.btn_clear_data = QPushButton("✕ Xóa Data")
        self.btn_clear_data.setObjectName("btnDanger")
        self.btn_clear_data.clicked.connect(self._clear_data)

        self.chk_auto_qty = QCheckBox("Tự động nhận đủ SL khi quét hộp")
        self.chk_auto_qty.setFont(QFont("Segoe UI", 9))

        self.btn_fill_curr = QPushButton("✓ NHẬN ĐỦ ĐƠN NÀY")
        self.btn_fill_curr.setObjectName("btnSuccess")
        self.btn_fill_curr.clicked.connect(self._set_current_order_full)

        self.btn_wms = QPushButton("▶  RUN WMS TURBO (3-WAVE)")
        self.btn_wms.setObjectName("btnPrimary")
        self.btn_wms.setMinimumHeight(34)
        self.btn_wms.clicked.connect(lambda: self._start_wms_thread())

        self.btn_stop = QPushButton("■  DỪNG")
        self.btn_stop.setObjectName("btnDanger")
        self.btn_stop.setEnabled(False)
        self.btn_stop.clicked.connect(self._stop_wms)

        h_act.addWidget(self.btn_web_sync)
        h_act.addWidget(self.btn_import_excel)
        h_act.addWidget(self.btn_batch_paste)
        h_act.addWidget(self.btn_load_from_file)
        h_act.addWidget(self.btn_clear_data)
        h_act.addWidget(self.chk_auto_qty)
        h_act.addStretch(1)

        l_scan.addLayout(h_act, 3, 0, 1, 4)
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

        # Batch Bar (Điều hướng Lô 1, Lô 2, ...)
        card_batch = QFrame()
        card_batch.setObjectName("cardBatchBar")
        card_batch.setStyleSheet("""
            QFrame#cardBatchBar {
                background: #ffffff;
                border: 1px solid #e2e8f0;
                border-radius: 8px;
                padding: 4px 8px;
            }
            QPushButton.btnBatchPill {
                background: #f1f5f9;
                color: #334155;
                border: 1px solid #cbd5e1;
                border-radius: 6px;
                padding: 5px 12px;
                font-weight: 600;
                font-size: 11px;
            }
            QPushButton.btnBatchPill:hover {
                background: #e2e8f0;
                color: #0f172a;
            }
            QPushButton.btnBatchPillActive {
                background: #2563eb;
                color: #ffffff;
                border: 1px solid #1d4ed8;
                border-radius: 6px;
                padding: 5px 12px;
                font-weight: bold;
                font-size: 11px;
            }
            QPushButton.btnBatchPillRunning {
                background: #059669;
                color: #ffffff;
                border: 1px solid #047857;
                border-radius: 6px;
                padding: 5px 12px;
                font-weight: bold;
                font-size: 11px;
            }
            QPushButton.btnBatchPillQueued {
                background: #d97706;
                color: #ffffff;
                border: 1px solid #b45309;
                border-radius: 6px;
                padding: 5px 12px;
                font-weight: bold;
                font-size: 11px;
            }
        """)
        h_batch = QHBoxLayout(card_batch)
        h_batch.setContentsMargins(6, 4, 6, 4)
        h_batch.setSpacing(8)

        lbl_batch_title = QLabel("DANH SÁCH LÔ:")
        lbl_batch_title.setFont(QFont("Segoe UI", 9, QFont.Bold))
        lbl_batch_title.setStyleSheet("color: #64748b;")
        h_batch.addWidget(lbl_batch_title)

        self.frm_batch_pills = QWidget()
        self.lay_batch_pills = QHBoxLayout(self.frm_batch_pills)
        self.lay_batch_pills.setContentsMargins(0, 0, 0, 0)
        self.lay_batch_pills.setSpacing(6)
        h_batch.addWidget(self.frm_batch_pills)

        self.btn_add_batch = QPushButton("+ Thêm Lô")
        self.btn_add_batch.setObjectName("btnBatchAdd")
        self.btn_add_batch.setStyleSheet("background: #ecfdf5; color: #059669; border: 1px dashed #10b981; border-radius: 6px; padding: 5px 10px; font-weight: bold;")
        self.btn_add_batch.clicked.connect(self._add_new_batch)
        h_batch.addWidget(self.btn_add_batch)

        self.btn_del_batch = QPushButton("✕ Xóa Lô")
        self.btn_del_batch.setObjectName("btnBatchDel")
        self.btn_del_batch.setStyleSheet("background: #fef2f2; color: #dc2626; border: 1px solid #fca5a5; border-radius: 6px; padding: 5px 10px; font-weight: bold;")
        self.btn_del_batch.clicked.connect(self._delete_current_batch)
        h_batch.addWidget(self.btn_del_batch)

        h_batch.addStretch(1)

        self.lbl_batch_status_info = QLabel("[Lô 1] 0 đơn hàng | Sẵn sàng")
        self.lbl_batch_status_info.setFont(QFont("Segoe UI", 9, QFont.Bold))
        self.lbl_batch_status_info.setStyleSheet("color: #2563eb;")
        h_batch.addWidget(self.lbl_batch_status_info)

        lay.addWidget(card_batch)

        # Per-Batch Progress Strip (Wave 1/2/3a/Retry/3b)
        h_prog = QHBoxLayout()
        h_prog.setSpacing(8)
        self.lbl_wave_status = QLabel("⚡ Sẵn sàng Turbo 3-Wave Pipeline")
        self.lbl_wave_status.setFont(QFont("Segoe UI", 9, QFont.Bold))
        self.lbl_wave_status.setStyleSheet("color: #334155;")
        self.prg_batch = QProgressBar()
        self.prg_batch.setRange(0, 100)
        self.prg_batch.setValue(0)
        self.prg_batch.setMaximumHeight(16)
        self.prg_batch.setTextVisible(True)
        self.prg_batch.setStyleSheet(
            "QProgressBar { border: 1px solid #cbd5e1; border-radius: 6px; background: #f1f5f9; text-align: center; font-size: 10px; font-weight: bold; }"
            "QProgressBar::chunk { background: qlineargradient(x1:0, y1:0, x2:1, y2:0, stop:0 #2563eb, stop:1 #10b981); border-radius: 5px; }"
        )
        h_prog.addWidget(self.lbl_wave_status, 1)
        h_prog.addWidget(self.prg_batch, 1)
        lay.addLayout(h_prog)

        # Filter Pills + Recovery Action Bar
        h_filt = QHBoxLayout()
        h_filt.setSpacing(5)
        self._filter_buttons = {}
        filter_defs = [
            ("all", "Tất cả"),
            ("ok", "✅ OK"),
            ("fallback", "📦 Box phụ"),
            ("deferred", "🟠 Chờ Box"),
            ("error", "🔴 Lỗi"),
            ("pending", "⏳ Chưa chạy"),
        ]
        for fk, flabel in filter_defs:
            fb = QPushButton(flabel)
            fb.setCursor(Qt.PointingHandCursor)
            fb.setMinimumHeight(26)
            fb.clicked.connect(lambda checked=False, k=fk: self._set_batch_filter(k))
            self._filter_buttons[fk] = fb
            h_filt.addWidget(fb)

        h_filt.addStretch(1)

        self.btn_retry_failed = QPushButton("🔄 Chạy lại lỗi")
        self.btn_retry_failed.setStyleSheet("background: #fffbeb; color: #b45309; border: 1px solid #fbbf24; border-radius: 6px; padding: 4px 10px; font-weight: bold; font-size: 11px;")
        self.btn_retry_failed.clicked.connect(lambda: self._start_wms_thread(retry_failed_only=True))
        h_filt.addWidget(self.btn_retry_failed)

        self.btn_split_failed = QPushButton("✂️ Tách lỗi → Lô mới")
        self.btn_split_failed.setStyleSheet("background: #f5f3ff; color: #6d28d9; border: 1px solid #c4b5fd; border-radius: 6px; padding: 4px 10px; font-weight: bold; font-size: 11px;")
        self.btn_split_failed.clicked.connect(lambda: self._split_failed_orders_to_new_batch())
        h_filt.addWidget(self.btn_split_failed)

        self.btn_open_summary = QPushButton("📊 Tóm tắt Lô")
        self.btn_open_summary.setStyleSheet("background: #eff6ff; color: #1d4ed8; border: 1px solid #93c5fd; border-radius: 6px; padding: 4px 10px; font-weight: bold; font-size: 11px;")
        self.btn_open_summary.clicked.connect(lambda: self._show_batch_summary_dialog(self.get_active_batch()))
        h_filt.addWidget(self.btn_open_summary)

        lay.addLayout(h_filt)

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
        h_bot.addWidget(self.btn_fill_curr)
        h_bot.addWidget(self.btn_stop)
        h_bot.addWidget(self.btn_wms)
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
        self.cmb_task.blockSignals(True)
        self.cmb_task.setCurrentIndex(idx)
        self.cmb_task.blockSignals(False)
        if idx == 0:
            self.ent_arr_scan.setFocus()
        elif idx == 1:
            if hasattr(self, "qc_workspace_widget") and hasattr(self, "_lay_qc_good"):
                self._lay_qc_good.addWidget(self.qc_workspace_widget)
            self._switch_qc_page_mode("GOOD")
            self.ent_qc_scan.setFocus()
        elif idx == 2:
            if hasattr(self, "qc_workspace_widget") and hasattr(self, "_lay_qc_dmg"):
                self._lay_qc_dmg.addWidget(self.qc_workspace_widget)
            self._switch_qc_page_mode("DAMAGE")
            self.ent_qc_scan.setFocus()

    def _on_wh_changed(self, val: str):
        curr = self.get_active_batch() if hasattr(self, "batches") and self.batches else None
        if curr and curr.is_running and curr.wh_code and val != curr.wh_code:
            self.cmb_wh.blockSignals(True)
            self.cmb_wh.setCurrentText(curr.wh_code)
            self.cmb_wh.blockSignals(False)
            self._set_qc_alert(f"⚠️ Không thể đổi kho khi {curr.name} đang chạy WMS!", "WARN")
            return
        if curr:
            curr.wh_code = val.strip() or "VNDL"
        self._refresh_box_preset_options()
        self._update_box_parity_badge()
        self._save_config()

    # ── Dual-Workspace (Good vs Damage) & Odd/Even Box Parity Helpers (v5.1) ──
    def _get_selected_damage_type(self) -> int:
        if hasattr(self, "cmb_damage_type"):
            data = self.cmb_damage_type.currentData()
            if data is not None:
                return int(data)
            try:
                return int(self.cmb_damage_type.currentText().split(" - ")[0].strip())
            except Exception:
                pass
        return DEFAULT_DAMAGE_TYPE

    def _get_selected_damage_degree(self) -> int:
        if hasattr(self, "cmb_damage_degree"):
            data = self.cmb_damage_degree.currentData()
            if data is not None:
                return int(data)
            try:
                return int(self.cmb_damage_degree.currentText().split(" - ")[0].strip())
            except Exception:
                pass
        return DEFAULT_DAMAGE_DEGREE

    def _get_selected_damage_remark(self) -> str:
        if hasattr(self, "ent_damage_remark"):
            return self.ent_damage_remark.text().strip()
        return ""

    def _on_damage_preset_changed(self, *args):
        curr = self.get_active_batch()
        if getattr(curr, "quality_mode", "GOOD") == "DAMAGE":
            curr.damage_type = self._get_selected_damage_type()
            curr.damage_degree = self._get_selected_damage_degree()
            curr.remark = self._get_selected_damage_remark()

    def _apply_damage_preset_to_active_batch(self):
        curr = self.get_active_batch()
        d_type = self._get_selected_damage_type()
        d_deg = self._get_selected_damage_degree()
        d_rem = self._get_selected_damage_remark()
        curr.quality_mode = "DAMAGE"
        curr.damage_type = d_type
        curr.damage_degree = d_deg
        curr.remark = d_rem
        updated = 0
        for r in curr.order_rows:
            if r.get("wms_state") not in ("DONE_PRIMARY", "DONE_FALLBACK") and "OK" not in str(r.get("wms_status", "")):
                r["sku_quality"] = 1
                r["damage_type"] = d_type
                r["damage_degree"] = d_deg
                r["remark"] = d_rem
                updated += 1
        self._refresh_qc_table(save_state=True)
        badge = format_damage_badge(d_type, d_deg, d_rem)
        self._set_qc_alert(f"⚡ Đã áp dụng cấu hình Damage [{badge}] cho {updated} dòng SKU trong {curr.name}!", "SUCCESS")

    def _refresh_box_preset_options(self):
        if not hasattr(self, "cmb_box_preset"):
            return
        wh = (self.cmb_wh.currentText() if hasattr(self, "cmb_wh") else "VNDL").strip().upper()
        is_dmg = getattr(self, "_qc_page_mode", "GOOD") == "DAMAGE"
        header = f"Rổ Chẵn {wh}..." if is_dmg else f"Rổ Lẻ {wh}..."
        boxes = list(DAMAGE_BOX_PRESETS.get(wh, DAMAGE_BOX_PRESETS["VNDL"])) if is_dmg else list(GOOD_BOX_PRESETS.get(wh, GOOD_BOX_PRESETS["VNDL"]))
        self.cmb_box_preset.blockSignals(True)
        self.cmb_box_preset.clear()
        self.cmb_box_preset.addItems([header] + boxes)
        self.cmb_box_preset.setCurrentIndex(0)
        self.cmb_box_preset.blockSignals(False)

    def _on_pick_box_preset(self, val: str):
        if not val or "..." in val:
            return
        curr = self.get_active_batch()
        if getattr(curr, "is_box_locked", False) or curr.is_running:
            self._set_qc_alert("⚠️ Mã Box hiện đang khóa hoặc đang chạy! Mở khóa trước khi đổi rổ.", "WARN")
            self._refresh_box_preset_options()
            return
        self.ent_box.setText(val.strip().upper())
        curr.box_id = val.strip().upper()
        self._update_box_parity_badge()
        self._refresh_box_preset_options()

    def _update_box_parity_badge(self, *args):
        if not hasattr(self, "lbl_box_parity") or not hasattr(self, "ent_box"):
            return
        box_val = self.ent_box.text().strip().upper()
        is_dmg = getattr(self, "_qc_page_mode", "GOOD") == "DAMAGE"
        if not box_val:
            if is_dmg:
                self.lbl_box_parity.setText("🔴 Cần Rổ Chẵn")
                self.lbl_box_parity.setStyleSheet("background: #fee2e2; color: #991b1b; border-radius: 5px; padding: 3px 6px; font-weight: bold; font-size: 10px;")
            else:
                self.lbl_box_parity.setText("🟢 Cần Rổ Lẻ")
                self.lbl_box_parity.setStyleSheet("background: #dcfce7; color: #166534; border-radius: 5px; padding: 3px 6px; font-weight: bold; font-size: 10px;")
            return
        parity = get_box_parity(box_val)
        if parity == "ODD":
            if is_dmg:
                self.lbl_box_parity.setText("⚠️ Rổ Lẻ (Sai!)")
                self.lbl_box_parity.setStyleSheet("background: #fef3c7; color: #b45309; border-radius: 5px; padding: 3px 6px; font-weight: bold; font-size: 10px;")
            else:
                self.lbl_box_parity.setText("🟢 Rổ Lẻ (OK)")
                self.lbl_box_parity.setStyleSheet("background: #dcfce7; color: #166534; border-radius: 5px; padding: 3px 6px; font-weight: bold; font-size: 10px;")
        elif parity == "EVEN":
            if is_dmg:
                self.lbl_box_parity.setText("🔴 Rổ Chẵn (OK)")
                self.lbl_box_parity.setStyleSheet("background: #fee2e2; color: #991b1b; border-radius: 5px; padding: 3px 6px; font-weight: bold; font-size: 10px;")
            else:
                self.lbl_box_parity.setText("⚠️ Rổ Chẵn (Sai!)")
                self.lbl_box_parity.setStyleSheet("background: #fef3c7; color: #b45309; border-radius: 5px; padding: 3px 6px; font-weight: bold; font-size: 10px;")
        else:
            self.lbl_box_parity.setText("❓ Chưa rõ")
            self.lbl_box_parity.setStyleSheet("background: #f1f5f9; color: #475569; border-radius: 5px; padding: 3px 6px; font-weight: bold; font-size: 10px;")

    def _switch_qc_page_mode(self, mode: str, switch_batch_tab: bool = True):
        mode = "DAMAGE" if str(mode).upper() == "DAMAGE" else "GOOD"
        self._save_active_batch_state()
        curr = self.get_active_batch()
        self._last_batch_idx_by_mode[getattr(curr, "quality_mode", "GOOD")] = self.active_batch_idx

        self._qc_page_mode = mode
        is_dmg = (mode == "DAMAGE")
        if hasattr(self, "frm_damage_bar"):
            self.frm_damage_bar.setVisible(is_dmg)
        if hasattr(self, "lbl_box_title"):
            self.lbl_box_title.setText("Rổ Chẵn (Dmg):" if is_dmg else "Mã Box ID:")
            self.lbl_box_title.setStyleSheet("color: #991b1b; font-weight: bold;" if is_dmg else "color: #1e293b; font-weight: bold;")
        if hasattr(self, "cmb_status"):
            self.cmb_status.setCurrentText("Damage" if is_dmg else "Good")

        if switch_batch_tab and getattr(curr, "quality_mode", "GOOD") != mode:
            target_idx = self._last_batch_idx_by_mode.get(mode)
            if target_idx is None or target_idx >= len(self.batches) or getattr(self.batches[target_idx], "quality_mode", "GOOD") != mode:
                target_idx = next((i for i, b in enumerate(self.batches) if getattr(b, "quality_mode", "GOOD") == mode), None)
            if target_idx is not None:
                self.active_batch_idx = target_idx
                self._restore_active_batch_state()
            else:
                existing_nums = [b.batch_num for b in self.batches]
                new_num = (max(existing_nums) + 1) if existing_nums else 1
                new_b = BatchContext(new_num, quality_mode=mode)
                wh = (self.cmb_wh.currentText() or "VNDL").strip().upper()
                new_b.wh_code = wh
                prev_box = curr.box_id
                if is_dmg:
                    new_b.box_id = suggest_paired_box(prev_box, to_damage=True, wh_code=wh) if (prev_box and get_box_parity(prev_box) == "ODD") else DAMAGE_BOX_PRESETS.get(wh, DAMAGE_BOX_PRESETS["VNDL"])[0]
                else:
                    new_b.box_id = suggest_paired_box(prev_box, to_damage=False, wh_code=wh) if (prev_box and get_box_parity(prev_box) == "EVEN") else GOOD_BOX_PRESETS.get(wh, GOOD_BOX_PRESETS["VNDL"])[0]
                self.batches.append(new_b)
                self.active_batch_idx = len(self.batches) - 1
                self._restore_active_batch_state()

        self._refresh_box_preset_options()
        self._update_box_parity_badge()
        self._update_qc_controls_state()
        if is_dmg:
            self._set_qc_alert("🔴 [TRANG QC HÀNG DAMAGE - RỔ CHẴN] Chọn Rổ Chẵn (VD: RIB00124 / RIB00302), Loại Hư Hỏng & Mức Độ (%) rồi quét đơn!", "WARN")
        else:
            self._set_qc_alert("🟢 [TRANG QC HÀNG GOOD - RỔ LẺ] Chọn Rổ Lẻ (VD: RIB00123 / RIB00301) rồi quét Mã Vận Đơn & SKU từng món!", "INFO")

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
                if cfg.get("fallback_box_id") and hasattr(self, "ent_fallback_box"):
                    self.ent_fallback_box.setText(cfg["fallback_box_id"])
                if "auto_fallback" in cfg and hasattr(self, "chk_auto_fallback"):
                    self.chk_auto_fallback.setChecked(bool(cfg["auto_fallback"]))
                if cfg.get("turbo_qc_workers") and hasattr(self, "spn_qc_w"):
                    self.spn_qc_w.setValue(max(1, min(12, int(cfg["turbo_qc_workers"]))))
                if cfg.get("turbo_judge_workers") and hasattr(self, "spn_judge_w"):
                    self.spn_judge_w.setValue(max(1, min(12, int(cfg["turbo_judge_workers"]))))
                if cfg.get("turbo_receive_workers") and hasattr(self, "spn_rcv_w"):
                    self.spn_rcv_w.setValue(max(1, min(6, int(cfg["turbo_receive_workers"]))))
            except Exception:
                pass

    def _save_config(self):
        cfg = {
            "box_id": self.ent_box.text().strip(),
            "wh_code": self.cmb_wh.currentText(),
        }
        if hasattr(self, "ent_fallback_box"):
            cfg["fallback_box_id"] = self.ent_fallback_box.text().strip()
        if hasattr(self, "chk_auto_fallback"):
            cfg["auto_fallback"] = bool(self.chk_auto_fallback.isChecked())
        if hasattr(self, "spn_qc_w"):
            cfg["turbo_qc_workers"] = int(self.spn_qc_w.value())
        if hasattr(self, "spn_judge_w"):
            cfg["turbo_judge_workers"] = int(self.spn_judge_w.value())
        if hasattr(self, "spn_rcv_w"):
            cfg["turbo_receive_workers"] = int(self.spn_rcv_w.value())
        try:
            save_config_patch(cfg, indent=4)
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
                from desktop.tab_arriving import build_arriving_export_rows
                rows, detail_rows = build_arriving_export_rows(self.arriving_rows)
                with pd.ExcelWriter(path) as writer:
                    pd.DataFrame(rows).to_excel(writer, sheet_name="Tach_VNDL_VNDB", index=False)
                    pd.DataFrame(detail_rows).to_excel(writer, sheet_name="Chi_Tiet_Tat_Ca", index=False)
                QMessageBox.information(self, "Thành công", f"Đã xuất file thành công (tách riêng VNDL & VNDB):\n{path}")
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

    def _stop_arriving_wms(self):
        self.is_stopped = True
        self.btn_arr_stop.setEnabled(False)
        self._append_arr_log("🛑 Đã gửi tín hiệu dừng Arriving...")
        self._set_arriving_alert("Đang dừng tiến trình Arriving...", "WARN")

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
        # Xóa dòng placeholder tạm (mutate in-place để giữ nguyên liên kết BatchContext.order_rows!)
        self.order_rows[:] = [r for r in self.order_rows if not (r["tracking"] == val and "Đang tra cứu" in r["sku"])]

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
        self.order_rows[:] = [r for r in self.order_rows if not (r["tracking"] == val and "Đang tra cứu" in r["sku"])]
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
                        # Xóa dòng lỗi lạ trước đó nếu có (mutate in-place để không đứt liên kết với BatchContext!)
                        self.order_rows[:] = [r for r in self.order_rows if not (r["tracking"] == self.current_tracking and r["sku"] == val_clean and "Lỗi" in r["check"])]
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

    def _add_qc_row(self, tracking, sku, return_qty, receive_qty, check, wms_status="", is_combo=False, item_name="", barcodes=None, sku_quality=None, damage_type=None, damage_degree=None, remark=None):
        self._row_counter += 1
        curr = self.get_active_batch()
        is_dmg = (getattr(curr, "quality_mode", getattr(self, "_qc_page_mode", "GOOD")) == "DAMAGE") if sku_quality is None else (int(sku_quality or 0) == 1)
        q_val = 1 if is_dmg else 0
        dt_val = (int(damage_type) if damage_type is not None else self._get_selected_damage_type()) if is_dmg else 0
        dd_val = (int(damage_degree) if damage_degree is not None else self._get_selected_damage_degree()) if is_dmg else 0
        rm_val = (str(remark) if remark is not None else self._get_selected_damage_remark()) if is_dmg else ""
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
            "sku_quality": q_val,
            "damage_type": dt_val,
            "damage_degree": dd_val,
            "remark": rm_val,
        })

    def _classify_row_filter_bucket(self, row: dict) -> str:
        ws = str(row.get("wms_state") or "").upper()
        wms_l = str(row.get("wms_status") or "").lower()
        chk_l = str(row.get("check") or "").lower()
        if ws == "DONE_FALLBACK" or "box phụ" in wms_l or "fallback" in wms_l:
            return "fallback"
        if ws == "DONE_PRIMARY" or ("hoàn tất" in wms_l) or ("đã vào box" in wms_l) or ("wms" in wms_l and "ok" in wms_l):
            return "ok"
        if ws == "DEFERRED_BOX" or "chờ box" in wms_l or "similar" in wms_l:
            return "deferred"
        if ws in ("FAILED_HARD", "AUTH_PAUSED") or "lỗi" in wms_l or "lỗi" in chk_l or "sai" in chk_l or "dư" in chk_l:
            return "error"
        return "pending"

    def _set_batch_filter(self, filter_key: str):
        curr = self.get_active_batch()
        curr.filter_mode = filter_key
        self._refresh_qc_table(save_state=False)

    def _update_filter_pills_ui(self, counts: dict):
        if not hasattr(self, "_filter_buttons"):
            return
        curr = self.get_active_batch()
        active_key = getattr(curr, "filter_mode", "all") or "all"
        labels = {
            "all": f"Tất cả ({counts['all']})",
            "ok": f"✅ OK ({counts['ok']})",
            "fallback": f"📦 Box phụ ({counts['fallback']})",
            "deferred": f"🟠 Chờ Box ({counts['deferred']})",
            "error": f"🔴 Lỗi ({counts['error']})",
            "pending": f"⏳ Chưa chạy ({counts['pending']})",
        }
        for fk, btn in self._filter_buttons.items():
            btn.setText(labels.get(fk, fk))
            if fk == active_key:
                btn.setStyleSheet("background: #2563eb; color: #ffffff; border: 1px solid #1d4ed8; border-radius: 6px; padding: 3px 10px; font-weight: bold; font-size: 11px;")
            else:
                btn.setStyleSheet("background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; border-radius: 6px; padding: 3px 10px; font-weight: 600; font-size: 11px;")

    def _refresh_qc_table(self, save_state: bool = True):
        curr = self.get_active_batch()
        filter_mode = getattr(curr, "filter_mode", "all") or "all"

        counts = {"all": len(self.order_rows), "ok": 0, "fallback": 0, "deferred": 0, "error": 0, "pending": 0}
        visible_pairs = []
        total_recv = 0

        for real_idx, row in enumerate(self.order_rows):
            rq = row.get("receive_qty", 0)
            total_recv += rq if isinstance(rq, int) else 0
            bucket = self._classify_row_filter_bucket(row)
            counts[bucket] = counts.get(bucket, 0) + 1
            if filter_mode == "all" or bucket == filter_mode:
                visible_pairs.append((real_idx, row, bucket))

        self._update_filter_pills_ui(counts)
        self._visible_row_indices = [p[0] for p in visible_pairs]
        self.tbl_qc.setRowCount(len(visible_pairs))

        for vis_idx, (real_idx, row, bucket) in enumerate(visible_pairs):
            rq = row["receive_qty"]
            eq = row["return_qty"]
            chk = row["check"]
            wms_st = row["wms_status"]
            is_combo = row.get("is_combo", False)

            item_stt = QTableWidgetItem(str(real_idx + 1))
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

            chk_display = chk
            if int(row.get("sku_quality", 0) or 0) == 1:
                dmg_badge = format_damage_badge(
                    row.get("damage_type", DEFAULT_DAMAGE_TYPE),
                    row.get("damage_degree", DEFAULT_DAMAGE_DEGREE),
                    row.get("remark", ""),
                )
                chk_display = f"{chk} | {dmg_badge}"
            item_chk = QTableWidgetItem(chk_display)
            item_chk.setTextAlignment(Qt.AlignCenter)

            item_wms = QTableWidgetItem(wms_st)
            item_wms.setTextAlignment(Qt.AlignCenter)

            # Màu sắc theo trạng thái 3 Tầng (Đậm, sắc nét, độ tương phản cao)
            bg = QColor("#dbeafe")
            fg = QColor("#0f172a")
            chk_l = chk.lower()

            if bucket == "fallback":
                bg = QColor("#e9d5ff")
                fg = QColor("#581c87")
            elif bucket == "deferred":
                bg = QColor("#fed7aa")
                fg = QColor("#9a3412")
            elif bucket == "error":
                bg = QColor("#f87171")
                fg = QColor("#450a0a")
            elif bucket == "ok":
                bg = QColor("#16a34a")
                fg = QColor("#ffffff")
            elif "đủ" in chk_l or (isinstance(eq, int) and eq > 0 and rq == eq):
                bg = QColor("#4ade80")
                fg = QColor("#052e16")
            elif isinstance(eq, int) and isinstance(rq, int) and 0 < rq < eq:
                bg = QColor("#93c5fd")
                fg = QColor("#0f172a")
            elif "không có data" in chk_l:
                bg = QColor("#facc15")
                fg = QColor("#422006")

            bold_font = QFont("Segoe UI", 10, QFont.Bold)
            for itm in [item_stt, item_trk, item_sku, item_eq, item_rq, item_chk, item_wms]:
                itm.setBackground(QBrush(bg))
                itm.setForeground(QBrush(fg))
                itm.setFont(bold_font)

            btn_del = QPushButton("✕ Xóa")
            btn_del.setMaximumWidth(65)
            btn_del.clicked.connect(lambda _, r_idx=real_idx: self._delete_qc_row(r_idx))

            self.tbl_qc.setItem(vis_idx, 0, item_stt)
            self.tbl_qc.setItem(vis_idx, 1, item_trk)
            self.tbl_qc.setItem(vis_idx, 2, item_sku)
            self.tbl_qc.setItem(vis_idx, 3, item_eq)
            self.tbl_qc.setItem(vis_idx, 4, item_rq)
            self.tbl_qc.setItem(vis_idx, 5, item_chk)
            self.tbl_qc.setItem(vis_idx, 6, item_wms)
            self.tbl_qc.setCellWidget(vis_idx, 7, btn_del)

        self.lbl_stat_ord.setText(f"Đơn đã scan: {len(self.scanned_trackings)}")
        self.lbl_stat_sku.setText(f"SKU nhận: {total_recv}")
        if save_state:
            self._auto_save_state()

    def _delete_qc_row(self, row_idx: int):
        curr = self.get_active_batch()
        if curr.is_running:
            self._set_qc_alert("⚠️ Không thể xóa dòng khi Lô đang chạy WMS!", "WARN")
            return
        if 0 <= row_idx < len(self.order_rows):
            trk = self.order_rows[row_idx]["tracking"]
            del self.order_rows[row_idx]
            # Nếu hết SKU thuộc đơn này, xóa tracking khỏi scanned_trackings
            if not any(r["tracking"] == trk for r in self.order_rows):
                self.scanned_trackings.discard(trk)
                self.error_trackings.discard(trk)
                if self.current_tracking == trk:
                    self.current_tracking = ""
            # FIX: Không gọi self.state_mgr.clear_qc() để tránh xóa trắng cache các lô khác!
            self._refresh_qc_table(save_state=True)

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
        vis_row = index.row()
        if 0 <= vis_row < len(self._visible_row_indices):
            real_row = self._visible_row_indices[vis_row]
            if 0 <= real_row < len(self.order_rows):
                r = self.order_rows[real_row]
                if index.column() == 5 and (int(r.get("sku_quality", 0) or 0) == 1 or getattr(self, "_qc_page_mode", "GOOD") == "DAMAGE"):
                    self._edit_row_damage_dialog(real_row)
                else:
                    # Double click để sửa số lượng nhận
                    r["receive_qty"] = r["return_qty"]
                    r["check"] = "Đủ ✓"
                    self._refresh_qc_table()

    def _edit_row_damage_dialog(self, real_row_idx: int):
        if not (0 <= real_row_idx < len(self.order_rows)):
            return
        target = self.order_rows[real_row_idx]
        if target.get("wms_state") in ("DONE_PRIMARY", "DONE_FALLBACK") or "OK" in str(target.get("wms_status", "")):
            self._set_qc_alert("⚠️ Không thể sửa đơn đã xử lý hoàn tất WMS!", "WARN")
            return

        dlg = QDialog(self)
        dlg.setWindowTitle(f"🛠️ Cấu Hình QC Damage — Đơn {target['tracking']}")
        dlg.resize(520, 320)
        lay = QVBoxLayout(dlg)

        lbl_h = QLabel(f"🔴 Đơn: {target['tracking']}  |  SKU: {target['sku']}")
        lbl_h.setFont(QFont("Segoe UI", 10, QFont.Bold))
        lbl_h.setStyleSheet("color: #991b1b;")
        lay.addWidget(lbl_h)

        cur_dt = int(target.get("damage_type", self._get_selected_damage_type()) or DEFAULT_DAMAGE_TYPE)
        cur_dd = int(target.get("damage_degree", self._get_selected_damage_degree()) or DEFAULT_DAMAGE_DEGREE)
        cur_rm = str(target.get("remark", self._get_selected_damage_remark()) or "")

        lay.addWidget(QLabel("1. Loại hư hỏng (Damage Type):"))
        cmb_dt = QComboBox()
        for code, label in DAMAGE_TYPES:
            cmb_dt.addItem(label, code)
        cmb_dt.setCurrentIndex(next((i for i, (c, _) in enumerate(DAMAGE_TYPES) if c == cur_dt), 0))
        lay.addWidget(cmb_dt)

        lay.addWidget(QLabel("2. Mức độ hư hỏng (Damage Degree %):"))
        cmb_dd = QComboBox()
        for code, label in DAMAGE_DEGREES:
            cmb_dd.addItem(label, code)
        cmb_dd.setCurrentIndex(next((i for i, (c, _) in enumerate(DAMAGE_DEGREES) if c == cur_dd), 0))
        lay.addWidget(cmb_dd)

        lay.addWidget(QLabel("3. Ghi chú hư hỏng (Remark):"))
        ent_rm = QLineEdit(cur_rm)
        ent_rm.setPlaceholderText("Nhập ghi chú tình trạng hàng hư hỏng...")
        lay.addWidget(ent_rm)

        h_chips = QHBoxLayout()
        for chip in REMARK_QUICK_PRESETS[:5]:
            bc = QPushButton(chip)
            bc.setStyleSheet("background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; border-radius: 4px; padding: 2px 6px; font-size: 10px; font-weight: bold;")
            bc.clicked.connect(lambda checked=False, t=chip: ent_rm.setText(t))
            h_chips.addWidget(bc)
        lay.addLayout(h_chips)

        chk_order = QCheckBox(f"Áp dụng cho toàn bộ SKU của đơn {target['tracking']}")
        chk_order.setChecked(True)
        lay.addWidget(chk_order)

        h_btn = QHBoxLayout()
        h_btn.addStretch(1)
        b_cancel = QPushButton("Hủy")
        b_cancel.clicked.connect(dlg.reject)
        b_save = QPushButton("💾 Lưu Cấu Hình Damage")
        b_save.setStyleSheet("background: #dc2626; color: #ffffff; border-radius: 6px; padding: 6px 14px; font-weight: bold;")
        b_save.clicked.connect(dlg.accept)
        h_btn.addWidget(b_cancel)
        h_btn.addWidget(b_save)
        lay.addLayout(h_btn)

        if dlg.exec() == QDialog.Accepted:
            new_dt = int(cmb_dt.currentData() or DEFAULT_DAMAGE_TYPE)
            new_dd = int(cmb_dd.currentData() or DEFAULT_DAMAGE_DEGREE)
            new_rm = ent_rm.text().strip()
            for idx_r, r in enumerate(self.order_rows):
                if (chk_order.isChecked() and r["tracking"] == target["tracking"]) or (idx_r == real_row_idx):
                    r["sku_quality"] = 1
                    r["damage_type"] = new_dt
                    r["damage_degree"] = new_dd
                    r["remark"] = new_rm
            self._refresh_qc_table(save_state=True)
            self._set_qc_alert(f"✓ Đã cập nhật Damage {format_damage_badge(new_dt, new_dd, new_rm)} cho đơn {target['tracking']}!", "SUCCESS")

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


    # =========================================================================
    # MULTI-BATCH MANAGEMENT & PARALLEL WORKER COORDINATION
    # =========================================================================
    def get_active_batch(self) -> BatchContext:
        if 0 <= self.active_batch_idx < len(self.batches):
            return self.batches[self.active_batch_idx]
        return self.batches[0]

    def get_batch_by_num(self, batch_num: int) -> Optional[BatchContext]:
        for b in self.batches:
            if b.batch_num == batch_num:
                return b
        return None

    def _toggle_lock_box(self):
        curr = self.get_active_batch()
        is_locked = getattr(curr, "is_box_locked", False)
        if not is_locked:
            val = self.ent_box.text().strip().upper()
            if not val:
                QMessageBox.warning(self, "Chưa nhập Box", "Vui lòng nhập Mã Box ID trước khi khóa rổ!")
                return
            is_dmg = (getattr(curr, "quality_mode", getattr(self, "_qc_page_mode", "GOOD")) == "DAMAGE")
            wh_code = (curr.wh_code or self.cmb_wh.currentText().strip() or "VNDL").strip().upper()
            ok, err_msg, suggested = validate_box_for_quality_mode(val, is_damage_mode=is_dmg, wh_code=wh_code)
            if not ok:
                SoundService.beep_error()
                ans = QMessageBox.question(
                    self,
                    "Chặn Sai Rổ Chẵn / Lẻ (Box Guard)",
                    f"{err_msg}\n\n👉 Bạn có muốn TỰ ĐỘNG ĐỔI sang rổ đúng quy tắc [{suggested}] và khóa luôn không?",
                )
                if ans == QMessageBox.Yes:
                    val = suggested
                    self.ent_box.setText(val)
                else:
                    return
            curr.is_box_locked = True
            curr.box_id = val
            self.ent_box.setReadOnly(True)
            self.ent_box.setStyleSheet("background: #f8fafc; color: #0f172a; border: 1.5px solid #10b981; font-weight: bold;")
            self.btn_lock_box.setText("🔒 Đã khóa")
            self.btn_lock_box.setStyleSheet("background: #059669; color: #ffffff; border-radius: 6px; padding: 4px 8px; font-weight: bold; font-size: 11px;")
            self._update_box_parity_badge()
            self._append_wms_log(f"🔒 [KHÓA RỔ] Đã khóa mã rổ '{val}' cho {curr.name}. Rổ được bảo vệ chống sửa nhầm!")
            self._set_qc_alert(f"🔒 Đã khóa mã rổ: {val} (Chống nhập/quét nhầm)", "SUCCESS")
        else:
            curr.is_box_locked = False
            self.ent_box.setReadOnly(False)
            self.ent_box.setStyleSheet("")
            self.btn_lock_box.setText("🔓 Khóa")
            self.btn_lock_box.setStyleSheet("background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 8px; font-weight: bold; font-size: 11px;")
            self._append_wms_log(f"🔓 [MỞ KHÓA RỔ] Đã mở khóa mã rổ {curr.name}.")
            self._set_qc_alert("🔓 Đã mở khóa mã rổ – Bạn có thể chỉnh sửa", "INFO")
        self._auto_save_state()

    def _save_active_batch_state(self):
        curr = self.get_active_batch()
        curr.box_id = self.ent_box.text().strip()
        if hasattr(self, "ent_fallback_box"):
            curr.fallback_box_id = self.ent_fallback_box.text().strip()
        if hasattr(self, "chk_auto_fallback"):
            curr.auto_fallback = bool(self.chk_auto_fallback.isChecked())
        curr.wh_code = self.cmb_wh.currentText().strip()
        curr.current_tracking = self.current_tracking
        curr._row_counter = self._row_counter
        if getattr(curr, "quality_mode", "GOOD") == "DAMAGE":
            curr.damage_type = self._get_selected_damage_type()
            curr.damage_degree = self._get_selected_damage_degree()
            curr.remark = self._get_selected_damage_remark()

    def _restore_active_batch_state(self):
        curr = self.get_active_batch()
        self.order_rows = curr.order_rows
        self.scanned_trackings = curr.scanned_trackings
        self.error_trackings = curr.error_trackings
        self.current_tracking = curr.current_tracking
        self._row_counter = curr._row_counter

        q_mode = getattr(curr, "quality_mode", "GOOD")
        if q_mode != getattr(self, "_qc_page_mode", "GOOD"):
            self._qc_page_mode = q_mode
            is_dmg_m = (q_mode == "DAMAGE")
            if hasattr(self, "frm_damage_bar"):
                self.frm_damage_bar.setVisible(is_dmg_m)
            if hasattr(self, "lbl_box_title"):
                self.lbl_box_title.setText("Rổ Chẵn (Dmg):" if is_dmg_m else "Mã Box ID:")
                self.lbl_box_title.setStyleSheet("color: #991b1b; font-weight: bold;" if is_dmg_m else "color: #1e293b; font-weight: bold;")
            if hasattr(self, "cmb_status"):
                self.cmb_status.setCurrentText("Damage" if is_dmg_m else "Good")
            if hasattr(self, "main_tabs") and self.main_tabs.currentIndex() in (1, 2):
                want_tab = 2 if is_dmg_m else 1
                if self.main_tabs.currentIndex() != want_tab:
                    self.main_tabs.blockSignals(True)
                    if want_tab == 2:
                        self._lay_qc_dmg.addWidget(self.qc_workspace_widget)
                    else:
                        self._lay_qc_good.addWidget(self.qc_workspace_widget)
                    self.main_tabs.setCurrentIndex(want_tab)
                    self.main_tabs.blockSignals(False)
                    self.cmb_task.blockSignals(True)
                    self.cmb_task.setCurrentIndex(want_tab)
                    self.cmb_task.blockSignals(False)

        if q_mode == "DAMAGE":
            dt = int(getattr(curr, "damage_type", DEFAULT_DAMAGE_TYPE) or DEFAULT_DAMAGE_TYPE)
            dd = int(getattr(curr, "damage_degree", DEFAULT_DAMAGE_DEGREE) or DEFAULT_DAMAGE_DEGREE)
            rm = str(getattr(curr, "remark", "") or "")
            if hasattr(self, "cmb_damage_type"):
                self.cmb_damage_type.blockSignals(True)
                self.cmb_damage_type.setCurrentIndex(next((i for i, (c, _) in enumerate(DAMAGE_TYPES) if c == dt), 0))
                self.cmb_damage_type.blockSignals(False)
            if hasattr(self, "cmb_damage_degree"):
                self.cmb_damage_degree.blockSignals(True)
                self.cmb_damage_degree.setCurrentIndex(next((i for i, (c, _) in enumerate(DAMAGE_DEGREES) if c == dd), 0))
                self.cmb_damage_degree.blockSignals(False)
            if hasattr(self, "ent_damage_remark"):
                self.ent_damage_remark.blockSignals(True)
                self.ent_damage_remark.setText(rm)
                self.ent_damage_remark.blockSignals(False)

        self.ent_box.setText(curr.box_id)
        if hasattr(self, "ent_fallback_box"):
            self.ent_fallback_box.setText(getattr(curr, "fallback_box_id", ""))
        if hasattr(self, "chk_auto_fallback"):
            self.chk_auto_fallback.setChecked(getattr(curr, "auto_fallback", True))
        is_locked = getattr(curr, "is_box_locked", False)
        self.ent_box.setReadOnly(is_locked)
        if hasattr(self, "btn_lock_box"):
            if is_locked:
                self.ent_box.setStyleSheet("background: #f8fafc; color: #0f172a; border: 1.5px solid #10b981; font-weight: bold;")
                self.btn_lock_box.setText("🔒 Đã khóa")
                self.btn_lock_box.setStyleSheet("background: #059669; color: #ffffff; border-radius: 6px; padding: 4px 8px; font-weight: bold; font-size: 11px;")
            else:
                self.ent_box.setStyleSheet("")
                self.btn_lock_box.setText("🔓 Khóa")
                self.btn_lock_box.setStyleSheet("background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 8px; font-weight: bold; font-size: 11px;")
        if curr.wh_code:
            self.cmb_wh.blockSignals(True)
            self.cmb_wh.setCurrentText(curr.wh_code)
            self.cmb_wh.blockSignals(False)
        self._refresh_box_preset_options()
        self._update_box_parity_badge()
        if hasattr(self, "prg_batch"):
            self.prg_batch.setValue(int(getattr(curr, "progress_pct", 0) or 0))
        if hasattr(self, "lbl_wave_status"):
            self.lbl_wave_status.setText(getattr(curr, "progress_label", "") or f"⚡ {curr.name}: {curr.status_text}")
        self._refresh_qc_table(save_state=False)
        self._update_qc_controls_state()
        self._update_batch_tab_ui()

    def _update_qc_controls_state(self):
        curr = self.get_active_batch()
        is_queued = ("Chờ kho" in (curr.status_text or "")) and not curr.is_running
        is_dmg = (getattr(curr, "quality_mode", getattr(self, "_qc_page_mode", "GOOD")) == "DAMAGE")
        if curr.is_running:
            self.btn_wms.setEnabled(False)
            self.btn_wms.setText(f"⏳ ĐANG CHẠY {curr.name.upper()}...")
            self.btn_stop.setEnabled(True)
            self.ent_qc_scan.setEnabled(False)
            self.ent_qc_scan.setPlaceholderText(f"[{curr.name} đang chạy WMS Turbo — chuyển sang Lô khác để quét song song!]")
            self.ent_box.setEnabled(False)
            if hasattr(self, "ent_fallback_box"):
                self.ent_fallback_box.setEnabled(False)
        else:
            self.btn_wms.setEnabled(True)
            self.btn_wms.setText("▶  RUN WMS DAMAGE (RỔ CHẴN)" if is_dmg else "▶  RUN WMS TURBO (3-WAVE)")
            self.btn_wms.setStyleSheet(
                "background: #dc2626; color: #ffffff; border-radius: 6px; padding: 6px 14px; font-weight: bold;"
                if is_dmg else ""
            )
            self.btn_stop.setEnabled(is_queued)
            self.ent_qc_scan.setEnabled(True)
            self.ent_qc_scan.setPlaceholderText("Quét Mã Vận Đơn hộp → Quét mã SKU từng món...")
            self.ent_box.setEnabled(True)
            if hasattr(self, "ent_fallback_box"):
                self.ent_fallback_box.setEnabled(True)

    def _update_batch_tab_ui(self):
        if not hasattr(self, "lay_batch_pills"):
            return
        # Xóa các nút cũ trong container
        while self.lay_batch_pills.count():
            item = self.lay_batch_pills.takeAt(0)
            widget = item.widget()
            if widget:
                widget.deleteLater()

        curr_active = self.get_active_batch()

        for idx, b in enumerate(self.batches):
            cnt = len(b.scanned_trackings)
            btn = QPushButton()
            btn.setCursor(Qt.PointingHandCursor)

            # Đặt nhãn và class trạng thái
            if b.is_running:
                btn.setText(f"{b.name} ({cnt}) [⚡ {b.progress_pct}%]")
                btn.setProperty("class", "btnBatchPillRunning")
                btn.setStyleSheet("background: #059669; color: #ffffff; border-radius: 6px; padding: 5px 12px; font-weight: bold; font-size: 11px;")
            elif "Chờ kho" in b.status_text:
                btn.setText(f"{b.name} ({cnt}) [⏳ Chờ kho]")
                btn.setProperty("class", "btnBatchPillQueued")
                btn.setStyleSheet("background: #d97706; color: #ffffff; border-radius: 6px; padding: 5px 12px; font-weight: bold; font-size: 11px;")
            elif getattr(b, "has_unread_result", False) and getattr(b, "last_summary", None):
                sm = b.last_summary
                bad = sm.get("failed_hard_count", 0) + sm.get("deferred_box_count", 0)
                badge = f"⚠️ {bad} lỗi" if bad else "✅ OK"
                btn.setText(f"{b.name} ({cnt}) [{badge}]")
                bg_c = "#dc2626" if bad else "#16a34a"
                btn.setStyleSheet(f"background: {bg_c}; color: #ffffff; border-radius: 6px; padding: 5px 12px; font-weight: bold; font-size: 11px;")
            elif idx == self.active_batch_idx:
                btn.setText(f"{b.name} ({cnt})")
                btn.setProperty("class", "btnBatchPillActive")
                btn.setStyleSheet("background: #2563eb; color: #ffffff; border-radius: 6px; padding: 5px 12px; font-weight: bold; font-size: 11px;")
            else:
                btn.setText(f"{b.name} ({cnt})")
                btn.setProperty("class", "btnBatchPill")
                btn.setStyleSheet("background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; border-radius: 6px; padding: 5px 12px; font-weight: 600; font-size: 11px;")

            # Kết nối click chuyển tab
            target_idx = idx
            btn.clicked.connect(lambda checked=False, i=target_idx: self._switch_to_batch(i))
            self.lay_batch_pills.addWidget(btn)

        # Cập nhật nhãn trạng thái tổng thể
        total_all_orders = sum(len(b.scanned_trackings) for b in self.batches)
        self.lbl_batch_status_info.setText(
            f"[{curr_active.name} - Kho {curr_active.wh_code}] {len(curr_active.scanned_trackings)} đơn  |  Tổng tất cả lô: {total_all_orders} đơn  |  {curr_active.status_text}"
        )

    def _switch_to_batch(self, target_idx: int):
        if target_idx == self.active_batch_idx or target_idx < 0 or target_idx >= len(self.batches):
            return
        self._save_active_batch_state()
        self.active_batch_idx = target_idx
        curr = self.get_active_batch()
        was_unread = getattr(curr, "has_unread_result", False)
        curr.has_unread_result = False
        self._restore_active_batch_state()
        self._append_wms_log(f"📑 Đã chuyển sang làm việc tại {curr.name} (Kho {curr.wh_code})")
        self._auto_save_state()
        if was_unread and getattr(curr, "last_summary", None):
            self._show_batch_summary_dialog(curr)

    def _add_new_batch(self):
        if len(self.batches) >= 20:
            QMessageBox.warning(self, "Giới hạn Lô", "Tối đa 20 lô mở cùng lúc! Vui lòng xóa bớt lô cũ.")
            return
        self._save_active_batch_state()
        existing_nums = [b.batch_num for b in self.batches]
        new_num = (max(existing_nums) + 1) if existing_nums else 1
        new_b = BatchContext(new_num, quality_mode=getattr(self, "_qc_page_mode", "GOOD"))
        new_b.wh_code = self.cmb_wh.currentText().strip() or "VNDL"
        if new_b.quality_mode == "DAMAGE":
            new_b.damage_type = self._get_selected_damage_type()
            new_b.damage_degree = self._get_selected_damage_degree()
            new_b.remark = self._get_selected_damage_remark()
        self.batches.append(new_b)
        self.active_batch_idx = len(self.batches) - 1
        self._restore_active_batch_state()
        self._append_wms_log(f"➕ Đã tạo thành công {new_b.name} mới.")
        self._auto_save_state()

    def _delete_current_batch(self):
        curr = self.get_active_batch()
        if curr.is_running:
            QMessageBox.warning(self, "Không thể xóa", f"{curr.name} đang chạy WMS! Vui lòng bấm Dừng trước khi xóa.")
            return

        if len(self.batches) <= 1:
            if curr.order_rows:
                msg = f"Lô {curr.batch_num} đang có {len(curr.scanned_trackings)} đơn. Bạn có muốn xóa sạch dữ liệu trong Lô này không?"
                if QMessageBox.question(self, "Làm sạch Lô", msg) == QMessageBox.Yes:
                    curr.order_rows.clear()
                    curr.scanned_trackings.clear()
                    curr.error_trackings.clear()
                    curr.order_checkpoints.clear()
                    curr.last_summary = None
                    curr.has_unread_result = False
                    curr.current_tracking = ""
                    curr._row_counter = 0
                    self._restore_active_batch_state()
                    self._auto_save_state()
            return

        if QMessageBox.question(self, "Xác nhận xóa Lô", f"Bạn có chắc muốn xóa và đóng vĩnh viễn {curr.name} ({len(curr.scanned_trackings)} đơn)?") != QMessageBox.Yes:
            return

        self.coordinator.cancel_batch(curr.batch_num)
        del_idx = self.active_batch_idx
        self.batches.pop(del_idx)
        self.active_batch_idx = max(0, del_idx - 1)
        self._restore_active_batch_state()
        self._append_wms_log(f"🗑️ Đã xóa vĩnh viễn {curr.name}.")
        self._auto_save_state()

    # ── Multi-batch Signal Slots & UI Coalescing ──────────────
    def _flush_dirty_batches(self):
        if not self._dirty_batches:
            return
        dirty = list(self._dirty_batches)
        self._dirty_batches.clear()
        curr = self.get_active_batch()
        if curr.batch_num in dirty:
            self._refresh_qc_table(save_state=False)
            if hasattr(self, "prg_batch"):
                self.prg_batch.setValue(int(getattr(curr, "progress_pct", 0) or 0))
            if hasattr(self, "lbl_wave_status"):
                self.lbl_wave_status.setText(getattr(curr, "progress_label", "") or curr.status_text)
        self._update_batch_tab_ui()

    def _on_wms_finished(self):
        self._update_qc_controls_state()
        self._update_batch_tab_ui()

    def _on_coordinator_queue_ready(self, batch_num: int, wh_code: str, box_id: str):
        batch = self.get_batch_by_num(batch_num)
        if batch and not batch.is_running:
            self._append_wms_log(f"🚀 [KHO ĐÃ SẴN SÀNG] Tự động kích hoạt {batch.name} (Kho {wh_code}, Box {box_id})!")
            batch.is_running = True
            batch.is_stopped = False
            batch.cancel_event = threading.Event()
            batch.status_text = "Đang xử lý Turbo..."
            batch.progress_pct = 2
            batch.progress_label = f"🚀 Tự động chạy sau khi kho {wh_code} trống..."
            opts = batch.queued_run_opts or {}
            batch.queued_run_opts = None
            self._update_batch_tab_ui()
            self._update_qc_controls_state()
            threading.Thread(target=self._run_wms_worker_batch, args=(batch, opts), daemon=True).start()

    def _on_batch_row_updated(self, batch_num: int, row_idx: int, ok: bool, msg: str):
        self._dirty_batches.add(batch_num)

    def _on_batch_status_changed(self, batch_num: int, status_text: str):
        batch = self.get_batch_by_num(batch_num)
        if batch:
            batch.status_text = status_text
        self._update_batch_tab_ui()

    def _on_batch_finished(self, batch_num: int, success_cnt: int, fail_cnt: int):
        batch = self.get_batch_by_num(batch_num)
        if batch:
            batch.is_running = False
            batch.cancel_event = None
            batch.progress_pct = 100
            if not batch.is_stopped:
                batch.status_text = f"Hoàn tất ({success_cnt} OK, {fail_cnt} lỗi)"
            else:
                batch.status_text = "Đã dừng"
        self._dirty_batches.add(batch_num)
        self._flush_dirty_batches()
        self._update_qc_controls_state()
        self._update_batch_tab_ui()
        self._auto_save_state()

    def _read_wave_config(self) -> WaveConfig:
        qc_w = int(self.spn_qc_w.value()) if hasattr(self, "spn_qc_w") else TURBO_QC_WORKERS
        jg_w = int(self.spn_judge_w.value()) if hasattr(self, "spn_judge_w") else TURBO_JUDGE_WORKERS
        rc_w = int(self.spn_rcv_w.value()) if hasattr(self, "spn_rcv_w") else TURBO_RECEIVE_WORKERS
        auto_fb = bool(self.chk_auto_fallback.isChecked()) if hasattr(self, "chk_auto_fallback") else True
        return WaveConfig(
            qc_workers=max(1, min(12, qc_w)),
            judge_workers=max(1, min(12, jg_w)),
            receive_workers=max(1, min(6, rc_w)),
            auto_fallback_box=auto_fb,
        )

    # =========================================================================
    # MULTI-THREAD WMS TURBO 3-WAVE PIPELINE RUNNER (PARALLEL PER BATCH)
    # =========================================================================
    def _start_wms_thread(
        self,
        retry_failed_only: bool = False,
        only_states=None,
        override_box_id: str = "",
        target_batch: Optional[BatchContext] = None,
    ):
        self._save_active_batch_state()
        curr = target_batch or self.get_active_batch()
        if curr.is_running:
            QMessageBox.information(self, "Đang chạy", f"{curr.name} đang trong tiến trình xử lý WMS!")
            return

        if not self._has_valid_session():
            QMessageBox.warning(self, "Chưa có Session", "Chưa có Session WMS hợp lệ. Vui lòng bấm 'Mở Chrome Đăng Nhập WMS' hoặc bật 'Fake API (Demo)'.")
            return

        is_dmg = (getattr(curr, "quality_mode", getattr(self, "_qc_page_mode", "GOOD")) == "DAMAGE")
        wh_code = (curr.wh_code or self.cmb_wh.currentText().strip() or "VNDL").strip().upper()

        box_id = (override_box_id or curr.box_id or self.ent_box.text().strip()).strip().upper()
        if not box_id:
            if self.is_fake_mode:
                box_id = f"RIB00{curr.batch_num * 2:03d}" if is_dmg else f"RIB00{curr.batch_num * 2 - 1:03d}"
                if curr is self.get_active_batch():
                    self.ent_box.setText(box_id)
            else:
                QMessageBox.warning(self, "Thiếu Mã Box", "Vui lòng nhập Mã Box ID trước khi chạy!")
                return

        ok_box, err_box, sug_box = validate_box_for_quality_mode(box_id, is_damage_mode=is_dmg, wh_code=wh_code)
        if not ok_box:
            SoundService.beep_error()
            ans = QMessageBox.question(
                self,
                "Chặn Sai Rổ Chẵn / Lẻ (Box Guard)",
                f"{err_box}\n\n👉 Bạn có muốn TỰ ĐỘNG ĐỔI sang rổ đúng quy tắc [{sug_box}] để chạy ngay không?",
            )
            if ans == QMessageBox.Yes:
                box_id = sug_box
                if curr is self.get_active_batch():
                    self.ent_box.setText(box_id)
            else:
                return

        fb_box = "" if override_box_id else (curr.fallback_box_id or (self.ent_fallback_box.text().strip() if hasattr(self, "ent_fallback_box") else "")).strip().upper()
        if fb_box == box_id:
            fb_box = ""
        if fb_box:
            ok_fb, err_fb, sug_fb = validate_box_for_quality_mode(fb_box, is_damage_mode=is_dmg, wh_code=wh_code)
            if not ok_fb:
                SoundService.beep_error()
                ans_fb = QMessageBox.question(
                    self,
                    "Sai Rổ Phụ Chẵn / Lẻ (Fallback Box Guard)",
                    f"Box phụ [{fb_box}] không đúng quy tắc Chẵn/Lẻ:\n{err_fb}\n\n👉 Tự động đổi Box phụ sang [{sug_fb}]?",
                )
                if ans_fb == QMessageBox.Yes:
                    fb_box = sug_fb if sug_fb != box_id else suggest_paired_box(sug_fb, to_damage=is_dmg, wh_code=wh_code)
                    if curr is self.get_active_batch() and hasattr(self, "ent_fallback_box"):
                        self.ent_fallback_box.setText(fb_box)
                else:
                    return

        curr.box_id = box_id
        curr.fallback_box_id = fb_box
        curr.wh_code = wh_code
        self._save_config()

        # Lọc các đơn hợp lệ (giữ nguyên tính năng Retry Failed & Similar Box)
        eligible_trks = []
        seen = set()
        for r in curr.order_rows:
            t = r["tracking"]
            if t in seen:
                continue
            ws = str(r.get("wms_state") or "").upper()
            st_l = str(r.get("wms_status") or "").lower()
            ck = str(r.get("check") or "")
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
                if t in curr.error_trackings and "Lỗi" in ck:
                    continue
            seen.add(t)
            eligible_trks.append(t)

        if not eligible_trks:
            QMessageBox.information(
                self,
                "Không có đơn cần chạy",
                "Không có đơn lỗi nào cần chạy lại!" if retry_failed_only else f"{curr.name} không có đơn mới hợp lệ để đẩy vào WMS!",
            )
            return

        run_opts = {
            "retry_failed_only": retry_failed_only,
            "only_states": list(only_states) if only_states else None,
            "eligible_trks": eligible_trks,
            "box_id": box_id,
            "fallback_box_id": fb_box,
        }

        # Điều phối Kho & Box chính + Box phụ qua WarehouseCoordinator
        can_run, status = self.coordinator.can_start_batch(curr.batch_num, curr.wh_code, box_id, fallback_box_id=fb_box)
        if not can_run:
            if status == "QUEUED":
                curr.status_text = f"⏳ Chờ kho {self.coordinator.active_wh}..."
                curr.progress_label = f"⏳ Đang xếp hàng đợi kho {curr.wh_code}..."
                curr.queued_run_opts = run_opts
                self._update_batch_tab_ui()
                self._update_qc_controls_state()
                self._append_wms_log(f"⏳ [{curr.name}] Khác kho đang chạy ({self.coordinator.active_wh}) -> Tự động đưa vào hàng đợi thông minh!")
                QMessageBox.information(
                    self,
                    "Đã xếp hàng đợi thông minh",
                    f"{curr.name} ({curr.wh_code}) đã được xếp vào hàng đợi! Khi Lô đang chạy kho {self.coordinator.active_wh} hoàn tất, hệ thống sẽ tự động kích hoạt {curr.name} ngay lập tức.",
                )
                return
            elif "ERROR_BOX_COLLISION" in status:
                QMessageBox.critical(self, "Trùng Mã Box ID", status)
                return
            else:
                QMessageBox.warning(self, "Không thể bắt đầu", f"Trạng thái: {status}")
                return

        curr.is_running = True
        curr.is_stopped = False
        curr.status_text = "⏳ Đang xử lý Turbo..."
        curr.progress_pct = 2
        curr.progress_label = f"⚡ Khởi tạo Turbo 3-Wave ({len(eligible_trks)} đơn)..."
        if curr is self.get_active_batch():
            self.prg_batch.setValue(2)
            self.lbl_wave_status.setText(curr.progress_label)
        self._update_qc_controls_state()
        self._update_batch_tab_ui()
        threading.Thread(target=self._run_wms_worker_batch, args=(curr, run_opts), daemon=True).start()

    def _stop_wms(self):
        curr = self.get_active_batch()
        if "Chờ kho" in (curr.status_text or "") and not curr.is_running:
            self.coordinator.cancel_batch(curr.batch_num)
            curr.status_text = "Đã hủy hàng đợi"
            curr.progress_label = "⏹️ Đã hủy hàng đợi"
            curr.queued_run_opts = None
            self._append_wms_log(f"⏹️ [{curr.name}] Đã hủy xếp hàng đợi.")
            self._update_qc_controls_state()
            self._update_batch_tab_ui()
            return
        if curr.is_running:
            curr.is_stopped = True
            if curr.cancel_event is not None:
                curr.cancel_event.set()
            curr.status_text = "Đang dừng..."
            # KHÔNG gọi coordinator.release_batch() ở đây — worker sẽ release trong finally khi pool kết thúc!
            self._append_wms_log(f"🛑 Đã gửi tín hiệu dừng tức thì tới {curr.name}! Chờ các request đang gửi hoàn tất...")
            self.btn_stop.setEnabled(False)
            self._update_batch_tab_ui()

    def _run_wms_worker_batch(self, batch: BatchContext, run_opts: Optional[dict] = None):
        opts = run_opts or {}
        box_id = (opts.get("box_id") or batch.box_id or "").strip().upper()
        fb_box = (opts.get("fallback_box_id") if "fallback_box_id" in opts else batch.fallback_box_id or "").strip().upper()
        wh_code = (batch.wh_code or "VNDL").strip().upper()
        rows_snapshot = list(batch.order_rows)
        eligible_set = set(opts.get("eligible_trks") or [])
        checkpoints = batch.order_checkpoints
        is_dmg_batch = (getattr(batch, "quality_mode", "GOOD") == "DAMAGE")
        def_q = 1 if is_dmg_batch else 0
        def_dt = int(getattr(batch, "damage_type", DEFAULT_DAMAGE_TYPE) or DEFAULT_DAMAGE_TYPE) if is_dmg_batch else 0
        def_dd = int(getattr(batch, "damage_degree", DEFAULT_DAMAGE_DEGREE) or DEFAULT_DAMAGE_DEGREE) if is_dmg_batch else 0
        def_rm = str(getattr(batch, "remark", "") or "").strip() if is_dmg_batch else ""

        orders_payload = []
        seen = set()
        for r in rows_snapshot:
            trk = r["tracking"]
            if trk in seen:
                continue
            if eligible_set and trk not in eligible_set:
                continue
            seen.add(trk)
            items = []
            for x in rows_snapshot:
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
                "asn": cp.get("asn") or self.tracking_to_asn.get(trk, ""),
                "qc_task_id": cp.get("qc_task_id") or self.tracking_to_task_id.get(trk, ""),
                "qc_done": bool(cp.get("qc_done", False)),
                "judge_done": bool(cp.get("judge_done", False)),
                "receive_done": bool(cp.get("receive_done", False)),
                "judge_map": cp.get("judge_map") or {},
                "received_skus": cp.get("received_skus") or [],
                "actual_box_id": cp.get("actual_box_id") or "",
            })

        ok_cnt = 0
        fail_cnt = 0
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
            wave_cfg = opts.get("wave_cfg") or WaveConfig()
            engine = WavePipelineEngine(
                base_client=base_client,
                coordinator=self.coordinator,
                config=wave_cfg,
                on_event=lambda ev: self.signals.pipeline_event.emit(ev),
            )
            summary = engine.run_batch(
                batch_num=batch.batch_num,
                wh_code=wh_code,
                primary_box_id=box_id,
                orders=orders_payload,
                fallback_box_id=fb_box,
                cancel_event=batch.cancel_event,
            )
            ok_cnt = len(summary.done_primary) + len(summary.done_fallback)
            fail_cnt = len(summary.failed_hard) + len(summary.deferred_box)
            batch.success_cnt = ok_cnt
            batch.fail_cnt = fail_cnt

            # Ghi lịch sử bulk 1 lần duy nhất sau khi xong lô
            if self.history_mgr:
                bulk_recs = []
                for cat_list, is_done in [
                    (summary.done_primary, True),
                    (summary.done_fallback, True),
                    (summary.deferred_box, False),
                    (summary.failed_hard, False),
                ]:
                    for it in cat_list:
                        trk = it["tracking"]
                        ord_rows = [r for r in rows_snapshot if r["tracking"] == trk]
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
                            "batch_num": batch.batch_num,
                            "wh_code": wh_code,
                            "box_id": eff_box,
                            "actual_box_id": it.get("actual_box_id") or "",
                            "skus": skus_meta,
                            "is_done": is_done,
                            "status": "DONE" if is_done else ("BOX_CONFLICT" if it.get("state") == "DEFERRED_BOX" else "FAILED"),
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
                    print(f"[PySide6 Bulk History Error]: {he}")
        except Exception as exc:
            self.signals.log_wms.emit(f"❌ [{batch.name}] Lỗi tiến trình Turbo: {exc}")
        finally:
            batch.is_running = False
            batch.cancel_event = None
            self.coordinator.release_batch(batch.batch_num)
            self.signals.batch_finished.emit(batch.batch_num, ok_cnt, fail_cnt)

    def _handle_pipeline_event(self, ev: dict):
        etype = ev.get("type")
        b_num = ev.get("batch_num")
        batch = self.get_batch_by_num(b_num)
        if not batch:
            return
        curr = self.get_active_batch()

        if etype == "log":
            self._append_wms_log(f"[{batch.name}] {ev.get('message', '')}")
        elif etype == "wave_start":
            batch.progress_label = f"{ev.get('label', '')} (0/{ev.get('total', 0)})"
            batch.progress_pct = max(batch.progress_pct, 5)
            self._dirty_batches.add(b_num)
        elif etype == "progress":
            batch.progress_pct = int(ev.get("pct", 0) or 0)
            batch.progress_label = f"{ev.get('label', '')} ({ev.get('done', 0)}/{ev.get('total', 0)})"
            if batch is curr:
                self.prg_batch.setValue(batch.progress_pct)
                self.lbl_wave_status.setText(batch.progress_label)
            self._dirty_batches.add(b_num)
        elif etype == "order_update":
            trk = ev.get("tracking")
            wms_state = ev.get("wms_state", "")
            wms_status = ev.get("wms_status", "")
            actual_box = ev.get("actual_box_id", "")
            for r in batch.order_rows:
                if r["tracking"] == trk:
                    r["wms_state"] = wms_state
                    r["wms_status"] = wms_status
                    if actual_box:
                        r["actual_box_id"] = actual_box
                    if ev.get("error"):
                        r["error_info"] = ev["error"]
            batch.order_checkpoints[trk] = {
                "asn": ev.get("asn", ""),
                "qc_task_id": ev.get("qc_task_id", ""),
                "qc_done": ev.get("qc_done", False),
                "judge_done": ev.get("judge_done", False),
                "receive_done": ev.get("receive_done", False),
                "judge_map": ev.get("judge_map") or {},
                "received_skus": ev.get("received_skus") or [],
                "actual_box_id": actual_box,
            }
            self._dirty_batches.add(b_num)
        elif etype == "auth_paused":
            self._set_qc_alert("🔒 Phiên đăng nhập Shopee WMS đã hết hạn! Hãy kết nối lại rồi chạy tiếp.", "ERROR")
            SoundService.beep_error()
        elif etype == "batch_done":
            sm = ev.get("summary") or {}
            batch.last_summary = sm
            batch.progress_pct = 100
            batch.progress_label = (
                f"🏁 Hoàn tất ({sm.get('elapsed_sec', 0)}s): "
                f"✅ {sm.get('done_primary_count', 0)} | 📦 phụ: {sm.get('done_fallback_count', 0)} | "
                f"🟠 chờ Box: {sm.get('deferred_box_count', 0)} | 🔴 lỗi: {sm.get('failed_hard_count', 0)}"
            )
            bad = sm.get("failed_hard_count", 0) + sm.get("deferred_box_count", 0)
            fb_cnt = sm.get("done_fallback_count", 0)
            self._dirty_batches.add(b_num)
            self._flush_dirty_batches()
            if batch is curr:
                if bad > 0 or fb_cnt > 0:
                    SoundService.beep_physical_alert()
                else:
                    SoundService.beep_success()
                self._show_batch_summary_dialog(batch)
            else:
                # Focus-safe: không bật modal cướp focus khi nhân viên đang bắn mã ở Lô khác!
                batch.has_unread_result = True
                self._set_qc_alert(
                    f"🏁 {batch.name} chạy ngầm đã xong ({sm.get('done_primary_count', 0)} OK / {bad} lỗi) — bấm sang tab {batch.name} để xem!",
                    "WARN" if bad else "SUCCESS",
                )
                self._update_batch_tab_ui()

    def _show_batch_summary_dialog(self, batch: BatchContext):
        sm = getattr(batch, "last_summary", None)
        if not sm:
            QMessageBox.information(self, "Tóm tắt Lô", f"{batch.name} chưa có kết quả chạy Turbo 3-Wave nào.")
            return

        dlg = QDialog(self)
        dlg.setWindowTitle(f"📊 Tóm tắt kết quả {batch.name} – Kho {sm.get('wh_code', batch.wh_code)}")
        dlg.resize(740, 560)
        lay = QVBoxLayout(dlg)
        lay.setSpacing(10)

        p_cnt = sm.get("done_primary_count", 0)
        fb_cnt = sm.get("done_fallback_count", 0)
        def_cnt = sm.get("deferred_box_count", 0)
        hard_cnt = sm.get("failed_hard_count", 0)
        elapsed = sm.get("elapsed_sec", 0)
        p_box = sm.get("primary_box_id", batch.box_id)
        fb_box = sm.get("fallback_box_id", batch.fallback_box_id)

        lbl_kpi = QLabel(
            f"🏁 {batch.name} hoàn tất trong {elapsed}s  |  "
            f"✅ Box chính [{p_box}]: {p_cnt}  |  📦 Box phụ [{fb_box or '—'}]: {fb_cnt}  |  "
            f"🟠 Chờ Box (Similar): {def_cnt}  |  🔴 Lỗi cứng: {hard_cnt}"
        )
        lbl_kpi.setWordWrap(True)
        lbl_kpi.setFont(QFont("Segoe UI", 10, QFont.Bold))
        lbl_kpi.setStyleSheet("background: #eff6ff; color: #1e3a8a; border: 1px solid #bfdbfe; border-radius: 8px; padding: 10px;")
        lay.addWidget(lbl_kpi)

        # 🚨 CẢNH BÁO RỔ VẬT LÝ
        pull_out = list(sm.get("failed_hard") or []) + list(sm.get("deferred_box") or [])
        move_fb = list(sm.get("done_fallback") or [])
        if pull_out or move_fb:
            alert_lines = ["🚨 CẢNH BÁO RỔ VẬT LÝ — VUI LÒNG KIỂM TRA HÀNG THỰC TẾ TRONG RỔ:"]
            if pull_out:
                alert_lines.append(f"• RÚT RA khỏi rổ chính [{p_box}]: {len(pull_out)} đơn chưa vào hệ thống WMS!")
            if move_fb:
                alert_lines.append(f"• NHẤC SANG rổ phụ [{fb_box}]: {len(move_fb)} đơn Similar SKU đã nhận vào Box phụ!")
            lbl_phys = QLabel("\n".join(alert_lines))
            lbl_phys.setWordWrap(True)
            lbl_phys.setFont(QFont("Segoe UI", 9, QFont.Bold))
            lbl_phys.setStyleSheet("background: #fef2f2; color: #991b1b; border: 2px solid #f87171; border-radius: 8px; padding: 10px;")
            lay.addWidget(lbl_phys)

        txt = QTextEdit()
        txt.setReadOnly(True)
        txt.setFont(QFont("Consolas", 9))
        lines = []
        if pull_out:
            lines.append("=== 🔴 ĐƠN CẦN RÚT KHỎI RỔ CHÍNH (LỖI / CHỜ BOX) ===")
            for it in pull_out:
                tag = "CHỜ BOX (Similar)" if it.get("state") == "DEFERRED_BOX" else f"LỖI [{it.get('failed_phase', '')}]"
                lines.append(f"  - {it.get('tracking')}  |  {tag}  |  {it.get('user_summary') or it.get('message', '')}")
            lines.append("")
        if move_fb:
            lines.append(f"=== 📦 ĐƠN CẦN NHẤC SANG RỔ PHỤ [{fb_box}] ===")
            for it in move_fb:
                lines.append(f"  - {it.get('tracking')}  ->  Box phụ [{it.get('actual_box_id') or fb_box}]")
            lines.append("")
        if not lines:
            lines.append("✅ Tuyệt vời! 100% đơn hàng đã nhận hoàn tất vào Box chính, không cần nhặt lại hàng!")
        txt.setText("\n".join(lines))
        lay.addWidget(txt, 1)

        h_btns = QHBoxLayout()
        if pull_out:
            btn_retry = QPushButton("🔄 Chạy lại đơn lỗi")
            btn_retry.setStyleSheet("background: #d97706; color: #ffffff; border-radius: 6px; padding: 6px 12px; font-weight: bold;")
            btn_retry.clicked.connect(lambda: (dlg.accept(), self._start_wms_thread(retry_failed_only=True, target_batch=batch)))
            h_btns.addWidget(btn_retry)

        if def_cnt > 0:
            btn_sim = QPushButton(f"📦 Đẩy {def_cnt} đơn Similar → Box mới")
            btn_sim.setStyleSheet("background: #7c3aed; color: #ffffff; border-radius: 6px; padding: 6px 12px; font-weight: bold;")
            def _push_sim():
                new_box, ok_in = QInputDialog.getText(dlg, "Nhập Box mới cho Similar SKU", "Nhập mã Box mới (khác Box chính):")
                if ok_in and new_box.strip():
                    dlg.accept()
                    self._start_wms_thread(only_states={"DEFERRED_BOX"}, override_box_id=new_box.strip().upper(), target_batch=batch)
            btn_sim.clicked.connect(_push_sim)
            h_btns.addWidget(btn_sim)

        if pull_out:
            btn_split = QPushButton("✂️ Tách lỗi → Lô mới")
            btn_split.setStyleSheet("background: #4f46e5; color: #ffffff; border-radius: 6px; padding: 6px 12px; font-weight: bold;")
            btn_split.clicked.connect(lambda: (dlg.accept(), self._split_failed_orders_to_new_batch(batch)))
            h_btns.addWidget(btn_split)

            btn_copy = QPushButton("📋 Copy DS lỗi")
            def _copy_failed():
                QApplication.clipboard().setText("\n".join(it.get("tracking", "") for it in pull_out))
                self._set_qc_alert(f"📋 Đã copy {len(pull_out)} mã vận đơn lỗi vào Clipboard!", "SUCCESS")
            btn_copy.clicked.connect(_copy_failed)
            h_btns.addWidget(btn_copy)

        h_btns.addStretch(1)
        btn_close = QPushButton("Đóng")
        btn_close.clicked.connect(dlg.accept)
        h_btns.addWidget(btn_close)
        lay.addLayout(h_btns)

        dlg.exec()

    def _split_failed_orders_to_new_batch(self, source_batch: Optional[BatchContext] = None):
        src = source_batch or self.get_active_batch()
        if src.is_running:
            QMessageBox.warning(self, "Đang chạy", f"{src.name} đang chạy WMS! Hãy đợi xong rồi tách.")
            return
        if len(self.batches) >= 20:
            QMessageBox.warning(self, "Giới hạn Lô", "Đã đạt tối đa 20 lô! Hãy xóa bớt lô cũ.")
            return

        failed_trks = []
        seen = set()
        for r in src.order_rows:
            t = r["tracking"]
            if t in seen:
                continue
            bucket = self._classify_row_filter_bucket(r)
            if bucket in ("error", "deferred"):
                seen.add(t)
                failed_trks.append(t)

        if not failed_trks:
            QMessageBox.information(self, "Không có đơn lỗi", f"{src.name} không có đơn lỗi / chờ Box nào để tách!")
            return

        self._save_active_batch_state()
        existing_nums = [b.batch_num for b in self.batches]
        new_num = (max(existing_nums) + 1) if existing_nums else 1
        new_b = BatchContext(new_num)
        new_b.wh_code = src.wh_code
        new_b.box_id = src.fallback_box_id or ""

        failed_set = set(failed_trks)
        moved_rows = []
        kept_rows = []
        for r in src.order_rows:
            if r["tracking"] in failed_set:
                nr = dict(r)
                nr["wms_state"] = ""
                nr["wms_status"] = ""
                moved_rows.append(nr)
            else:
                kept_rows.append(r)

        src.order_rows[:] = kept_rows
        for t in failed_set:
            src.scanned_trackings.discard(t)
            src.error_trackings.discard(t)
            cp = src.order_checkpoints.pop(t, None)
            if cp:
                new_b.order_checkpoints[t] = cp
            new_b.scanned_trackings.add(t)

        new_b.order_rows = moved_rows
        new_b._row_counter = len(moved_rows)
        self.batches.append(new_b)
        self.active_batch_idx = len(self.batches) - 1
        self._restore_active_batch_state()
        self._append_wms_log(f"✂️ Đã tách {len(failed_trks)} đơn lỗi từ {src.name} sang {new_b.name}!")
        self._set_qc_alert(f"✂️ Đã tách {len(failed_trks)} đơn lỗi sang {new_b.name}. Nhập Box mới rồi bấm RUN!", "SUCCESS")
        self._auto_save_state()

    def _open_batch_paste_dialog(self):
        curr = self.get_active_batch()
        if curr.is_running:
            QMessageBox.warning(self, "Đang chạy", f"{curr.name} đang chạy WMS! Hãy chuyển sang Lô khác để dán hàng loạt.")
            return

        dlg = QDialog(self)
        dlg.setWindowTitle(f"📋 Dán loạt 50–100 mã vận đơn vào {curr.name}")
        dlg.resize(540, 440)
        lay = QVBoxLayout(dlg)

        lbl = QLabel("Dán danh sách mã vận đơn (mỗi dòng 1 mã, hoặc cách nhau bằng dấu phẩy / khoảng trắng):")
        lbl.setWordWrap(True)
        lbl.setFont(QFont("Segoe UI", 9, QFont.Bold))
        lay.addWidget(lbl)

        txt = QTextEdit()
        txt.setPlaceholderText("SPXVN01...\nSPXVN02...\nSPXVN03...")
        lay.addWidget(txt, 1)

        chk_auto = QCheckBox("Tự động nhận đủ số lượng (Receive Qty = Return Qty) để bấm RUN ngay")
        chk_auto.setChecked(True)
        lay.addWidget(chk_auto)

        h_btn = QHBoxLayout()
        h_btn.addStretch(1)
        btn_cancel = QPushButton("Hủy")
        btn_cancel.clicked.connect(dlg.reject)
        btn_ok = QPushButton("⚡ Nạp & Tra cứu WMS (5 luồng)")
        btn_ok.setObjectName("btnPrimary")
        btn_ok.clicked.connect(dlg.accept)
        h_btn.addWidget(btn_cancel)
        h_btn.addWidget(btn_ok)
        lay.addLayout(h_btn)

        if dlg.exec() != QDialog.Accepted:
            return

        raw = txt.toPlainText().strip()
        tokens = [self._clean_code_str(x) for x in re.split(r"[\s,;]+", raw) if x.strip()]
        seen = set()
        unique_trks = []
        for tk_code in tokens:
            if tk_code and tk_code not in seen and tk_code not in curr.scanned_trackings:
                seen.add(tk_code)
                unique_trks.append(tk_code)

        if not unique_trks:
            QMessageBox.information(self, "Trống / Trùng", "Không có mã vận đơn mới nào để nạp!")
            return

        self._bulk_import_trackings(curr, unique_trks, auto_fill=chk_auto.isChecked())

    def _load_orders_from_intransit_file(self):
        curr = self.get_active_batch()
        if curr.is_running:
            QMessageBox.warning(self, "Đang chạy", f"{curr.name} đang chạy WMS! Hãy chuyển sang Lô khác.")
            return
        if not self.expected_data:
            QMessageBox.information(self, "Chưa có File In-Transit", "Vui lòng bấm '↑ Tải File In-Transit' trước!")
            return

        selected_wh = (self.cmb_wh.currentText() or "VNDL").strip().upper()
        candidates = []
        for trk in self.expected_data.keys():
            if trk in curr.scanned_trackings:
                continue
            k_wh = self.tracking_to_wh.get(trk)
            if k_wh and selected_wh and k_wh != selected_wh:
                continue
            candidates.append(trk)

        if not candidates:
            QMessageBox.information(self, "Đã nạp hết", "Tất cả các đơn hợp lệ trong File In-Transit đều đã có trong Lô hiện tại!")
            return

        limit, ok_in = QInputDialog.getInt(
            self,
            "⚡ Nạp nhanh từ File In-Transit",
            f"Tìm thấy {len(candidates)} đơn sẵn sàng trong file.\nNhập số lượng đơn muốn nạp vào {curr.name}:",
            min(100, len(candidates)),
            1,
            len(candidates),
            1,
        )
        if not ok_in:
            return

        chosen = candidates[:limit]
        self._bulk_import_trackings(curr, chosen, auto_fill=True)

    def _bulk_import_trackings(self, batch: BatchContext, trackings: list, auto_fill: bool = True):
        selected_wh = (self.cmb_wh.currentText() or "VNDL").strip().upper()
        has_session = self._has_valid_session()
        self._set_qc_alert(f"⏳ Đang tra cứu song song {len(trackings)} đơn từ WMS (5 luồng)...", "INFO")
        self._append_wms_log(f"📋 [{batch.name}] Bắt đầu nạp hàng loạt {len(trackings)} đơn (Auto-Fill={auto_fill})...")

        def _worker():
            results = []
            need_api = []
            for trk in trackings:
                resolved = self._resolve_tracking_alias(trk) or trk
                if resolved in self.expected_data and self.expected_data[resolved]:
                    results.append({
                        "tracking": resolved,
                        "asn": self.tracking_to_asn.get(resolved, ""),
                        "task_id": self.tracking_to_task_id.get(resolved, ""),
                        "items": self.expected_data[resolved],
                        "detected_wh": self.tracking_to_wh.get(resolved, selected_wh),
                    })
                else:
                    need_api.append(resolved)

            if need_api and has_session:
                base_client = WMSApiClient(
                    self.session_cookies,
                    self.session_csrf,
                    self.api_patterns,
                    selected_wh,
                    is_fake=self.is_fake_mode,
                    pool_maxsize=8,
                )

                def _lookup_one(t_code):
                    try:
                        c = base_client.clone_for_worker(box_id="", wh_code=selected_wh, allow_wh_switch=False)
                        asn, tid, items = c.fetch_order_skus(t_code)
                        d_wh = c.active_wh or selected_wh
                        if asn:
                            if "RIVNDB" in asn.upper():
                                d_wh = "VNDB"
                            elif "RIVNDL" in asn.upper():
                                d_wh = "VNDL"
                        return {"tracking": t_code, "asn": asn or "", "task_id": tid or "", "items": items or [], "detected_wh": d_wh}
                    except Exception:
                        return {"tracking": t_code, "asn": "", "task_id": "", "items": [], "detected_wh": selected_wh}

                with ThreadPoolExecutor(max_workers=5) as pool:
                    futs = [pool.submit(_lookup_one, t) for t in need_api]
                    for f in as_completed(futs):
                        results.append(f.result())
            else:
                for t_code in need_api:
                    results.append({"tracking": t_code, "asn": "", "task_id": "", "items": [], "detected_wh": selected_wh})

            self.signals.bulk_import_done.emit(batch.batch_num, results, auto_fill)

        threading.Thread(target=_worker, daemon=True).start()

    def _on_bulk_import_done(self, batch_num: int, results: list, auto_fill: bool):
        batch = self.get_batch_by_num(batch_num)
        if not batch:
            return
        selected_wh = (batch.wh_code or self.cmb_wh.currentText() or "VNDL").strip().upper()
        added = 0
        wrong_wh = 0
        no_data = 0
        is_dmg_b = (getattr(batch, "quality_mode", "GOOD") == "DAMAGE")
        b_q = 1 if is_dmg_b else 0
        b_dt = int(getattr(batch, "damage_type", DEFAULT_DAMAGE_TYPE) or DEFAULT_DAMAGE_TYPE) if is_dmg_b else 0
        b_dd = int(getattr(batch, "damage_degree", DEFAULT_DAMAGE_DEGREE) or DEFAULT_DAMAGE_DEGREE) if is_dmg_b else 0
        b_rm = str(getattr(batch, "remark", "") or "") if is_dmg_b else ""

        for res in results:
            trk = res["tracking"]
            if trk in batch.scanned_trackings:
                continue
            d_wh = (res.get("detected_wh") or "").upper()
            if d_wh and selected_wh and d_wh != selected_wh:
                wrong_wh += 1
                self._append_wms_log(f"⚠️ [BỎ QUA SAI KHO] Đơn {trk} thuộc kho {d_wh} (đang chọn {selected_wh})")
                continue

            asn = res.get("asn") or ""
            tid = res.get("task_id") or ""
            items = res.get("items") or []
            if asn:
                self.tracking_to_asn[trk] = asn
            if tid:
                self.tracking_to_task_id[trk] = tid
            if d_wh:
                self.tracking_to_wh[trk] = d_wh

            batch.scanned_trackings.add(trk)
            if items:
                self.expected_data[trk] = items
                total_qty = sum(int(it.get("return_qty", 1)) for it in items)
                is_combo = (len(items) > 1) or (total_qty > 1)
                for it in items:
                    sku_b = it.get("sku", "")
                    ret_q = int(it.get("return_qty", 1) or 1)
                    recv_q = ret_q if auto_fill else 0
                    chk_st = "Đủ ✓" if auto_fill else f"Chờ kiểm (0/{ret_q})"
                    batch._row_counter += 1
                    batch.order_rows.append({
                        "tracking": trk,
                        "sku": sku_b,
                        "item_name": it.get("item_name", ""),
                        "return_qty": ret_q,
                        "receive_qty": recv_q,
                        "check": chk_st,
                        "wms_status": "",
                        "is_combo": is_combo,
                        "barcodes": list(it.get("barcodes") or []),
                        "sku_quality": b_q,
                        "damage_type": b_dt,
                        "damage_degree": b_dd,
                        "remark": b_rm,
                    })
                added += 1
            else:
                batch._row_counter += 1
                batch.order_rows.append({
                    "tracking": trk,
                    "sku": "— Chưa có data trên WMS —",
                    "item_name": "",
                    "return_qty": 0,
                    "receive_qty": 0,
                    "check": "Không có data ⚠️",
                    "wms_status": "",
                    "is_combo": False,
                    "barcodes": [],
                    "sku_quality": b_q,
                    "damage_type": b_dt,
                    "damage_degree": b_dd,
                    "remark": b_rm,
                })
                no_data += 1

        if batch is self.get_active_batch():
            self._row_counter = batch._row_counter
            self._refresh_qc_table(save_state=True)
        else:
            self._auto_save_state()
        self._update_batch_tab_ui()
        self._set_qc_alert(
            f"✅ Đã nạp {added} đơn hợp lệ vào {batch.name} (Không data: {no_data} | Bỏ qua sai kho: {wrong_wh}). Sẵn sàng bấm RUN TURBO!",
            "SUCCESS" if added > 0 else "WARN",
        )
        SoundService.beep_success()

    def closeEvent(self, event):
        try:
            for b in self.batches:
                if b.is_running:
                    b.is_stopped = True
                    if b.cancel_event is not None:
                        b.cancel_event.set()
            self._auto_save_state()
        except Exception:
            pass
        super().closeEvent(event)

    # ── Auto-save & Restore State Management ──────────────────
    def _auto_save_state(self):
        try:
            self._save_active_batch_state()
            batch_states = [b.to_dict() for b in self.batches]
            self.state_mgr.save_all(
                arriving_rows=self.arriving_rows,
                arriving_scanned=self.arriving_scanned,
                order_rows=self.order_rows,
                scanned_trackings=self.scanned_trackings,
                error_trackings=self.error_trackings,
                tracking_to_asn=self.tracking_to_asn,
                tracking_to_task_id=self.tracking_to_task_id,
                tracking_to_wh=self.tracking_to_wh,
                expected_data=self.expected_data,
                upc_map=self.upc_map,
                alias_to_tracking=self.alias_to_tracking,
                current_tracking=self.current_tracking,
                batch_states=batch_states,
                active_batch=self.active_batch_idx,
                box_id=self.ent_box.text().strip(),
                wh_code=self.cmb_wh.currentText().strip()
            )
        except Exception as e:
            print(f"[ModernWMSApp] Lỗi auto save state: {e}")

    def _load_cached_session_state(self):
        try:
            cached = self.state_mgr.load_all()
            if not cached:
                self._update_batch_tab_ui()
                return

            # Phục hồi Arriving
            if cached.get("arriving_rows"):
                self.arriving_rows = cached["arriving_rows"]
                self.arriving_scanned = cached.get("arriving_scanned", set())
                self._refresh_arriving_table()

            # Phục hồi Metadata
            if cached.get("tracking_to_asn"): self.tracking_to_asn = cached["tracking_to_asn"]
            if cached.get("tracking_to_task_id"): self.tracking_to_task_id = cached["tracking_to_task_id"]
            if cached.get("tracking_to_wh"): self.tracking_to_wh = cached["tracking_to_wh"]
            if cached.get("expected_data"): self.expected_data = cached["expected_data"]
            if cached.get("upc_map"): self.upc_map = cached["upc_map"]
            if cached.get("alias_to_tracking"): self.alias_to_tracking = cached["alias_to_tracking"]

            # Phục hồi danh sách các Lô (Multi-Batch)
            cached_batches = cached.get("batch_states", [])
            if cached_batches:
                self.batches = [BatchContext.from_dict(b) for b in cached_batches]
                self.active_batch_idx = max(0, min(cached.get("active_batch", 0), len(self.batches) - 1))
                self._restore_active_batch_state()
            else:
                if cached.get("order_rows"):
                    self.batches[0].order_rows = cached["order_rows"]
                    self.batches[0].scanned_trackings = cached.get("scanned_trackings", set())
                    self.batches[0].error_trackings = cached.get("error_trackings", set())
                    self.batches[0].current_tracking = cached.get("current_tracking", "")
                    self._restore_active_batch_state()
                else:
                    self._update_batch_tab_ui()

            if cached.get("wh_code") and not self.cmb_wh.currentText().strip():
                self.cmb_wh.setCurrentText(cached["wh_code"])
            if cached.get("box_id") and not self.ent_box.text().strip():
                self.ent_box.setText(cached["box_id"])

            self._append_wms_log("🛡️ [Zero-Data-Loss] Đã tự động khôi phục toàn bộ các Lô và dữ liệu phiên làm việc trước đó!")
        except Exception as e:
            print(f"[ModernWMSApp] Lỗi tải cache state: {e}")
            self._update_batch_tab_ui()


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

