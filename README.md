# 📦 Auto Fail Delivery Assistant (Shopee WMS)

Công cụ tự động hóa quy trình xử lý hàng hoàn (**Return Inbound — Arriving & QC → Judging → Mass Receive**) trực tiếp trên giao diện Shopee WMS dưới dạng **Floating HUD Bookmarklet**.

---

## 📁 Cấu trúc mã nguồn

```text
auto-fail-delivery/
├── autofd.py                     # FastAPI Router chính (Entrypoint gọn nhẹ, kết nối các module)
├── config_utils.py               # Cấu hình hệ thống, hằng số WMS, nhận diện 3PL & tự động ghép bundle JS
├── wms_api_client.py             # WMSApiClient: Xử lý Arriving, QC, Judging, Mass Receive, giải mã Barcode/Combo
├── auth_service.py               # Xác thực tài khoản & phân quyền Central Hub (@shopee.com)
├── report_service.py             # Đọc file In-Transit thông minh (ffill, chống cột giá), truy vấn DB & xuất Excel
├── index.html                    # Giao diện trang cài đặt Bookmarklet (/autofd/)
├── sku_block.json                # Danh sách mã SKU bị chặn (Blocklist)
├── static/
│   ├── modules/                  # Các module JS nhỏ tách biệt theo từng chức năng:
│   │   ├── 01_core_helpers.js        # API Sniffer, đổi kho (VNDL/VNDB), nhận diện Tracking/3PL, âm thanh TTS
│   │   ├── 02_hud_styles_and_html.js # CSS giao diện & HTML khung HUD + các Modal
│   │   ├── 03_hud_window.js          # Kéo thả 4 cạnh, phóng to/thu nhỏ, chỉnh Log Console, Dark/Light mode
│   │   ├── 04_tab_arriving.js        # Logic Tab 1: Arriving Auto, in phiếu A4, Upload Data
│   │   ├── 05_tab_qc.js              # Logic Tab 2: Quản lý Lô, đọc In-Transit, Auto QC, Context Menu, quét đơn/SKU
│   │   ├── 06_wms_pipeline.js        # Chuỗi gọi API WMS trực tiếp (fetchWmsOrderSkus & auto_process_order)
│   │   └── 07_central_auth.js        # Xác thực đăng nhập Central Hub trên giao diện HUD
│   └── autofd_bookmarklet.js     # File bundle tự động được ghép từ static/modules/*.js để trình duyệt tải 1 lần
└── README.md                     # Tài liệu hướng dẫn bảo trì
```

---

## 🛠️ Quy trình chỉnh sửa & Cập nhật lên Server (Dành cho Maintainer)

### 1. Clone dự án về máy lần đầu
```bash
git clone https://github.com/ptnhan97/auto-fail-delivery.git
cd auto-fail-delivery
```

### 2. Chỉnh sửa & Kiểm tra
- **Logic giao diện HUD & gọi API trực tiếp trên Shopee WMS**: nằm tại `static/autofd_bookmarklet.js`.
  - **Tab 1 (`1. Arriving Auto`)**: Quét đơn nhận diện 3PL (`SPX` / `GHN` / `WH`), Arrive tức thì hoặc gom đợt, in/xuất Phiếu Giao Nhận.
  - **Tab 2 (`2. QC → Judge → Mass Receive`)**: Quét đơn đọc SKU vật lý thực tế & `receivable_qty` từ WMS (`riqc/get_qc_work_list`, `riqc/get_qc_sku_info`, `riasn/get_oms_sku_list`), quét đối chiếu SKU/UPC (`upc_barcode3`) và tự động chạy chuỗi `QC -> Judging -> Mass Receive` vào Box.
- **Backend & Trang cài đặt Bookmarklet**: nằm tại `autofd.py` và `index.html`.
- Chạy thử độc lập tại máy cá nhân (nếu cần kiểm tra giao diện `/autofd/`):
  ```bash
  pip install fastapi uvicorn openpyxl pandas requests pyjwt bcrypt
  python autofd.py
  ```
  Sau đó mở trình duyệt tại `http://127.0.0.1:8005`.

### 3. Đẩy code mới lên GitHub & Cập nhật Máy chủ
Sau khi chỉnh sửa xong, thực hiện commit và push lên nhánh `main`:
```bash
git add .
git commit -m "fix: mô tả ngắn gọn nội dung cập nhật"
git push origin main
```

Sau khi push thành công:
1. Mở **SeaTalk** và nhắn lệnh `/update` cho bot **Karen**.
2. Máy chủ sẽ tự động kéo code mới từ repo `auto-fail-delivery` về thư mục vận hành và khởi động lại dịch vụ Web (nếu cần).
3. Trên trình duyệt Shopee WMS, bấm lại vào **Bookmark Auto Fail Delivery** để tải ngay phiên bản mới nhất.
