"""
run_ui.py
=========
Khởi chạy Web App React.js và tự động mở trình duyệt web.
"""

import os
import sys
import time
import webbrowser
import threading
from app import app

def open_browser():
    time.sleep(1.2)
    url = "http://localhost:5000"
    print(f"🌐 Đang mở giao diện trên trình duyệt: {url}")
    webbrowser.open(url)

if __name__ == "__main__":
    port = 5000
    print("=" * 60)
    print("  🚀 VNDL & VNDB - Hệ Thống Quản Lý Dữ Liệu Hoàn Hàng (React.js)")
    print(f"  🔗 URL: http://localhost:{port}")
    print("=" * 60)

    # Mở trình duyệt trong thread riêng
    threading.Thread(target=open_browser, daemon=True).start()

    # Chạy server
    app.run(host="0.0.0.0", port=port, debug=False)
