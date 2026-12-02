# 📦 Shopee WMS Smart RPA — v5.1 (Auto Fail Delivery)

Công cụ tự động hóa quy trình xử lý hàng hoàn (**Return Inbound: Arriving → QC Good/Damage → Judging → Mass Receive vào Box**) chuyên dụng cho Shopee WMS (`https://wms.ssc.shopee.vn`), hỗ trợ **2 kho `VNDL` & `VNDB`** trên cả **Desktop App Windows (`.exe` độc lập)** và **Web Floating HUD Bookmarklet**.

---

## 🌟 Tính năng nổi bật ở v5.1

### 1. Giao diện SaaS Trắng – Shopee Orange & 3 Chế độ riêng biệt
- **Arriving**: Quét từng đơn, **Import List** (dán danh sách) hoặc **Upload File** hàng loạt (`.xlsx`, `.xls`, `.csv`, `.txt`), đẩy `arrival/scan_sheet_id` hàng loạt và xuất Excel **tách riêng 2 cột `Đơn VNDL` & `Đơn VNDB`** (2 sheet: `Tach_VNDL_VNDB` và `Chi_Tiet_Tat_Ca`).
- **QC Good (Rổ Lẻ)**: Kiểm tra hàng tốt, tự động kiểm tra quy tắc **Rổ Lẻ (`Odd Box`)** và đẩy vào Box.
- **QC Damage (Rổ Chẵn)**: Không gian làm việc riêng cho hàng hư hỏng (`sku_quality=1`), hỗ trợ chọn `Loại hư hỏng`, `Mức độ`, `Remark`, preset nhanh, nút `Áp cả Lô`, và kiểm tra **Rổ Chẵn (`Even Box`)**.

### 2. Kiến trúc Turbo 3-Wave Concurrent Pipeline
- Chạy cuốn chiếu đa luồng qua [`core/wave_pipeline.py`](core/wave_pipeline.py):
  - **Pre-Flight** → **Wave 1 (QC)** → **Wave 2 (Judging)** → **Wave 3a (Box chính)** → **Auto-Retry Tầng 1** (tối đa 4 lượt cho lỗi tạm thời như `-3042000`, `not found judge task`, `not found receiveTask`) → **Wave 3b (Box phụ)** cho nhóm `Similar SKU Cannot Mix` / `Box Full`.
- Đồng bộ 1:1 luồng Judge với Bookmarklet (`judge/scan_sheet_id` → `check_is_all_judged` → `get_working_list` / `scan_sku_id` → `next_item_judge` → `confirm_judge`).
- Hỗ trợ chạy **nhiều Lô song song** theo từng kho qua [`core/warehouse_coordinator.py`](core/warehouse_coordinator.py), **Tách lỗi → Lô mới**, **Chạy lại đơn lỗi**, và **Báo cáo Tóm tắt** từng Lô.

### 3. Tra cứu Khu / Vị trí On-Hand & Lối (Path) hỗ trợ Putaway
- Tự động gọi `search_onhand_map` chạy ngầm ngay khi quét đơn để hiển thị 2 cột cạnh nhau: **`KHU / VỊ TRÍ`** và **`LỐI`**:
  - **Kho `VNDL`**: khu thực gồm **`A1`, `XS`, `B`, `C`**.
  - **Kho `VNDB`**: khu thực gồm **`A`, `B`, `C`, `D`**.
  - Các khu khác hiển thị **`Đang ở location ảo`**; không có tồn kho hiển thị **`Chưa có vị trí`**.
- Click vào ô `KHU / VỊ TRÍ` hoặc `LỐI` để mở popup xem toàn bộ `Location ID`, `On-hand`, `Available`, `Locked`.
- **Đọc giọng nói tên Khu** ngay khi tra xong vị trí và **xuất Excel QC 2 sheet** (`Bao_Cao_QC` và `Lo_Trinh_Putaway` đã sắp xếp sẵn theo `Khu → Lối` tăng dần).
- Đơn quét đủ (`Đủ ✓`) / đã đẩy WMS tự động bỏ chọn và tô nền **xanh lá nhạt (`#dcfce7`)** để phân biệt tức thì với đơn chưa quét xong.

### 4. Chống hết phiên, Bảo vệ dữ liệu & Tối ưu hiệu năng
- **Session Keep-Alive + Silent Auto-Refresh**: Tự ping giữ phiên mỗi 5 phút và tự làm mới cookie ngầm qua Chrome profile khi gặp `401`.
- **Lưu tức thì nguyên tử (Atomic Instant Save)**:
  - Khi quét đơn/SKU/tra On-Hand: lưu bất đồng bộ (`_schedule_auto_save`) không gây khựng giao diện.
  - Khi **Xóa danh sách / Xóa & Đóng Lô / Đóng app**: ghi đồng bộ tức thì qua file tạm `.tmp` (`atomic_write_text`), đảm bảo tắt nóng không mất đơn còn đang làm và bấm Xóa xong mở lại sạch hoàn toàn.
- **Chống giật lag & văng app**:
  - `SoundService` dùng **1 tiến trình TTS nền duy nhất** thay vì mở mới PowerShell mỗi lần quét.
  - Tải ảnh sản phẩm ở luồng nền, tạo `CTkImage` an toàn trên luồng UI chính và giới hạn cache tối đa 40 ảnh.
  - Tự giữ đúng chế độ `Good`/`Damage` khi bấm `Xóa & Đóng Lô` trên lô cuối cùng của chế độ đang mở.

---

## 📁 Cấu trúc thư mục

```text
auto-fail-delivery/
├── autofd.py                         # Entrypoint Web Server FastAPI (uvicorn autofd:app)
├── FDauto_v4.py                      # Entrypoint Desktop App chính (CustomTkinter)
├── FDauto_v4_pyside.py               # Entrypoint Desktop App (PySide6 Edition)
├── requirements.txt                  # Thư viện Python cần thiết
├── .env.example                      # Mẫu biến môi trường (AFD_HOST, AFD_PORT, Turbo workers...)
│
├── config/
│   ├── settings.py                   # Đường dẫn chuẩn (hỗ trợ PyInstaller --onefile), hằng số WMS & Damage/Box
│   ├── config.example.json
│   ├── api_patterns.example.json
│   └── sku_block.example.json
│
├── core/
│   ├── wms_api_client.py             # Client Shopee WMS (Arriving, QC, Judge, Receive, On-Hand Map, Keep-Alive)
│   ├── wave_pipeline.py              # Engine chạy cuốn chiếu 3-Wave đa luồng + Auto-Retry
│   ├── error_classifier.py           # Phân loại lỗi 4 tầng (AUTH_EXPIRED, TIER1, TIER2, TIER3)
│   ├── api_learner.py                # Chrome Playwright bắt session/cookie/CSRF & Silent Refresh
│   ├── session_state_manager.py      # Lưu & khôi phục cache phiên làm việc (Atomic JSON)
│   ├── scanned_history_manager.py    # Lưu lịch sử đơn đã quét & trạng thái Box
│   ├── warehouse_coordinator.py      # Điều phối chạy song song đa Lô / đa Box theo kho
│   └── sound_service.py              # TTS nền bền vững & âm báo Beep
│
├── desktop/
│   ├── ctk_app.py                    # Khung ứng dụng chính CustomTkinter & Topbar
│   ├── tab_arriving.py               # Tab Arriving (Scan, Import List, Upload File, Xuất Excel tách VNDL/VNDB)
│   ├── tab_qc.py                     # Tab QC Good/Damage, Multi-batch, On-Hand + Lối, Putaway Excel
│   ├── scanned_history_dialog.py     # Hộp thoại tra cứu & khôi phục đơn đã quét
│   └── pyside_app.py                 # Giao diện PySide6
│
├── web/ & static/                    # FastAPI server & Bookmarklet JS (01..07 modules)
├── scripts/
│   └── build_exe.py                  # Đóng gói PyInstaller -> dist/Shopee_WMS_Smart_RPA_v5.1.exe
├── tests/
│   ├── test_wave_pipeline.py         # Unit test ErrorClassifier, Coordinator, 3-Wave, On-Hand Map
│   └── test_v5_desktop_and_js.py     # E2E test CustomTkinter, PySide6 & Bookmarklet JS
└── data/                             # Dữ liệu runtime (cache, history, chrome profile, logs)
```

---

## 🛠️ Hướng dẫn sử dụng & Cài đặt

### Cách 1: Chạy trực tiếp bản đóng gói Windows (`.exe` / `.zip`)
1. Giải nén `Shopee_WMS_Smart_RPA_v5.1_Windows_Setup.zip` vào một thư mục riêng (ví dụ `C:\Shopee_WMS_RPA\`).
2. Đảm bảo máy Windows 10/11 (64-bit) đã cài sẵn **Google Chrome** hoặc **Microsoft Edge** (không cần cài Python).
3. Chạy **`Shopee_WMS_Smart_RPA_v5.1.exe`**. Lần đầu mở, phần mềm sẽ tự tạo `config\` và `data\` ngay cạnh file `.exe`.
4. Bấm **`Kết nối và học API`** → đăng nhập Shopee WMS trên trình duyệt vừa mở → bấm **`Xong`**.
5. Chọn đúng **`Kho` (`VNDL` hoặc `VNDB`)**, chọn chế độ **`Arriving`**, **`QC Good (Rổ Lẻ)`**, hoặc **`QC Damage (Rổ Chẵn)`** và bắt đầu quét.

### Cách 2: Chạy từ mã nguồn Python
```powershell
# Chạy Desktop App (từ thư mục gốc chứa python-portable)
.\python-portable\python.exe auto-fail-delivery\FDauto_v4.py

# Hoặc chạy qua batch launcher
.\CHAY_APP_v5.bat
```

### Đóng gói lại file `.exe`
*(Đóng hết cửa sổ `Shopee_WMS_Smart_RPA_v5.1.exe` đang chạy trước khi build)*
```powershell
.\python-portable\python.exe auto-fail-delivery\scripts\build_exe.py
```
File xuất ra nằm tại `auto-fail-delivery\dist\Shopee_WMS_Smart_RPA_v5.1.exe`.

### Chạy kiểm tra (Unit & E2E Tests)
```powershell
.\python-portable\python.exe -m compileall -q auto-fail-delivery
.\python-portable\python.exe -m unittest auto-fail-delivery/tests/test_wave_pipeline.py auto-fail-delivery/tests/test_v5_desktop_and_js.py -v
```
