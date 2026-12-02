"""
Entrypoint khởi chạy Web Server & Bookmarklet API (FastAPI).

Giữ nguyên tại thư mục gốc để các lệnh triển khai như `python autofd.py`
hoặc `uvicorn autofd:app --host 0.0.0.0 --port 8005` hoạt động tương thích 100%.
"""

import os
import sys

PROJECT_ROOT = os.path.dirname(os.path.abspath(__file__))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from config.settings import SERVER_HOST, SERVER_PORT
from web.app import app

__all__ = ["app"]


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=SERVER_HOST, port=SERVER_PORT)
