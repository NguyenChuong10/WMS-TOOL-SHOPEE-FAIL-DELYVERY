"""
upload_data_suite.py
====================
Tự động trích xuất các cột được chỉ định từ file Excel và ghi đè (overwrite)
lên Google Sheet "Data Suite" trên Spreadsheet:
https://docs.google.com/spreadsheets/d/11XbyfOFCk_8K6B6YlY5MnQY9Fy5fyIoiXJYrI2Xm0Is/edit?gid=626219491#gid=626219491

Các cột trích xuất (21 cột):
- A  : whs_id
- B  : sku_id
- D  : sku_name
- E  : purchase_type
- I  : location_id
- J  : dem_transaction_date
- L  : quantity
- M  : dem_stage
- N  : dem_location_type
- P  : dem_status_detail
- Q  : dem_break_down (hoặc dem_breakdown)
- AA : aging_dam
- AB : is_confirmed_dem
- AH : loc_id_list
- AI : global_category_name_l1
- AJ : global_category_name_l2
- AK : global_category_name_l3
- AL : value_usd
- BF : ob_whs_id
- BP : aging_range
- BR : update_date
"""

import os
import sys
import argparse
import glob
import time
from datetime import datetime, date
import pandas as pd
import db_manager

# Cấu hình encoding UTF-8 cho Windows console
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

DEFAULT_SPREADSHEET_URL = (
    "https://docs.google.com/spreadsheets/d/"
    "11XbyfOFCk_8K6B6YlY5MnQY9Fy5fyIoiXJYrI2Xm0Is"
    "/edit#gid=626219491"
)
DEFAULT_SHEET_NAME = "Data Suite"

TARGET_COLUMNS = [
    {"letter": "A", "index": 0, "name": "whs_id", "aliases": ["whs_id"]},
    {"letter": "B", "index": 1, "name": "sku_id", "aliases": ["sku_id"]},
    {"letter": "D", "index": 3, "name": "sku_name", "aliases": ["sku_name"]},
    {"letter": "E", "index": 4, "name": "purchase_type", "aliases": ["purchase_type"]},
    {"letter": "I", "index": 8, "name": "location_id", "aliases": ["location_id"]},
    {"letter": "J", "index": 9, "name": "dem_transaction_date", "aliases": ["dem_transaction_date"]},
    {"letter": "L", "index": 11, "name": "quantity", "aliases": ["quantity"]},
    {"letter": "M", "index": 12, "name": "dem_stage", "aliases": ["dem_stage"]},
    {"letter": "N", "index": 13, "name": "dem_location_type", "aliases": ["dem_location_type"]},
    {"letter": "P", "index": 15, "name": "dem_status_detail", "aliases": ["dem_status_detail"]},
    {"letter": "Q", "index": 16, "name": "dem_break_down", "aliases": ["dem_break_down", "dem_breakdown"]},
    {"letter": "AA", "index": 26, "name": "aging_dam", "aliases": ["aging_dam"]},
    {"letter": "AB", "index": 27, "name": "is_confirmed_dem", "aliases": ["is_confirmed_dem"]},
    {"letter": "AH", "index": 33, "name": "loc_id_list", "aliases": ["loc_id_list"]},
    {"letter": "AI", "index": 34, "name": "global_category_name_l1", "aliases": ["global_category_name_l1"]},
    {"letter": "AJ", "index": 35, "name": "global_category_name_l2", "aliases": ["global_category_name_l2"]},
    {"letter": "AK", "index": 36, "name": "global_category_name_l3", "aliases": ["global_category_name_l3"]},
    {"letter": "AL", "index": 37, "name": "value_usd", "aliases": ["value_usd"]},
    {"letter": "BF", "index": 57, "name": "ob_whs_id", "aliases": ["ob_whs_id"]},
    {"letter": "BP", "index": 67, "name": "aging_range", "aliases": ["aging_range"]},
    {"letter": "BR", "index": 69, "name": "update_date", "aliases": ["update_date", "updated_date", "update date"]},
]

SCOPES = [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive",
]


def find_credentials_file() -> str | None:
    """Tìm file JSON service account."""
    script_dir = os.path.dirname(os.path.abspath(__file__))
    candidates = [
        os.path.join(script_dir, "service_account.json"),
        "service_account.json",
    ]
    for c in candidates:
        if os.path.isfile(c):
            return c

    json_files = glob.glob(os.path.join(script_dir, "*.json")) + glob.glob("*.json")
    for f in json_files:
        if "service_account" in f or "vnd-dem" in f:
            return f
    if json_files:
        return json_files[0]
    return None


def find_latest_excel_file() -> str:
    """Tự động tìm file Excel gần nhất trong thư mục Downloads hoặc hiện tại."""
    candidates = []
    # Thư mục Downloads
    downloads = os.path.join(os.path.expanduser("~"), "Downloads")
    if os.path.exists(downloads):
        candidates.extend(glob.glob(os.path.join(downloads, "RawWHDEM*.xlsx")))
        candidates.extend(glob.glob(os.path.join(downloads, "*.xlsx")))
    # Thư mục hiện tại và temp_uploads
    candidates.extend(glob.glob("*.xlsx"))
    candidates.extend(glob.glob("temp_uploads/*.xlsx"))

    valid_files = [f for f in candidates if os.path.isfile(f) and not os.path.basename(f).startswith("~$")]
    if not valid_files:
        return ""
    # Sắp xếp theo thời gian sửa đổi gần nhất
    valid_files.sort(key=lambda x: os.path.getmtime(x), reverse=True)
    return valid_files[0]


def read_excel_fast(excel_path: str) -> pd.DataFrame:
    """Đọc file Excel siêu tốc bằng calamine (Rust) nếu có, hoặc pandas openpyxl."""
    try:
        return pd.read_excel(excel_path, engine="calamine")
    except Exception:
        return pd.read_excel(excel_path)


def extract_columns(excel_path: str) -> pd.DataFrame:
    """Đọc file Excel và trích xuất đúng 21 cột yêu cầu."""
    print(f"📖 Đang đọc file Excel: {excel_path} ...")
    start_t = time.time()
    df = read_excel_fast(excel_path)
    print(f"   Đã nạp file: {len(df):,} dòng, {len(df.columns)} cột (mất {time.time()-start_t:.1f}s)")

    selected_data = {}
    col_names_lower = {str(c).strip().lower(): c for c in df.columns}

    for col_info in TARGET_COLUMNS:
        target_name = col_info["name"]
        found_col = None

        # 1. Tìm theo tên cột và aliases
        for alias in col_info["aliases"]:
            if alias.lower() in col_names_lower:
                found_col = col_names_lower[alias.lower()]
                break

        # 2. Nếu không thấy theo tên, lấy theo chỉ số cột (index/letter)
        if found_col is None and col_info["index"] < len(df.columns):
            found_col = df.columns[col_info["index"]]

        if found_col is not None:
            selected_data[target_name] = df[found_col]
        else:
            print(f"⚠️ Cảnh báo: Không tìm thấy cột {target_name} ({col_info['letter']}), để trống.")
            selected_data[target_name] = [""] * len(df)

    res_df = pd.DataFrame(selected_data)
    res_df = res_df.fillna("")

    # Format ngày nếu có cho dem_transaction_date và update_date
    def format_date_value(x):
        if pd.isna(x) or x is None or str(x).strip() == "":
            return ""
        if isinstance(x, (datetime, pd.Timestamp, date)):
            return x.strftime("%Y-%m-%d")
        s = str(x).strip()
        try:
            parsed = pd.to_datetime(s)
            return parsed.strftime("%Y-%m-%d")
        except Exception:
            return s

    for date_col in ["dem_transaction_date", "update_date"]:
        if date_col in res_df.columns:
            res_df[date_col] = res_df[date_col].apply(format_date_value)

    return res_df


def detect_file_month(df: pd.DataFrame) -> str:
    """Phát hiện tháng chiếm đa số trong cột dem_transaction_date hoặc update_date."""
    if df is None or len(df) == 0:
        return None
    for col in ["dem_transaction_date", "update_date"]:
        if col in df.columns:
            sample_dates = df[col].dropna().head(100).tolist()
            detected = db_manager.detect_month_from_date_values(sample_dates)
            if detected:
                return detected
    return None


def process_data_suite(
    file_path: str,
    overwrite: bool = True,
    db_path: str = None,
) -> dict:
    """Hàm xử lý trích xuất 21 cột và lưu vào database SQLite bảng 'data_suite'."""
    print("🚀 Bắt đầu tiến trình nạp Data Suite vào SQLite...")
    start_time = time.time()
    
    df_selected = extract_columns(file_path)
    print(f"📊 Trích xuất hoàn tất: {len(df_selected):,} dòng dữ liệu x 21 cột.")

    if db_path is None:
        detected_m = detect_file_month(df_selected)
        db_path = db_manager.get_db_path(detected_m)
    
    res = db_manager.insert_data_suite(df_selected, overwrite=overwrite, db_path=db_path)
    elapsed = time.time() - start_time
    
    mode_text = "GHI ĐÈ (LÀM MỚI BẢNG)" if overwrite else "GHI TIẾP NỐI (CHỐNG TRÙNG LẶP)"
    print("\n" + "=" * 55)
    print(f"✅ HOÀN TẤT NẠP DATA SUITE VÀO SQLITE!")
    print(f"   📁 Bảng đích: data_suite ({os.path.basename(db_path)})")
    print(f"   ⚙️ Chế độ: {mode_text}")
    print(f"   📥 Tổng số dòng đầu vào: {res['total_input']:,}")
    print(f"   💾 Đã ghi vào database: {res['inserted']:,} dòng")
    if res['duplicates'] > 0:
        print(f"   🛡️ Bỏ qua bản ghi trùng: {res['duplicates']:,} dòng")
    print(f"   ⏱️ Thời gian thực thi: {elapsed:.2f} giây")
    print("=" * 55)
    return res


def main():
    parser = argparse.ArgumentParser(description="Trích xuất 21 cột Excel và nạp vào database SQLite bảng 'data_suite'")
    parser.add_argument("--excel", "-e", type=str, default="", help="Đường dẫn file Excel (.xlsx)")
    parser.add_argument("--overwrite", action="store_true", default=True, help="Ghi đè làm mới bảng (mặc định)")
    parser.add_argument("--append", action="store_true", help="Ghi tiếp nối và bỏ qua dòng trùng")
    args = parser.parse_args()

    overwrite = not args.append

    excel_path = args.excel
    if not excel_path:
        print("🔍 Không có tham số --excel, đang tự động quét file gần nhất...")
        excel_path = find_latest_excel_file()
        if not excel_path:
            print("❌ Lỗi: Không tìm thấy file Excel nào. Vui lòng truyền đường dẫn file qua --excel.")
            sys.exit(1)
        print(f"👉 Đã tự động chọn file: {excel_path}")

    if not os.path.exists(excel_path):
        print(f"❌ File không tồn tại: {excel_path}")
        sys.exit(1)

    process_data_suite(file_path=excel_path, overwrite=overwrite)


if __name__ == "__main__":
    main()
