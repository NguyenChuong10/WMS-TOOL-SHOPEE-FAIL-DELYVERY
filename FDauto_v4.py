# =============================================================================
# Shopee WMS Smart RPA  –  v4 (CustomTkinter 2026 Modern Edition)
# File khởi chạy gốc (Thin Entrypoint) -> gọi module giao diện trong desktop/
# =============================================================================

import os
import sys
import traceback
import tkinter as tk
from tkinter import messagebox

# Đảm bảo sys.path và thư mục làm việc luôn neo về gốc dự án
PROJECT_ROOT = os.path.dirname(os.path.abspath(__file__))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)
try:
    os.chdir(PROJECT_ROOT)
except Exception:
    pass

# Cấu hình UTF-8 an toàn cho stdout/stderr (đặc biệt khi chạy bằng pythonw.exe)
os.environ["PYTHONIOENCODING"] = "utf-8"
os.environ["PYTHONUTF8"] = "1"

_LOGS_DIR = os.path.join(PROJECT_ROOT, "data", "logs")
os.makedirs(_LOGS_DIR, exist_ok=True)
_LOG_FILE = os.path.join(_LOGS_DIR, "app_runtime.log")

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

# Tự động chuyển sang Python Portable / venv cục bộ nếu Python toàn cục thiếu thư viện
_VENV_CANDIDATES = [
    os.path.join(PROJECT_ROOT, "python-portable", "python.exe"),
    os.path.join(os.path.dirname(PROJECT_ROOT), "python-portable", "python.exe"),
    os.path.join(PROJECT_ROOT, "venv", "bin", "python3"),
    os.path.join(PROJECT_ROOT, "venv", "bin", "python"),
    os.path.join(PROJECT_ROOT, "venv", "Scripts", "python.exe"),
    os.path.join(PROJECT_ROOT, ".venv", "bin", "python3"),
    os.path.join(PROJECT_ROOT, ".venv", "Scripts", "python.exe"),
]
for _cand in _VENV_CANDIDATES:
    if os.path.isfile(_cand):
        try:
            import customtkinter  # noqa: F401
            break
        except ImportError:
            if os.path.abspath(sys.executable) != os.path.abspath(_cand):
                os.execv(_cand, [_cand] + sys.argv)

try:
    import customtkinter as ctk
except ImportError:
    _root = tk.Tk()
    _root.withdraw()
    messagebox.showerror(
        "Thiếu thư viện",
        "Chưa cài đặt thư viện 'customtkinter'.\n\n"
        "Vui lòng chạy bằng python-portable hoặc cài dependencies trong requirements.txt!",
    )
    sys.exit(1)

from desktop.ctk_app import ShopeeWMSApp


def main():
    try:
        root = ctk.CTk()
        ShopeeWMSApp(root)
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
                f"Đã xảy ra lỗi khi khởi động ứng dụng:\n\n{exc}\n\nChi tiết đã lưu tại: {_LOG_FILE}",
            )
        except Exception:
            pass


if __name__ == "__main__":
    main()
