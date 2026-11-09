"""
vndb_dem.py
===========
Công cụ tự động hóa dữ liệu kho VNDB trên Google Sheets:
1. Đọc và lọc trực tiếp từ file Excel (.xlsx):
   - KHÔNG cần import dữ liệu thô vào sheet 'Import Data'.
   - Lọc và tính toán ngay trong bộ nhớ, gán thẳng kết quả vào các sheet đích.
2. Tự động phân loại và ghi tiếp nối (Append):
   - Sheet "VNDB Damage After": Hàng hư hỏng (Damage), không mất xác, Location không chứa IMBC.
     • Cột 'date' (và 'Date') lấy từ 'Judged Time'/'Judge Time' và ĐÃ LOẠI BỎ GIỜ PHÚT GIÂY (chỉ giữ YYYY-MM-DD).
     • Tự động sắp xếp ngày tăng dần từ trên xuống.
   - Sheet "VNDB Missing After": Hàng thất thoát ("MẤT XÁC 0%" hoặc "MẤT XÁC" trong QC Remark).
     • Cột 'date' lấy từ 'Done Time' (chỉ giữ YYYY-MM-DD).
3. Đầy đủ cơ chế Autofill chuẩn kho VNDB:
   - Month (T10.2026), Pallet (VNDB-FD-T10.2026), Value left (%) = 1 - Damage Ratio
   - Quarter (Q4.2026), Before/After OB (After Outbound), Reinbound type (Failed Delivery)
   - Investigating/Confirmed DEM (Confirmed DEM), DEM type (Damaged), Thanh lý/ đền bù (Thanh lý)
   - Tự động sinh Location_id: VNDB-DBC / VNDB-DRT / VNDB-IMBC / VNDB-IMAO
4. Cơ chế chống trùng lặp thông minh qua Composite Key: [LM Tracking Number + SKU].

Cách dùng:
    # 1. Đọc file Excel mới và ghi tiếp nối vào cả 2 sheet VNDB Damage After & VNDB Missing After:
    python vndb_dem.py --excel "duong_dan_file.xlsx"

    # 2. Đọc file Excel mới và CHỈ gán vào sheet VNDB Damage After:
    python vndb_dem.py --excel "duong_dan_file.xlsx" --action dem-after

    # 3. Đọc file Excel mới và CHỈ gán vào sheet VNDB Missing After:
    python vndb_dem.py --excel "duong_dan_file.xlsx" --action missing-after

    # 4. Ghi đè / Làm mới toàn bộ sheet đích từ file Excel (Reset từ dòng 2):
    python vndb_dem.py --excel "duong_dan_file.xlsx" --overwrite

Yêu cầu:
    - File service_account.json đặt cùng thư mục
    - pip install gspread google-auth openpyxl pandas
"""

import argparse
import os
import sys
import math
import time
import re
import unicodedata
from datetime import datetime
import pandas as pd
import db_manager
try:
    import gspread
    from google.oauth2.service_account import Credentials
except Exception:
    gspread = None
    Credentials = None

# Đảm bảo in tiếng Việt trên console Windows không bị lỗi encoding cp1252
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

# ─────────────────────────────────────────────
#  CẤU HÌNH HỆ THỐNG KHO VNDB
# ─────────────────────────────────────────────
# True: Năm 4 chữ số (VD: T10.2026, Q4.2026, VNDB-FD-10.2026)
# False: Năm 2 chữ số (VD: T10.26, Q4.26, VNDB-FD-10.26)
USE_4_DIGIT_YEAR = True

DEFAULT_SPREADSHEET_URL = (
    "https://docs.google.com/spreadsheets/d/"
    "11XbyfOFCk_8K6B6YlY5MnQY9Fy5fyIoiXJYrI2Xm0Is"
    "/edit?gid=1337477452#gid=1337477452"
)
SHEET_DEM_AFTER = "VNDB Damage After"
SHEET_MISSING_AFTER = "VNDB Missing After"

SCOPES = [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive",
]

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SERVICE_ACCOUNT_FILE = os.path.join(SCRIPT_DIR, "service_account.json")

BATCH_SIZE = 500


# ─────────────────────────────────────────────
#  XÁC THỰC GOOGLE (Service Account)
# ─────────────────────────────────────────────
def get_google_credentials() -> Credentials:
    """Xác thực bằng Service Account JSON key."""
    if not os.path.exists(SERVICE_ACCOUNT_FILE):
        print(
            f"\n❌ Không tìm thấy file service_account.json tại:\n"
            f"    {SERVICE_ACCOUNT_FILE}\n\n"
            "Vui lòng đảm bảo file service_account.json được đặt cùng thư mục với script."
        )
        sys.exit(1)

    creds = Credentials.from_service_account_file(SERVICE_ACCOUNT_FILE, scopes=SCOPES)
    return creds


def get_spreadsheet(creds: Credentials, url: str) -> gspread.Spreadsheet:
    """Mở Spreadsheet từ URL."""
    gc = gspread.authorize(creds)
    try:
        sh = gc.open_by_url(url)
        print(f"🔗 Đã kết nối Spreadsheet: \"{sh.title}\"")
        return sh
    except Exception as e:
        print(f"❌ Không thể mở Google Spreadsheet qua URL: {url}\nChi tiết lỗi: {e}")
        sys.exit(1)


# ─────────────────────────────────────────────
#  HÀM TIỆN ÍCH CHUẨN HÓA & NGHIỆP VỤ KHO
# ─────────────────────────────────────────────
def clean_key(val: str) -> str:
    """Chuẩn hóa tên cột: Chuyển đ/Đ -> d, bỏ dấu tiếng Việt, bỏ khoảng trắng và ký tự đặc biệt."""
    s = str(val or "").lower()
    s = re.sub(r"[đĐ]", "d", s)
    s = unicodedata.normalize("NFD", s)
    s = re.sub(r"[\u0300-\u036f]", "", s)
    s = re.sub(r"[\s_\-\(\)\%\/\.\,\:\;\?\!]", "", s)
    return s


def is_mat_xac_0_percent(val: str) -> bool:
    """Nhận diện chuỗi 'MẤT XÁC 0%' hoặc 'MẤT XÁC' trong QC Remark."""
    if not val:
        return False
    s = unicodedata.normalize("NFC", str(val).lower())
    return bool(re.search(r"m[ấa]t\s*x[áa]c.*?0\s*%", s, re.IGNORECASE) or re.search(r"m[ấa]t\s*x[áa]c", s, re.IGNORECASE))


def is_damage_value(val: str) -> bool:
    """Kiểm tra giá trị Damage."""
    if not val:
        return False
    return "damage" in str(val).strip().lower()


def is_liquidate_action(val: str) -> bool:
    """Kiểm tra giá trị Follow Up Action có phải Liquidate không."""
    if not val:
        return False
    return "liquidate" in str(val).strip().lower()


def is_vndb_excluded_remark(*vals) -> bool:
    """
    Kiểm tra xem Remark có chứa các nội dung bị loại trừ của kho VNDB hay không:
    - '3PL chốt đền full combo'
    - 'Hư hỏng hàng 3pl chốt đền'
    - 'mất hàng lỗi 3pl đền hàng 0%'
    """
    excluded_keywords = [
        "3pl chốt đền full combo",
        "hư hỏng hàng 3pl chốt đền",
        "mất hàng lỗi 3pl đền hàng 0%",
    ]
    excluded_cleans = [
        "3plchotdenfullcombo",
        "huhonghang3plchotden",
        "mathangloi3pldenhang0",
    ]

    for val in vals:
        if not val:
            continue
        s = str(val).strip().lower()
        if not s:
            continue
        for kw in excluded_keywords:
            if kw in s:
                return True
        c = clean_key(s)
        for ck in excluded_cleans:
            if ck in c:
                return True

    return False


def detect_file_warehouse(src_values: list[list]) -> str | None:
    """
    Xác định kho (VNDL hoặc VNDB) từ file Excel.
    Kiểm tra cột có tên 'WHS', 'WHS ID', 'WH' hoặc cột A (cột đầu tiên).
    Trả về 'VNDB', 'VNDL' hoặc None.
    """
    if not src_values or len(src_values) <= 1:
        return None

    clean_headers = [clean_key(h) for h in src_values[0]]

    # 1. Tìm cột WHS theo tên tiêu đề
    wh_col_idx = -1
    for alias in ["whs", "whsid", "wh", "warehouse", "khonhap"]:
        if alias in clean_headers:
            wh_col_idx = clean_headers.index(alias)
            break

    # 2. Nếu không tìm thấy qua tên cột, mặc định kiểm tra cột A (index 0)
    if wh_col_idx == -1:
        wh_col_idx = 0

    vndb_count = 0
    vndl_count = 0

    # Quét dữ liệu cột đã chọn
    for row in src_values[1:]:
        if wh_col_idx < len(row):
            val = str(row[wh_col_idx] or "").strip().upper()
            if "VNDB" in val:
                vndb_count += 1
            elif "VNDL" in val:
                vndl_count += 1

    # 3. Dự phòng: nếu cột chỉ định không có VNDB/VNDL, quét 5 cột đầu trong 50 dòng
    if vndb_count == 0 and vndl_count == 0:
        for row in src_values[1:50]:
            for cell in row[:5]:
                val = str(cell or "").strip().upper()
                if "VNDB" in val:
                    vndb_count += 1
                elif "VNDL" in val:
                    vndl_count += 1

    if vndb_count > 0 and vndl_count == 0:
        return "VNDB"
    elif vndl_count > 0 and vndb_count == 0:
        return "VNDL"
    elif vndb_count > vndl_count:
        return "VNDB"
    elif vndl_count > vndb_count:
        return "VNDL"
    return None


def parse_date_info(date_val) -> dict:
    """Trích xuất ngày, tháng (X), năm (Y) và quý (Z)."""
    d = None
    if isinstance(date_val, (datetime, pd.Timestamp)):
        if not pd.isna(date_val):
            d = date_val
    elif date_val:
        str_val = str(date_val).strip()
        try:
            parsed = pd.to_datetime(str_val)
            if not pd.isna(parsed):
                d = parsed
        except Exception:
            pass

        if d is None:
            parts = re.match(r"^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})", str_val)
            if parts:
                m = int(parts.group(1))
                day = int(parts.group(2))
                y = int(parts.group(3))
                if y < 100:
                    y += 2000
                if 1 <= m <= 12:
                    try:
                        d = datetime(y, m, min(day, 28))
                    except Exception:
                        d = datetime(y, m, 1)

    now = datetime.now()
    m = d.month if d else now.month
    y = d.year if d else now.year
    q = math.ceil(m / 3)

    return {
        "month": m,
        "monthStr": f"{m:02d}",
        "year": y,
        "yearShort": str(y)[-2:],
        "quarter": q,
    }


def format_percentage(val) -> str:
    """Định dạng Damage Ratio luôn giữ nguyên ký hiệu %."""
    if val is None or val == "" or (isinstance(val, float) and math.isnan(val)):
        return ""
    if isinstance(val, (int, float)):
        if val <= 1:
            return f"{round(val * 100)}%"
        return f"{round(val)}%"
    s = str(val).strip()
    if s.endswith("%"):
        return s
    try:
        num = float(s)
        if 0 < num <= 1:
            return f"{round(num * 100)}%"
        return f"{round(num)}%"
    except ValueError:
        return s


def parse_damage_ratio_percentage(val) -> float:
    """
    Chuyển đổi giá trị Damage Ratio thành số phần trăm (0 đến 100).
    Ví dụ:
      0.7   -> 70.0
      0.75  -> 75.0
      1     -> 100.0
      '70%' -> 70.0
      '100%'-> 100.0
      '0.7' -> 70.0
      '80'  -> 80.0
    """
    if val is None or val == "" or (isinstance(val, float) and math.isnan(val)):
        return 0.0
    if isinstance(val, (int, float)):
        return float(val * 100.0) if val <= 1.0 else float(val)

    raw_str = str(val).strip()
    cleaned = raw_str.replace("%", "").strip()
    try:
        num = float(cleaned)
        if "%" not in raw_str and 0 < num <= 1.0:
            return float(num * 100.0)
        return float(num)
    except ValueError:
        return 0.0


def normalize_qty(val) -> str:
    """Chuẩn hóa số lượng (Received Qty / Actual Qty) thành chuỗi để so sánh chính xác."""
    if val is None or val == "":
        return ""
    s = str(val).strip()
    try:
        f = float(s)
        if f == int(f):
            return str(int(f))
        return str(f)
    except (ValueError, TypeError):
        return s


def calc_value_left(damage_ratio_val) -> str:
    """Tính toán Value left (%) = 1 - Damage Ratio."""
    if damage_ratio_val is None or damage_ratio_val == "" or (isinstance(damage_ratio_val, float) and math.isnan(damage_ratio_val)):
        return ""

    ratio = 0.0
    if isinstance(damage_ratio_val, (int, float)):
        ratio = float(damage_ratio_val) if damage_ratio_val <= 1 else float(damage_ratio_val) / 100.0
    else:
        raw_str = str(damage_ratio_val).strip()
        cleaned = raw_str.replace("%", "").strip()
        try:
            num = float(cleaned)
            ratio = num if (num <= 1 and "%" not in raw_str) else num / 100.0
        except ValueError:
            return ""

    left = max(0.0, min(1.0, 1.0 - ratio))
    return f"{round(left * 100)}%"


def format_date_dmy(val) -> str:
    """
    Chuyển đổi ngày/giờ thành định dạng DD/MM/YYYY (ngày/tháng/năm 4 chữ số).
    Ví dụ: '2026-10-24 14:39:32' -> '24/10/2026'.
    """
    if val is None or val == "":
        return ""
    if isinstance(val, float) and math.isnan(val):
        return ""
    s_val = str(val).strip()
    if s_val in ["-", "--", "nan", "none", "null", "n/a", "nat"]:
        return ""

    dt = None
    if isinstance(val, (datetime, pd.Timestamp)):
        if not pd.isna(val):
            dt = val
    else:
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d", "%d/%m/%Y %H:%M:%S", "%d/%m/%Y", "%d/%m/%y %H:%M:%S", "%d/%m/%y"):
            try:
                parsed = pd.to_datetime(s_val, format=fmt)
                if not pd.isna(parsed):
                    dt = parsed
                    break
            except Exception:
                pass
        if dt is None:
            try:
                parsed = pd.to_datetime(s_val, dayfirst=True)
                if not pd.isna(parsed):
                    dt = parsed
            except Exception:
                pass

    if dt is not None:
        return dt.strftime("%d/%m/%Y")

    return s_val


def parse_sort_date(val) -> datetime:
    """Chuyển giá trị ngày (DD/MM/YYYY, DD/MM/YY hoặc các định dạng khác) thành datetime để sắp xếp tăng dần."""
    if not val:
        return datetime.min
    try:
        if isinstance(val, (datetime, pd.Timestamp)):
            return val.to_pydatetime() if hasattr(val, "to_pydatetime") else val
        s = str(val).strip()
        parsed = pd.to_datetime(s, format="%d/%m/%Y", errors="coerce")
        if not pd.isna(parsed):
            return parsed.to_pydatetime()
        parsed = pd.to_datetime(s, format="%d/%m/%y", errors="coerce")
        if not pd.isna(parsed):
            return parsed.to_pydatetime()
        parsed = pd.to_datetime(s, dayfirst=True, errors="coerce")
        if not pd.isna(parsed):
            return parsed.to_pydatetime()
    except Exception:
        pass
    return datetime.min


def get_effective_date_val(row: list, idx_done_time: int, idx_judged_time: int):
    """
    Lấy giá trị ngày theo thứ tự ưu tiên:
    1. Nếu có Done Time (hợp lệ, không rỗng, không phải '-') -> Lấy Done Time.
    2. Nếu không có Done Time -> Lấy Judged Time (hoặc Judge Time).
    """
    if idx_done_time != -1 and idx_done_time < len(row):
        val = row[idx_done_time]
        val_str = str(val or "").strip()
        if val_str and val_str not in ["-", "--", "nan", "none", "null", "n/a", "nat"]:
            try:
                parsed = pd.to_datetime(val_str)
                if not pd.isna(parsed):
                    return val
            except Exception:
                pass

    if idx_judged_time != -1 and idx_judged_time < len(row):
        val = row[idx_judged_time]
        val_str = str(val or "").strip()
        if val_str and val_str not in ["-", "--", "nan", "none", "null", "n/a", "nat"]:
            return val

    return ""


def get_missing_location(month_str: str, return_3pl_val) -> str:
    """Gợi ý vị trí Location_id cho MISSING AFTER (kho VNDB)."""
    r3pl = str(return_3pl_val or "").strip().lower()
    if "spx" in r3pl:
        return f"VNDB-IMBC-01-02-{month_str}-01"
    return f"VNDB-IMAO-01-02-{month_str}-01"


def get_dem_location(month_str: str, damage_percent_val, return_3pl_val) -> str:
    """
    Gợi ý vị trí Location_id cho DEM AFTER (kho VNDB):
    - Nếu ratio >= 70% thì tầng 1 (level = '01')
    - Còn lại (< 70%) thì tầng 2 (level = '02')
    """
    pct = parse_damage_ratio_percentage(damage_percent_val)
    level = "01" if pct >= 70.0 else "02"

    r3pl = str(return_3pl_val or "").strip().lower()
    is_ghn = ("giao hàng nhanh" in r3pl) or ("ghn" in r3pl)
    is_spx = "spx" in r3pl

    if is_spx:
        return f"VNDB-DBC-{level}-02-{month_str}-01"
    else:
        return f"VNDB-DRT-{level}-02-{month_str}-01"


def col_num_to_letter(n: int) -> str:
    """Chuyển số cột (1-based) thành chữ cái cột (A, B, ..., Z, AA, ...)."""
    result = ""
    while n > 0:
        n, remainder = divmod(n - 1, 26)
        result = chr(65 + remainder) + result
    return result


def find_last_non_empty_row(values: list[list]) -> int:
    """
    Xác định chỉ số hàng thực sự cuối cùng có dữ liệu (1-based).
    Bỏ qua các hàng hoàn toàn trống hoặc chỉ chứa khoảng trắng.
    """
    if not values:
        return 0
    for idx in range(len(values) - 1, -1, -1):
        row = values[idx]
        if any(str(cell).strip() != "" for cell in row):
            return idx + 1
    return 0


def ensure_sheet_dimensions(worksheet: gspread.Worksheet, needed_rows: int, needed_cols: int) -> None:
    """
    Tự động kiểm tra và mở rộng kích thước sheet (hàng, cột) nếu vượt quá grid limits của Google Sheets.
    Tránh lỗi: 400 Range exceeds grid limits.
    """
    current_rows = worksheet.row_count
    current_cols = worksheet.col_count

    target_rows = current_rows
    target_cols = current_cols
    need_resize = False

    if needed_rows > current_rows:
        target_rows = max(needed_rows, current_rows + 500)
        need_resize = True

    if needed_cols > current_cols:
        target_cols = max(needed_cols, current_cols + 10)
        need_resize = True

    if need_resize:
        print(f"\n📐 Đang tự động mở rộng sheet '{worksheet.title}': {current_rows}x{current_cols} -> {target_rows}x{target_cols}...", end=" ", flush=True)
        worksheet.resize(rows=target_rows, cols=target_cols)
        print("✅")


def append_rows_in_batches(worksheet: gspread.Worksheet, rows: list[list], start_row: int) -> None:
    """Ghi dữ liệu theo từng batch vào Google Sheets."""
    if not rows:
        return

    total_rows = len(rows)
    num_cols = len(rows[0])
    end_col_letter = col_num_to_letter(num_cols)
    end_row = start_row + total_rows - 1

    # TỰ ĐỘNG ĐẢM BẢO GRID SIZE ĐỦ CHỨA TOÀN BỘ DỮ LIỆU TRƯỚC KHI BẮT ĐẦU GHI
    ensure_sheet_dimensions(worksheet, needed_rows=end_row, needed_cols=num_cols)

    total_batches = math.ceil(total_rows / BATCH_SIZE)

    print(f"📤 Đang ghi {total_rows} dòng (từ dòng {start_row}, chia làm {total_batches} batch)...")

    for i in range(0, total_rows, BATCH_SIZE):
        batch_num = i // BATCH_SIZE + 1
        batch = rows[i: i + BATCH_SIZE]
        curr_start = start_row + i
        curr_end = curr_start + len(batch) - 1
        range_str = f"A{curr_start}:{end_col_letter}{curr_end}"

        print(f"    Batch {batch_num}/{total_batches}: ghi {len(batch)} dòng vào {range_str}...", end=" ", flush=True)

        try:
            worksheet.update(values=batch, range_name=range_str)
            print("✅")
        except gspread.exceptions.APIError as e:
            if "exceeds grid limits" in str(e).lower():
                print(f"\n⚠️ Phát hiện lỗi vượt giới hạn grid: {e}. Đang tự động mở rộng sheet...")
                ensure_sheet_dimensions(worksheet, needed_rows=curr_end + 500, needed_cols=num_cols + 5)
                time.sleep(1)
                worksheet.update(values=batch, range_name=range_str)
                print("✅ Retry thành công sau khi mở rộng sheet.")
            else:
                print(f"\n⚠️ Lỗi API tại batch {batch_num}: {e}. Đang thử lại sau 10 giây...")
                time.sleep(10)
                worksheet.update(values=batch, range_name=range_str)
                print("✅ Retry thành công.")

        if batch_num < total_batches:
            time.sleep(1)


# ─────────────────────────────────────────────
#  ĐỌC FILE EXCEL TRỰC TIẾP
# ─────────────────────────────────────────────
def read_excel_data(file_path: str, sheet_name: str | None = None) -> list[list]:
    """Đọc file Excel và chuyển thành list of lists (header + rows) trực tiếp trong bộ nhớ."""
    if not os.path.exists(file_path):
        print(f"❌ Không tìm thấy file Excel: {file_path}")
        raise FileNotFoundError(f"Không tìm thấy file Excel: {file_path}")

    print(f"📂 Đang đọc trực tiếp file Excel: {os.path.basename(file_path)}")
    try:
        xl = pd.ExcelFile(file_path, engine="openpyxl")
        available_sheets = xl.sheet_names

        target = sheet_name or available_sheets[0]
        if target not in available_sheets:
            print(f"❌ Sheet '{target}' không tồn tại. Các sheet có sẵn: {available_sheets}")
            raise ValueError(f"Sheet '{target}' không tồn tại.")

        df = pd.read_excel(file_path, sheet_name=target, engine="openpyxl")
        print(f"✅ Đọc thành công: {len(df)} hàng × {len(df.columns)} cột từ file Excel.")

        df = df.fillna("")
        headers = list(df.columns.astype(str))

        rows = []
        for _, row in df.iterrows():
            cells = []
            for val in row:
                if val is None or val == "":
                    cells.append("")
                elif isinstance(val, float) and math.isnan(val):
                    cells.append("")
                elif isinstance(val, float) and val == int(val):
                    cells.append(str(int(val)))
                else:
                    cells.append(str(val))
            rows.append(cells)

        return [headers] + rows
    except Exception as e:
        print(f"❌ Lỗi khi đọc file Excel: {e}")
        raise RuntimeError(f"Lỗi khi đọc file Excel: {e}")


def detect_file_month(src_values):
    """Phát hiện tháng chiếm đa số trong dữ liệu nguồn Excel."""
    if not src_values or len(src_values) < 2:
        return None
    src_headers = src_values[0]
    clean_src_headers = [clean_key(h) for h in src_headers]
    date_aliases = ["judgedtime", "judgetime", "date", "ngay", "month", "thang"]
    target_idx = -1
    for alias in date_aliases:
        if alias in clean_src_headers:
            target_idx = clean_src_headers.index(alias)
            break
    if target_idx == -1:
        return None
    sample_dates = [row[target_idx] for row in src_values[1:100] if len(row) > target_idx]
    return db_manager.detect_month_from_date_values(sample_dates)


# ─────────────────────────────────────────────
#  XỬ LÝ DỮ LIỆU DEM AFTER (NẠP VÀO SQLITE)
# ─────────────────────────────────────────────
def process_dem_after(
    sh=None,
    src_values: list[list] = None,
    use_4_digit_year: bool = USE_4_DIGIT_YEAR,
    overwrite: bool = False,
    table_name: str = "vndb_dem_after",
    db_path: str = None,
) -> dict:
    """Lọc dữ liệu từ file Excel và nạp tiếp nối hoặc ghi đè vào SQLite bảng 'vndb_dem_after'."""
    if db_path is None:
        detected_m = detect_file_month(src_values)
        db_path = db_manager.get_db_path(detected_m)
    print("\n" + "=" * 60)
    print("  🚀 ĐANG XỬ LÝ: [VNDB DAMAGE AFTER -> SQLITE]")
    print(f"  📁 Database: {os.path.basename(db_path)}")
    if overwrite:
        print("  🔄 CHẾ ĐỘ: GHI ĐÈ / LÀM MỚI TOÀN BỘ (OVERWRITE)")
    else:
        print("  ➕ CHẾ ĐỘ: GHI TIẾP NỐI & CHỐNG TRÙNG LẶP (APPEND)")
    print("=" * 60)

    if not src_values or len(src_values) <= 1:
        print("⚠️ File Excel không có dữ liệu để xử lý.")
        return {"table": table_name, "inserted": 0, "duplicates": 0}

    # Kiểm tra bảo vệ dữ liệu theo cột WHS
    detected_wh = detect_file_warehouse(src_values)
    if detected_wh == "VNDL":
        err_msg = (
            "❌ LỖI BẢO VỆ DỮ LIỆU: Cột 'WHS' trong file Excel này là kho VNDL!\n"
            "   👉 File này chỉ được phép upload lên các bảng của kho VNDL ('vndl_dem_after', 'vndl_missing_after').\n"
            "   👉 Không thể upload lên kho VNDB! Thao tác ghi dữ liệu đã bị hủy để tránh làm sai lệch dữ liệu."
        )
        print(err_msg)
        raise ValueError("File Excel thuộc kho VNDL, không thể upload lên kho VNDB.")

    db_manager.init_db(db_path)
    dest_headers = db_manager.STANDARD_45_COLUMNS

    src_headers = src_values[0]
    clean_src_headers = [clean_key(h) for h in src_headers]

    def get_src_col_idx(aliases):
        for name in aliases:
            cleaned = clean_key(name)
            if cleaned in clean_src_headers:
                return clean_src_headers.index(cleaned)
        return -1

    field_mapping = {
        "date": ["Judged Time", "Judge Time"],
        "sop": ["Follow Up Remark"],
        "lmtrackingnumber": ["LM Tracking Number"],
        "wh": ["WHS ID"],
        "retailmodel": ["Purchase Type"],
        "sku": ["SKU"],
        "name": ["SKU Name"],
        "wmsqty": ["Return Qty"],
        "actualqty": ["Received Qty"],
        "rank": ["Damage Degree"],
        "damageratio": ["Damage Percentage", "Damage Ratio"],
        "snorder": ["Original Order SN"],
        "detailreasons": ["Damage Type"],
        "issue": ["QC Remark", "Issue"],
        "supplierid": ["Supplier ID"],
        "suppliername": ["Supplier Name"],
        "shopid": ["Shop ID"],
        "remark": ["QC Remark", "Remark"],
    }

    date_col_index = -1
    date_col_indices = set()
    dest_lm_idx = -1
    dest_sku_idx = -1
    dest_qty_idx = -1
    dest_col_src_indices = []

    for index, header_name in enumerate(dest_headers):
        k = clean_key(header_name)
        if k == "date":
            date_col_indices.add(index)
            if date_col_index == -1:
                date_col_index = index
            dest_col_src_indices.append("SPECIAL_DATE")
            continue
        if k == "lmtrackingnumber":
            dest_lm_idx = index
        if k == "sku":
            dest_sku_idx = index
        if k in ["actualqty", "receivedqty"] or "actualqty" in k or "receivedqty" in k:
            dest_qty_idx = index

        if k == "locationid":
            dest_col_src_indices.append("SPECIAL_LOCATION_ID")
            continue
        if k in ["damageratio", "damagepercentage"] or "damageratio" in k or "tylehuhong" in k:
            dest_col_src_indices.append("SPECIAL_DAMAGE_RATIO")
            continue

        if k in ["month", "thang"]:
            dest_col_src_indices.append("AUTO_MONTH")
            continue
        if k in ["pallet", "mapallet"]:
            dest_col_src_indices.append("AUTO_PALLET")
            continue
        if k in ["valueleft"] or "valueleft" in k or "giatriconlai" in k:
            dest_col_src_indices.append("AUTO_VALUE_LEFT")
            continue
        if k in ["quarter", "quy"]:
            dest_col_src_indices.append("AUTO_QUARTER")
            continue
        if k in ["beforeafterob"] or "beforeafter" in k:
            dest_col_src_indices.append("AUTO_BEFORE_AFTER_OB")
            continue
        if k == "reinboundtype":
            dest_col_src_indices.append("AUTO_REINBOUND_TYPE")
            continue
        if k in ["investigatingconfirmeddem"] or "confirmeddem" in k:
            dest_col_src_indices.append("AUTO_CONFIRMED_DEM")
            continue
        if k == "demtype":
            dest_col_src_indices.append("AUTO_DEM_TYPE")
            continue
        if k in ["thanhlydenbu"] or "thanhly" in k or "denbu" in k:
            dest_col_src_indices.append("AUTO_THANH_LY_DEN_BU")
            continue
        if k == "type":
            dest_col_src_indices.append("AUTO_TYPE")
            continue

        target_names = field_mapping.get(k)
        dest_col_src_indices.append(get_src_col_idx(target_names) if target_names else -1)

    gsheet_keys = set()
    if not overwrite:
        conn = db_manager.get_connection(db_path)
        try:
            cur = conn.cursor()
            cur.execute(f'SELECT "LM Tracking Number", "Sku", "Actual Qty" FROM "{table_name}";')
            for r in cur.fetchall():
                ex_lm = str(r[0] or "").strip().lower()
                ex_sku = str(r[1] or "").strip().lower()
                ex_qty = normalize_qty(r[2] or "")
                if ex_lm and ex_sku:
                    gsheet_keys.add(f"{ex_lm}__{ex_sku}__{ex_qty}")
        finally:
            conn.close()

    print(f"📌 Đã tải {len(gsheet_keys)} mã đơn đã có sẵn trong bảng SQLite '{table_name}'.")

    idx_sku_quality = get_src_col_idx(["Sku Quality", "Sku Quanlity", "Quality"])
    idx_damage_type = get_src_col_idx(["Damage Type"])
    idx_sku = get_src_col_idx(["SKU"])
    idx_location = get_src_col_idx(["Location"])
    idx_qc_remark = get_src_col_idx(["QC Remark", "Issue"])
    idx_general_remark = get_src_col_idx(["Remark"])
    idx_follow_up_remark = get_src_col_idx(["Follow Up Remark"])
    if idx_qc_remark == -1:
        idx_qc_remark = idx_general_remark
    idx_lm_tracking = get_src_col_idx(["LM Tracking Number"])
    idx_done_time = get_src_col_idx(["Done Time"])
    idx_judged_time = get_src_col_idx(["Judged Time", "Judge Time"])
    idx_received_qty = get_src_col_idx(["Received Qty", "Actual Qty", "Return Qty"])
    idx_damage_percentage = get_src_col_idx(["Damage Percentage", "Damage Ratio", "Damage %"])
    idx_return_3pl = get_src_col_idx(["Return 3PL"])
    idx_follow_up_action = get_src_col_idx(["Follow Up Action", "Followup Action", "Follow-up Action"])

    new_rows = []
    duplicate_count = 0
    excluded_remark_count = 0
    liquidate_count = 0

    for row in src_values[1:]:
        # Điều kiện 0: Bỏ qua nếu Follow Up Action là Liquidate
        action_val = row[idx_follow_up_action] if idx_follow_up_action != -1 and idx_follow_up_action < len(row) else ""
        if is_liquidate_action(action_val):
            liquidate_count += 1
            continue

        # Điều kiện 1: Sku Quality / SKU / Damage Type là Damage
        is_row_damage = (
            (idx_sku_quality != -1 and is_damage_value(row[idx_sku_quality]))
            or (idx_damage_type != -1 and is_damage_value(row[idx_damage_type]))
            or (idx_sku != -1 and is_damage_value(row[idx_sku]))
        )
        if not is_row_damage:
            continue

        qc_val = row[idx_qc_remark] if idx_qc_remark != -1 and idx_qc_remark < len(row) else ""
        general_remark_val = row[idx_general_remark] if idx_general_remark != -1 and idx_general_remark < len(row) else ""
        follow_up_val = row[idx_follow_up_remark] if idx_follow_up_remark != -1 and idx_follow_up_remark < len(row) else ""

        # Điều kiện loại trừ kho VNDB: bỏ qua nếu Remark chứa các từ khóa đền bù 3PL
        if is_vndb_excluded_remark(qc_val, general_remark_val, follow_up_val):
            excluded_remark_count += 1
            continue

        # Điều kiện 2: KHÔNG PHẢI MẤT XÁC 0%
        if is_mat_xac_0_percent(qc_val):
            continue

        # Điều kiện 3: Location gốc KHÔNG chứa IMBC
        loc_val = str(row[idx_location] if idx_location != -1 and idx_location < len(row) else "").upper()
        if "IMBC" in loc_val:
            continue

        # Chống trùng lặp: chỉ bỏ qua khi đơn đã tồn tại trong Google Sheet (trùng LM + SKU + Received Qty)
        lm = str(row[idx_lm_tracking] if idx_lm_tracking != -1 and idx_lm_tracking < len(row) else "").strip().lower()
        sku = str(row[idx_sku] if idx_sku != -1 and idx_sku < len(row) else "").strip().lower()
        qty = normalize_qty(row[idx_received_qty] if (idx_received_qty != -1 and idx_received_qty < len(row)) else "")

        if lm and sku:
            comp_key = f"{lm}__{sku}__{qty}"
            if comp_key in gsheet_keys:
                duplicate_count += 1
                continue

        effective_date_raw = get_effective_date_val(row, idx_done_time, idx_judged_time)
        formatted_date = format_date_dmy(effective_date_raw)
        date_info = parse_date_info(effective_date_raw)
        year_val = date_info["year"] if use_4_digit_year else date_info["yearShort"]

        raw_dmg_val = row[idx_damage_percentage] if idx_damage_percentage != -1 and idx_damage_percentage < len(row) else ""
        formatted_dmg_ratio = format_percentage(raw_dmg_val)

        loc_id = get_dem_location(
            date_info["monthStr"],
            raw_dmg_val,
            row[idx_return_3pl] if idx_return_3pl != -1 and idx_return_3pl < len(row) else "",
        )

        auto_values = {
            "AUTO_MONTH": f"T{date_info['month']}.{year_val}",
            "AUTO_PALLET": f"VNDB-FD-T{date_info['month']}.{date_info['yearShort']}",
            "AUTO_VALUE_LEFT": calc_value_left(raw_dmg_val),
            "AUTO_QUARTER": f"Q{date_info['quarter']}.{year_val}",
            "AUTO_BEFORE_AFTER_OB": "After Outbound",
            "AUTO_REINBOUND_TYPE": "Failed Delivery",
            "AUTO_CONFIRMED_DEM": "Confirmed DEM",
            "AUTO_DEM_TYPE": "Damaged",
            "AUTO_THANH_LY_DEN_BU": "Thanh lý",
            "AUTO_TYPE": db_manager.extract_type_from_issue(row[idx_qc_remark] if idx_qc_remark != -1 and idx_qc_remark < len(row) else ""),
        }

        mapped_row = []
        for col_i, src_idx in enumerate(dest_col_src_indices):
            if src_idx == "SPECIAL_DATE":
                mapped_row.append(formatted_date)
            elif src_idx == "SPECIAL_LOCATION_ID":
                mapped_row.append(loc_id)
            elif src_idx == "SPECIAL_DAMAGE_RATIO":
                mapped_row.append(formatted_dmg_ratio)
            elif isinstance(src_idx, str) and src_idx in auto_values:
                mapped_row.append(auto_values[src_idx])
            elif src_idx != -1 and src_idx < len(row):
                mapped_row.append(row[src_idx])
            else:
                mapped_row.append("")

        new_rows.append(mapped_row)

    if not new_rows:
        print(f"ℹ️ [Dem After] Không tìm thấy dữ liệu mới nào thỏa mãn.")
        if liquidate_count > 0:
            print(f"   (Bỏ qua do Follow Up Action là Liquidate: {liquidate_count} dòng)")
        if excluded_remark_count > 0:
            print(f"   (Bỏ qua do Remark đền bù 3PL: {excluded_remark_count} dòng)")
        print(f"   (Bỏ qua do trùng lặp với dữ liệu đã có: {duplicate_count} dòng)")
        return {"table": table_name, "inserted": 0, "duplicates": duplicate_count}

    # Sắp xếp các dòng mới theo ngày tăng dần
    if date_col_index != -1:
        new_rows.sort(key=lambda r: parse_sort_date(r[date_col_index]))

    res = db_manager.insert_dem_rows(table_name, dest_headers, new_rows, overwrite=overwrite, db_path=db_path)
    print(
        f"✅ [VNDB DAMAGE AFTER] Đã nạp vào SQLite bảng '{table_name}' thành công!\n"
        f"   • Thêm mới: {res['inserted']:,} dòng\n"
        f"   • Bỏ qua do Follow Up Action là Liquidate: {liquidate_count:,} dòng\n"
        f"   • Bỏ qua do trùng lặp: {duplicate_count:,} dòng\n"
        f"   • Bỏ qua do Remark đền bù 3PL: {excluded_remark_count:,} dòng"
    )
    return res


# ─────────────────────────────────────────────
#  XỬ LÝ DỮ LIỆU MISSING AFTER (GÁN THẲNG VÀO SHEET)
# ─────────────────────────────────────────────
def process_missing_after(
    sh=None,
    src_values: list[list] = None,
    use_4_digit_year: bool = USE_4_DIGIT_YEAR,
    overwrite: bool = False,
    table_name: str = "vndb_missing_after",
    db_path: str = None,
) -> dict:
    """Lọc dữ liệu từ file Excel và nạp tiếp nối hoặc ghi đè vào SQLite bảng 'vndb_missing_after'."""
    if db_path is None:
        detected_m = detect_file_month(src_values)
        db_path = db_manager.get_db_path(detected_m)
    print("\n" + "=" * 60)
    print("  🚀 ĐANG XỬ LÝ: [VNDB MISSING AFTER -> SQLITE]")
    print(f"  📁 Database: {os.path.basename(db_path)}")
    if overwrite:
        print("  🔄 CHẾ ĐỘ: GHI ĐÈ / LÀM MỚI TOÀN BỘ (OVERWRITE)")
    else:
        print("  ➕ CHẾ ĐỘ: GHI TIẾP NỐI & CHỐNG TRÙNG LẶP (APPEND)")
    print("=" * 60)

    if not src_values or len(src_values) <= 1:
        print("⚠️ File Excel không có dữ liệu để xử lý.")
        return {"table": table_name, "inserted": 0, "duplicates": 0}

    # Kiểm tra bảo vệ dữ liệu theo cột WHS
    detected_wh = detect_file_warehouse(src_values)
    if detected_wh == "VNDL":
        err_msg = (
            "❌ LỖI BẢO VỆ DỮ LIỆU: Cột 'WHS' trong file Excel này là kho VNDL!\n"
            "   👉 File này chỉ được phép upload lên các bảng của kho VNDL ('vndl_dem_after', 'vndl_missing_after').\n"
            "   👉 Không thể upload lên kho VNDB! Thao tác ghi dữ liệu đã bị hủy để tránh làm sai lệch dữ liệu."
        )
        print(err_msg)
        raise ValueError("File Excel thuộc kho VNDL, không thể upload lên kho VNDB.")

    db_manager.init_db(db_path)
    dest_headers = db_manager.STANDARD_45_COLUMNS

    src_headers = src_values[0]
    clean_src_headers = [clean_key(h) for h in src_headers]

    def get_src_col_idx(aliases):
        for name in aliases:
            cleaned = clean_key(name)
            if cleaned in clean_src_headers:
                return clean_src_headers.index(cleaned)
        return -1

    field_mapping = {
        "date": ["Done Time"],
        "sop": ["Follow Up Remark"],
        "lmtrackingnumber": ["LM Tracking Number"],
        "wh": ["WHS ID"],
        "retailmodel": ["Purchase Type"],
        "sku": ["SKU"],
        "name": ["SKU Name"],
        "wmsqty": ["Return Qty"],
        "actualqty": ["Received Qty"],
        "rank": ["Damage Degree"],
        "damageratio": ["Damage Percentage", "Damage Ratio"],
        "snorder": ["Original Order SN"],
        "detailreasons": ["Damage Type"],
        "issue": ["QC Remark", "Issue"],
        "supplierid": ["Supplier ID"],
        "suppliername": ["Supplier Name"],
        "shopid": ["Shop ID"],
        "remark": ["QC Remark", "Remark"],
    }

    date_col_index = -1
    date_col_indices = set()
    dest_lm_idx = -1
    dest_sku_idx = -1
    dest_qty_idx = -1
    dest_col_src_indices = []

    for index, header_name in enumerate(dest_headers):
        k = clean_key(header_name)
        if k == "date":
            date_col_indices.add(index)
            if date_col_index == -1:
                date_col_index = index
            dest_col_src_indices.append("SPECIAL_DATE")
            continue
        if k == "lmtrackingnumber":
            dest_lm_idx = index
        if k == "sku":
            dest_sku_idx = index
        if k in ["actualqty", "receivedqty"] or "actualqty" in k or "receivedqty" in k:
            dest_qty_idx = index

        if k == "locationid":
            dest_col_src_indices.append("SPECIAL_LOCATION_ID")
            continue
        if k in ["damageratio", "damagepercentage"] or "damageratio" in k or "tylehuhong" in k:
            dest_col_src_indices.append("SPECIAL_DAMAGE_RATIO")
            continue

        if k in ["month", "thang"]:
            dest_col_src_indices.append("AUTO_MONTH")
            continue
        if k in ["pallet", "mapallet"]:
            dest_col_src_indices.append("AUTO_PALLET")
            continue
        if k in ["valueleft"] or "valueleft" in k or "giatriconlai" in k:
            dest_col_src_indices.append("AUTO_VALUE_LEFT")
            continue
        if k in ["quarter", "quy"]:
            dest_col_src_indices.append("AUTO_QUARTER")
            continue
        if k in ["beforeafterob"] or "beforeafter" in k:
            dest_col_src_indices.append("AUTO_BEFORE_AFTER_OB")
            continue
        if k == "reinboundtype":
            dest_col_src_indices.append("AUTO_REINBOUND_TYPE")
            continue
        if k in ["investigatingconfirmeddem"] or "confirmeddem" in k:
            dest_col_src_indices.append("AUTO_CONFIRMED_DEM")
            continue
        if k == "demtype":
            dest_col_src_indices.append("AUTO_DEM_TYPE")
            continue
        if k in ["thanhlydenbu"] or "thanhly" in k or "denbu" in k:
            dest_col_src_indices.append("AUTO_THANH_LY_DEN_BU")
            continue
        if k == "type":
            dest_col_src_indices.append("AUTO_TYPE")
            continue

        target_names = field_mapping.get(k)
        dest_col_src_indices.append(get_src_col_idx(target_names) if target_names else -1)

    gsheet_keys = set()
    if not overwrite:
        conn = db_manager.get_connection(db_path)
        try:
            cur = conn.cursor()
            cur.execute(f'SELECT "LM Tracking Number", "Sku", "Actual Qty" FROM "{table_name}";')
            for r in cur.fetchall():
                ex_lm = str(r[0] or "").strip().lower()
                ex_sku = str(r[1] or "").strip().lower()
                ex_qty = normalize_qty(r[2] or "")
                if ex_lm and ex_sku:
                    gsheet_keys.add(f"{ex_lm}__{ex_sku}__{ex_qty}")
        finally:
            conn.close()

    print(f"📌 Đã tải {len(gsheet_keys)} mã đơn đã có sẵn trong bảng SQLite '{table_name}'.")

    idx_qc_remark = get_src_col_idx(["QC Remark", "Issue"])
    idx_general_remark = get_src_col_idx(["Remark"])
    idx_follow_up_remark = get_src_col_idx(["Follow Up Remark"])
    if idx_qc_remark == -1:
        idx_qc_remark = idx_general_remark
    idx_lm_tracking = get_src_col_idx(["LM Tracking Number"])
    idx_sku = get_src_col_idx(["SKU"])
    idx_done_time = get_src_col_idx(["Done Time"])
    idx_judged_time = get_src_col_idx(["Judged Time", "Judge Time"])
    idx_received_qty = get_src_col_idx(["Received Qty", "Actual Qty", "Return Qty"])
    idx_damage_percentage = get_src_col_idx(["Damage Percentage", "Damage Ratio", "Damage %"])
    idx_return_3pl = get_src_col_idx(["Return 3PL"])
    idx_follow_up_action = get_src_col_idx(["Follow Up Action", "Followup Action", "Follow-up Action"])

    if idx_qc_remark == -1 and idx_general_remark == -1:
        print("❌ Không tìm thấy cột 'QC Remark' hoặc 'Remark' trong file Excel!")
        return

    new_rows = []
    duplicate_count = 0
    excluded_remark_count = 0
    liquidate_count = 0

    for row in src_values[1:]:
        # Điều kiện 0: Bỏ qua nếu Follow Up Action là Liquidate
        action_val = row[idx_follow_up_action] if idx_follow_up_action != -1 and idx_follow_up_action < len(row) else ""
        if is_liquidate_action(action_val):
            liquidate_count += 1
            continue

        qc_val = row[idx_qc_remark] if idx_qc_remark != -1 and idx_qc_remark < len(row) else ""
        general_remark_val = row[idx_general_remark] if idx_general_remark != -1 and idx_general_remark < len(row) else ""
        follow_up_val = row[idx_follow_up_remark] if idx_follow_up_remark != -1 and idx_follow_up_remark < len(row) else ""

        # Điều kiện loại trừ kho VNDB: bỏ qua nếu Remark chứa các từ khóa đền bù 3PL
        if is_vndb_excluded_remark(qc_val, general_remark_val, follow_up_val):
            excluded_remark_count += 1
            continue

        if not is_mat_xac_0_percent(qc_val):
            continue

        lm = str(row[idx_lm_tracking] if idx_lm_tracking != -1 and idx_lm_tracking < len(row) else "").strip().lower()
        sku = str(row[idx_sku] if idx_sku != -1 and idx_sku < len(row) else "").strip().lower()
        qty = normalize_qty(row[idx_received_qty] if (idx_received_qty != -1 and idx_received_qty < len(row)) else "")

        if lm and sku:
            comp_key = f"{lm}__{sku}__{qty}"
            if comp_key in gsheet_keys:
                duplicate_count += 1
                continue

        effective_date_raw = get_effective_date_val(row, idx_done_time, idx_judged_time)
        formatted_date = format_date_dmy(effective_date_raw)
        date_info = parse_date_info(effective_date_raw)
        year_val = date_info["year"] if use_4_digit_year else date_info["yearShort"]

        raw_dmg_val = row[idx_damage_percentage] if idx_damage_percentage != -1 and idx_damage_percentage < len(row) else ""
        formatted_dmg_ratio = format_percentage(raw_dmg_val)

        loc_id = get_missing_location(
            date_info["monthStr"],
            row[idx_return_3pl] if idx_return_3pl != -1 and idx_return_3pl < len(row) else "",
        )

        auto_values = {
            "AUTO_MONTH": f"T{date_info['month']}.{year_val}",
            "AUTO_PALLET": f"VNDB-FD-T{date_info['month']}.{date_info['yearShort']}",
            "AUTO_VALUE_LEFT": calc_value_left(raw_dmg_val),
            "AUTO_QUARTER": f"Q{date_info['quarter']}.{year_val}",
            "AUTO_BEFORE_AFTER_OB": "After Outbound",
            "AUTO_REINBOUND_TYPE": "Failed Delivery",
            "AUTO_CONFIRMED_DEM": "Confirmed DEM",
            "AUTO_DEM_TYPE": "Damaged",
            "AUTO_THANH_LY_DEN_BU": "Thanh lý",
            "AUTO_TYPE": db_manager.extract_type_from_issue(row[idx_qc_remark] if idx_qc_remark != -1 and idx_qc_remark < len(row) else ""),
        }

        mapped_row = []
        for col_i, src_idx in enumerate(dest_col_src_indices):
            if src_idx == "SPECIAL_DATE":
                mapped_row.append(formatted_date)
            elif src_idx == "SPECIAL_LOCATION_ID":
                mapped_row.append(loc_id)
            elif src_idx == "SPECIAL_DAMAGE_RATIO":
                mapped_row.append(formatted_dmg_ratio)
            elif isinstance(src_idx, str) and src_idx in auto_values:
                mapped_row.append(auto_values[src_idx])
            elif src_idx != -1 and src_idx < len(row):
                mapped_row.append(row[src_idx])
            else:
                mapped_row.append("")

        new_rows.append(mapped_row)

    if not new_rows:
        print(f"ℹ️ [Missing After] Không tìm thấy dữ liệu mới nào thỏa mãn.")
        if liquidate_count > 0:
            print(f"   (Bỏ qua do Follow Up Action là Liquidate: {liquidate_count} dòng)")
        if excluded_remark_count > 0:
            print(f"   (Bỏ qua do Remark đền bù 3PL: {excluded_remark_count} dòng)")
        print(f"   (Bỏ qua do trùng lặp với dữ liệu đã có: {duplicate_count} dòng)")
        return {"table": table_name, "inserted": 0, "duplicates": duplicate_count}

    # Sắp xếp các dòng mới theo ngày tăng dần
    if date_col_index != -1:
        new_rows.sort(key=lambda r: parse_sort_date(r[date_col_index]))

    res = db_manager.insert_dem_rows(table_name, dest_headers, new_rows, overwrite=overwrite, db_path=db_path)
    print(
        f"✅ [VNDB MISSING AFTER] Đã nạp vào SQLite bảng '{table_name}' thành công!\n"
        f"   • Thêm mới: {res['inserted']:,} dòng\n"
        f"   • Bỏ qua do Follow Up Action là Liquidate: {liquidate_count:,} dòng\n"
        f"   • Bỏ qua do trùng lặp: {duplicate_count:,} dòng\n"
        f"   • Bỏ qua do Remark đền bù 3PL: {excluded_remark_count:,} dòng"
    )
    return res


# ─────────────────────────────────────────────
#  HÀM MAIN
# ─────────────────────────────────────────────
def main():
    parser = argparse.ArgumentParser(
        description="Đọc file Excel và nạp trực tiếp vào SQLite bảng vndb_dem_after & vndb_missing_after (Kho VNDB)"
    )
    parser.add_argument(
        "--excel",
        required=True,
        help="Đường dẫn đến file Excel (.xlsx) nguồn",
    )
    parser.add_argument(
        "--sheet-name",
        default=None,
        help="Tên sheet trong file Excel (mặc định: sheet đầu tiên)",
    )
    parser.add_argument(
        "--action",
        choices=["dem-after", "missing-after", "all"],
        default="all",
        help="Tác vụ xuất dữ liệu: dem-after, missing-after, hoặc all (mặc định: all)",
    )
    parser.add_argument(
        "--overwrite",
        action="store_true",
        help="Ghi đè / làm mới bảng trong SQLite",
    )
    parser.add_argument(
        "--year-2-digits",
        action="store_true",
        help="Sử dụng năm 2 chữ số (VD: T10.26 thay vì T10.2026)",
    )

    args = parser.parse_args()

    print("=" * 60)
    print("  📦 VNDB Kho - Đọc Excel và Nạp Vào Database SQLite")
    print("=" * 60)

    use_4_digit = not args.year_2_digits

    # 1. Đọc trực tiếp file Excel
    excel_data = read_excel_data(args.excel, args.sheet_name)

    # Kiểm tra bảo vệ dữ liệu theo cột WHS
    detected_wh = detect_file_warehouse(excel_data)
    if detected_wh == "VNDL":
        print("❌ LỖI BẢO VỆ DỮ LIỆU: Cột 'WHS' trong file Excel này là kho VNDL!")
        print("   👉 File này chỉ được phép upload lên bảng của kho VNDL ('vndl_dem_after', 'vndl_missing_after').")
        print("   👉 Không thể upload lên kho VNDB! Thao tác ghi dữ liệu đã bị hủy.")
        sys.exit(1)

    # 2. Gán thẳng lên các bảng SQLite
    should_run_dem = args.action in ["dem-after", "all"]
    should_run_missing = args.action in ["missing-after", "all"]

    if should_run_dem:
        process_dem_after(src_values=excel_data, use_4_digit_year=use_4_digit, overwrite=args.overwrite)

    if should_run_missing:
        process_missing_after(src_values=excel_data, use_4_digit_year=use_4_digit, overwrite=args.overwrite)

    print("\n🎉 Toàn bộ tác vụ đã hoàn tất thành công vào database SQLite!")


if __name__ == "__main__":
    main()
