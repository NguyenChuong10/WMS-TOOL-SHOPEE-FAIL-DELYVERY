# 📦 Auto Fail Delivery Assistant (Shopee WMS)

Công cụ tự động hóa quy trình xử lý hàng hoàn (**Return Inbound — Arriving & QC → Judging → Mass Receive**) chuyên dụng cho Shopee WMS, hỗ trợ song song 2 nền tảng:
1. **Web Floating HUD Bookmarklet**: Chạy trực tiếp trên tab trình duyệt Shopee WMS (`https://wms.ssc.shopee.vn`).
2. **Desktop App (Windows v4 Portable)**: Ứng dụng Desktop độc lập giao diện hiện đại CustomTkinter 2026 & PySide6 Ultra Edition.

---

## 🌟 Tính năng nổi bật trên cả 2 nền tảng

- **Kiểm tra kho tự động (Cross-Warehouse Validation)**:
  - Tự động nhận diện đơn thuộc kho `VNDL` hay `VNDB`.
  - Nếu nhân viên chọn sai kho (VD đang chọn `VNDL` mà quét đơn của `VNDB`), hệ thống tự động từ chối nhận đơn, cảnh báo đỏ và phát giọng nói TTS tiếng Việt: *"Lỗi, đơn kho VNDB"*.
- **Nhận diện & Lọc Barcode / SKU lạ thông minh (Multi-SKU Mapping)**:
  - Khi quét mã vạch sản phẩm liên kết với nhiều SKU (như `8934868175223`) hoặc mã phụ seller (như `No045-X`), hệ thống tự động truy vấn `riqc/scan_sku_id`, lọc lấy đúng SKU có **`is_abnormal == 0`** (`Abnormal = N`) và thuộc đơn hàng.
  - Tự động xóa bỏ dòng lỗi sai món trước đó, tăng số lượng nhận (`Receive Qty`), và chuyển trạng thái sang **`Đủ ✓`**.
- **Hiển thị ảnh sản phẩm trực tiếp (Live SKU Thumbnail Card)**:
  - Hiển thị trực tiếp ảnh sản phẩm của SKU đang kiểm tra giúp nhân viên đối chiếu trực quan với hàng thực tế.
- **Hệ thống giọng đọc tiếng Việt (TTS Voice Feedback)**:
  - Tự động đọc: *"Có"*, *"Đủ"*, *"Đủ món này"*, *"Lỗi dư hàng"*, *"Lỗi sai món"*, *"Lỗi, đơn kho VNDB / VNDL"*.
- **Quy trình 3 bước khép kín (QC → Judging → Mass Receive)**:
  - Chạy tự động: Lưu Batch QC ➔ Hoàn tất QC ➔ Xử lý ShortageReturn trong Judging ➔ Confirm Judging ➔ Nhận hàng vào Box thiết bị (`scan_device_id` ➔ `select_asn` ➔ `receive`).

---

## 📁 Cấu trúc mã nguồn

```text
auto-fail-delivery/
├── autofd.py                     # FastAPI Router chính (Backend server & API endpoints)
├── config_utils.py               # Cấu hình hệ thống, hằng số WMS, nhận diện 3PL & tự động bundle JS
├── wms_api_client.py             # WMSApiClient: Xử lý Arriving, QC, Judging, Mass Receive, giải mã Barcode
├── auth_service.py               # Xác thực tài khoản & phân quyền Central Hub (@shopee.com)
├── report_service.py             # Đọc file In-Transit thông minh (ffill, chống cột giá), truy vấn DB & xuất Excel
├── index.html                    # Giao diện trang cài đặt Bookmarklet (/autofd/)
├── sku_block.json                # Danh sách mã SKU bị chặn (Blocklist)
├── static/                       # Mã nguồn Web Bookmarklet:
│   ├── modules/                  # 7 module JS tách biệt:
│   │   ├── 01_core_helpers.js        # API Sniffer, đổi kho (VNDL/VNDB), nhận diện Tracking/3PL, âm thanh TTS
│   │   ├── 02_hud_styles_and_html.js # CSS giao diện & HTML khung HUD + Khung ảnh SKU Live
│   │   ├── 03_hud_window.js          # Kéo thả 4 cạnh, phóng to/thu nhỏ, Dark/Light mode
│   │   ├── 04_tab_arriving.js        # Logic Tab 1: Arriving Auto, in phiếu A4
│   │   ├── 05_tab_qc.js              # Logic Tab 2: Quản lý Lô, đọc In-Transit, kiểm tra sai kho, quét đơn/SKU
│   │   ├── 06_wms_pipeline.js        # Chuỗi gọi API WMS trực tiếp (lọc is_abnormal=0, ảnh sản phẩm)
│   │   └── 07_central_auth.js        # Xác thực đăng nhập Central Hub trên giao diện HUD
│   └── autofd_bookmarklet.js     # Bundle JS tổng hợp tự động từ static/modules/*.js
├── desktop_app/                  # Ứng dụng Desktop Windows (v4 Portable):
│   ├── FDauto_v4.py                  # Entrypoint CustomTkinter 2026 Edition
│   ├── FDauto_v4_pyside.py           # Entrypoint PySide6 Ultra Edition
│   ├── app_ui.py                     # Giao diện chính CustomTkinter
│   ├── tab_qc.py                     # Module Tab QC & Batch logic
│   ├── tab_arriving.py               # Module Tab Arriving & in phiếu
│   ├── wms_api_client.py             # WMSApiClient độc lập cho Desktop
│   ├── sound_service.py              # Âm thanh beep & TTS Windows
│   ├── api_patterns.json             # Học và lưu trữ mẫu API WMS
│   ├── CHAY_TOOL.bat                 # Khởi động CustomTkinter 2026 kèm console log
│   ├── CHAY_TOOL_AN_CONSOLE.vbs      # Khởi động êm ái ẩn console
│   ├── Run_WMS_v4_PySide6.bat        # Khởi động giao diện PySide6 hiện đại
│   └── HUONG_DAN_SU_DUNG.txt         # Hướng dẫn chi tiết cho nhân viên kho
└── README.md                     # Tài liệu hướng dẫn
```

---

## 🛠️ Hướng dẫn sử dụng & Khởi chạy

### Nền tảng 1: Web Floating HUD Bookmarklet
1. Mở trang web Shopee WMS tại `https://wms.ssc.shopee.vn`.
2. Bấm vào nút Bookmark **Auto Fail Delivery** trên thanh dấu trang trình duyệt.
3. Cửa sổ nổi (HUD) sẽ xuất hiện trực tiếp ngay trên trang web WMS, sẵn sàng quét đơn.

### Nền tảng 2: Desktop Windows App
1. Truy cập thư mục `desktop_app/`.
2. Nhấp đúp vào:
   - `CHAY_TOOL.bat` để mở giao diện CustomTkinter 2026.
   - `Run_WMS_v4_PySide6.bat` để mở giao diện PySide6 hiện đại.

---

## 🚀 Quy trình cập nhật máy chủ (Maintainer)

Sau khi chỉnh sửa xong, commit và đẩy lên nhánh `main`:
```bash
git add .
git commit -m "feat: dong bo giao dien va tinh nang desktop sang bookmarklet & tich hop desktop_app"
git push origin main
```
Sau đó nhắn lệnh `/update` cho bot **Karen** trên SeaTalk để máy chủ tự động cập nhật.
