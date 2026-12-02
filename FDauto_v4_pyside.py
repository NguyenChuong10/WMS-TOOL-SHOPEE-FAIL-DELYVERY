# =============================================================================
# Shopee WMS Smart RPA  –  v4 (PySide6 Ultra Modern Edition)
# File khởi chạy gốc (Thin Entrypoint) -> gọi module giao diện trong desktop/
# =============================================================================

import os
import sys

PROJECT_ROOT = os.path.dirname(os.path.abspath(__file__))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)
try:
    os.chdir(PROJECT_ROOT)
except Exception:
    pass

os.environ["PYTHONIOENCODING"] = "utf-8"
os.environ["PYTHONUTF8"] = "1"

from desktop.pyside_app import main


if __name__ == "__main__":
    main()
