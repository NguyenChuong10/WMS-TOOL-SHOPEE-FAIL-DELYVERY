# =============================================================================
# Shopee WMS Smart RPA  –  v4 (CustomTkinter 2026 Modern Edition)
# Giữ nguyên 100% bố cục gốc của v3 – Thiết kế lại hoàn toàn bằng CustomTkinter
# Tab 1: ARRIVING – Scan đơn, TTS "Có", Export Data, Run WMS Arrive
# Tab 2: QC → JUDGE → RECEIVE – Tự động hóa Đơn Lẻ & Combo, Auto-Scroll, Multi-Batch
# Tác giả : nhan.phamtien@shopee.com  |  Upgraded by Antigravity
# =============================================================================

import os
import sys
import tkinter as tk
from tkinter import messagebox

# ── Tự động chuyển sang venv cục bộ nếu chạy bằng python toàn cục ──────────────
_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

_VENV_CANDIDATES = [
    os.path.join(_SCRIPT_DIR, "python-portable", "python.exe"),
    os.path.join(_SCRIPT_DIR, "venv", "bin", "python3"),
    os.path.join(_SCRIPT_DIR, "venv", "bin", "python"),
    os.path.join(_SCRIPT_DIR, "venv", "Scripts", "python.exe"),
    os.path.join(_SCRIPT_DIR, ".venv", "bin", "python3"),
    os.path.join(_SCRIPT_DIR, ".venv", "Scripts", "python.exe"),
]
for _cand in _VENV_CANDIDATES:
    if os.path.isfile(_cand) and os.path.abspath(sys.executable) != os.path.abspath(_cand):
        try:
            import customtkinter
            break
        except ImportError:
            os.execv(_cand, [_cand] + sys.argv)

try:
    import customtkinter as ctk
    CTK_OK = True
except ImportError:
    CTK_OK = False
    _root = tk.Tk()
    _root.withdraw()
    messagebox.showerror(
        "Thiếu thư viện",
        "Chưa cài đặt thư viện 'customtkinter'.\n\n"
        "Vui lòng chạy file './run.sh' hoặc cài qua venv:\n"
        "./venv/bin/python3 -m pip install customtkinter pillow pandas openpyxl requests playwright"
    )
    sys.exit(1)

# ── Import các module con đã tách ─────────────────────────────────────────────
from constants import (
    WMS_BASE,
    URL_ARRIVING,
    URL_QC,
    URL_RECEIVE,
    URL_JUDGE,
    REQUIRED_PATTERNS,
    DEFAULT_PATTERNS,
    CARRIER_PREFIXES,
    PANDAS_OK,
    REQUESTS_OK,
    PLAYWRIGHT_OK,
    WINSOUND_OK,
)
from sound_service import SoundService
from api_learner import APILearner
from wms_api_client import WMSApiClient
from tab_arriving import ArrivingTabMixin
from tab_qc import QCTabMixin
from app_ui import ShopeeWMSApp


# =============================================================================
# ENTRY POINT
# =============================================================================
def main():
    root = ctk.CTk()
    app = ShopeeWMSApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
