# =============================================================================
# Shopee WMS Smart RPA  –  v4 (CustomTkinter 2026 Modern Edition)
# Giữ nguyên 100% bố cục gốc của v3 – Thiết kế lại hoàn toàn bằng CustomTkinter
# Tab 1: ARRIVING – Scan đơn, TTS "Có", Export Data, Run WMS Arrive
# Tab 2: QC → JUDGE → RECEIVE – Tự động hóa Đơn Lẻ & Combo, Auto-Scroll, Multi-Batch
# Tác giả : nhan.phamtien@shopee.com  |  Upgraded by Antigravity
# =============================================================================

import os
import sys
import traceback
import tkinter as tk
from tkinter import messagebox

# ── Đảm bảo thư mục làm việc và sys.path luôn trỏ đúng về thư mục chứa app ────
_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)
try:
    os.chdir(_SCRIPT_DIR)
except Exception:
    pass

# ── Cấu hình UTF-8 an toàn cho stdout/stderr (đặc biệt khi chạy bằng pythonw.exe / .exe) ─
os.environ["PYTHONIOENCODING"] = "utf-8"
os.environ["PYTHONUTF8"] = "1"
_LOG_FILE = os.path.join(_SCRIPT_DIR, "app_runtime.log")
try:
    if sys.stdout is None or sys.stderr is None:
        _log_stream = open(_LOG_FILE, "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = _log_stream
        if sys.stderr is None:
            sys.stderr = _log_stream
    else:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        if hasattr(sys.stderr, "reconfigure"):
            sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

# ── Tự động chuyển sang venv cục bộ nếu chạy bằng python toàn cục thiếu thư viện ─
_VENV_CANDIDATES = [
    os.path.join(_SCRIPT_DIR, "python-portable", "python.exe"),
    os.path.join(_SCRIPT_DIR, "venv", "bin", "python3"),
    os.path.join(_SCRIPT_DIR, "venv", "bin", "python"),
    os.path.join(_SCRIPT_DIR, "venv", "Scripts", "python.exe"),
    os.path.join(_SCRIPT_DIR, ".venv", "bin", "python3"),
    os.path.join(_SCRIPT_DIR, ".venv", "Scripts", "python.exe"),
]
for _cand in _VENV_CANDIDATES:
    if os.path.isfile(_cand):
        try:
            import customtkinter
            break
        except ImportError:
            if os.path.abspath(sys.executable) != os.path.abspath(_cand):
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
        "Vui lòng chạy bằng python-portable đi kèm trong thư mục!"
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
    try:
        root = ctk.CTk()
        app = ShopeeWMSApp(root)
        # Đưa cửa sổ lên trên cùng để hiển thị ngay trước mắt người dùng
        try:
            root.deiconify()
            root.lift()
            root.attributes("-topmost", True)
            root.after(400, lambda: root.attributes("-topmost", False))
            root.focus_force()
        except Exception:
            pass
        root.mainloop()
    except Exception as exc:
        err_msg = traceback.format_exc()
        try:
            with open(_LOG_FILE, "a", encoding="utf-8") as f:
                f.write("\n=== CRASH LOG ===\n" + err_msg + "\n")
        except Exception:
            pass
        try:
            _err_root = tk.Tk()
            _err_root.withdraw()
            messagebox.showerror(
                "Shopee WMS Smart RPA v4 - Lỗi Khởi Động",
                f"Đã xảy ra lỗi khi khởi động ứng dụng:\n\n{exc}\n\nChi tiết đã lưu tại: app_runtime.log"
            )
        except Exception:
            pass


if __name__ == "__main__":
    main()
