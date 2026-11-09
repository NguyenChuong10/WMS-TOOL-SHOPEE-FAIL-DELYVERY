"""
db_manager.py
=============
Quản lý cơ sở dữ liệu SQLite cục bộ (vnd_dem.db) cho hệ thống Quản lý DEM:
1. data_suite (21 cột trích xuất)
2. vndl_dem_after (45 cột chuẩn VNDL Damage After)
3. vndl_missing_after (45 cột chuẩn VNDL Missing After)
4. vndb_dem_after (45 cột chuẩn VNDB Damage After)
5. vndb_missing_after (45 cột chuẩn VNDB Missing After)

Hỗ trợ 2 chế độ:
- Ghi đè (Overwrite): Làm mới bảng, xóa dữ liệu cũ và ghi mới toàn bộ.
- Ghi tiếp nối (Append): Bỏ qua các bản ghi đã tồn tại (chống trùng lặp thông minh).
"""

import os
import sys
import sqlite3
import time
import re
from datetime import datetime
import pandas as pd

# Cấu hình encoding UTF-8 cho Windows console
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

DB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Database")
os.makedirs(DB_DIR, exist_ok=True)


def normalize_month_key(val=None) -> str:
    """
    Chuẩn hóa chuỗi tháng về định dạng YYYY_MM (ví dụ: '2026_11').
    Hỗ trợ các định dạng: '2026-11', '2026/11', '11/2026', 'T11.2026', 'T11.26', '2026_11'...
    Nếu không truyền val, trả về tháng hiện tại.
    """
    if not val:
        now = datetime.now()
        return f"{now.year}_{now.month:02d}"
    
    val_str = str(val).strip()
    # Tìm kiếm dạng YYYY[-_/]MM
    m1 = re.search(r'(\d{4})[-_/](\d{1,2})', val_str)
    if m1:
        y, m = int(m1.group(1)), int(m1.group(2))
        if 1 <= m <= 12:
            return f"{y}_{m:02d}"
    
    # Tìm kiếm dạng MM[-_/]YYYY hoặc MM.YYYY
    m2 = re.search(r'(\d{1,2})[-_/. ](\d{4})', val_str)
    if m2:
        m, y = int(m2.group(1)), int(m2.group(2))
        if 1 <= m <= 12:
            return f"{y}_{m:02d}"

    # Tìm kiếm dạng T11.2026 hoặc T11.26
    m3 = re.search(r'T(\d{1,2})\.(\d{2,4})', val_str, re.IGNORECASE)
    if m3:
        m = int(m3.group(1))
        y = int(m3.group(2))
        if y < 100:
            y += 2000
        if 1 <= m <= 12:
            return f"{y}_{m:02d}"

    now = datetime.now()
    return f"{now.year}_{now.month:02d}"


def get_db_filename_for_month(month_val=None) -> str:
    """Trả về tên file SQLite theo tháng, ví dụ: 'vnd_dem_2026_11.db'."""
    month_key = normalize_month_key(month_val)
    return f"vnd_dem_{month_key}.db"


def get_db_path(db_name_or_month: str = None) -> str:
    """
    Xác định đường dẫn file SQLite tuyệt đối.
    - Nếu là tên file kết thúc bằng .db (ví dụ: 'vnd_dem_2026_11.db'): lấy đúng file đó trong thư mục Database/.
    - Nếu là đường dẫn đầy đủ tồn tại: trả về nguyên vẹn.
    - Nếu là định dạng tháng (ví dụ: '2026-11' hoặc 'T11.2026'): sinh ra Database/vnd_dem_YYYY_MM.db.
    - Nếu None: mặc định là database tháng hiện tại (ví dụ: 'vnd_dem_2026_11.db').
    """
    if not db_name_or_month:
        filename = get_db_filename_for_month()
        return os.path.join(DB_DIR, filename)

    target = os.path.basename(str(db_name_or_month).strip())
    if target.endswith(".db"):
        return os.path.join(DB_DIR, target)

    filename = get_db_filename_for_month(target)
    return os.path.join(DB_DIR, filename)


# Đường dẫn mặc định tương ứng với tháng hiện tại
DEFAULT_DB_PATH = get_db_path()
DB_PATH = DEFAULT_DB_PATH
DB_FILENAME = os.path.basename(DEFAULT_DB_PATH)


def detect_month_from_date_values(date_values: list) -> str:
    """
    Trích xuất danh sách các giá trị ngày tháng từ file và xác định tháng chiếm đa số.
    Trả về định dạng YYYY_MM (ví dụ: '2026_11').
    """
    counts = {}
    for val in date_values:
        if not val or pd.isna(val):
            continue
        val_str = str(val).strip()
        if not val_str:
            continue
        
        # Thử regex YYYY-MM hoặc YYYY/MM
        m1 = re.search(r'(\d{4})[-_/](\d{1,2})', val_str)
        if m1:
            y, m = int(m1.group(1)), int(m1.group(2))
            if 1 <= m <= 12 and 2000 <= y <= 2099:
                key = f"{y}_{m:02d}"
                counts[key] = counts.get(key, 0) + 1
                continue

        # Thử regex DD/MM/YYYY hoặc DD-MM-YYYY
        m2 = re.search(r'(\d{1,2})[-_/](\d{1,2})[-_/](\d{4})', val_str)
        if m2:
            m, y = int(m2.group(2)), int(m2.group(3))
            if 1 <= m <= 12 and 2000 <= y <= 2099:
                key = f"{y}_{m:02d}"
                counts[key] = counts.get(key, 0) + 1
                continue

        # Thử T11.2026 hoặc T11.26
        m3 = re.search(r'T(\d{1,2})\.(\d{2,4})', val_str, re.IGNORECASE)
        if m3:
            m, y = int(m3.group(1)), int(m3.group(2))
            if y < 100:
                y += 2000
            if 1 <= m <= 12:
                key = f"{y}_{m:02d}"
                counts[key] = counts.get(key, 0) + 1
                continue

    if counts:
        # Chọn tháng xuất hiện nhiều nhất
        predominant_month = max(counts, key=counts.get)
        return predominant_month

    # Nếu không phát hiện được, lấy tháng hiện tại
    now = datetime.now()
    return f"{now.year}_{now.month:02d}"


def list_available_databases() -> list:
    """
    Quét thư mục Database/ và trả về danh sách tất cả các database SQLite.
    Bao gồm thông tin dung lượng, số bản ghi, và tên hiển thị theo tháng.
    """
    os.makedirs(DB_DIR, exist_ok=True)
    files = [f for f in os.listdir(DB_DIR) if f.endswith(".db") and not f.startswith(".")]
    
    current_fn = get_db_filename_for_month()
    if not files:
        init_db(get_db_path(current_fn))
        files = [current_fn]
    elif current_fn not in files:
        init_db(get_db_path(current_fn))
        files.append(current_fn)

    db_list = []
    for fn in sorted(files, reverse=True):
        full_p = os.path.join(DB_DIR, fn)
        size_bytes = os.path.getsize(full_p) if os.path.exists(full_p) else 0
        size_mb = round(size_bytes / (1024 * 1024), 2)

        # Trích xuất tháng từ tên file, ví dụ vnd_dem_2026_11.db -> Tháng 11/2026
        m_match = re.search(r'vnd_dem_(\d{4})_(\d{2})\.db', fn)
        if m_match:
            y, m = m_match.group(1), m_match.group(2)
            display_title = f"Tháng {int(m):02d}/{y}"
            month_key = f"{y}-{m}"
        elif fn == "vnd_dem.db":
            display_title = "Database Gốc (vnd_dem.db)"
            month_key = "default"
        else:
            display_title = fn
            month_key = fn

        # Lấy nhanh tổng số dòng trong database và chi tiết từng bảng
        total_rows = 0
        table_counts = {}
        try:
            conn = sqlite3.connect(full_p, timeout=5.0)
            cur = conn.cursor()
            for tbl in ["data_suite", "vndl_dem_after", "vndl_missing_after", "vndb_dem_after", "vndb_missing_after"]:
                try:
                    cur.execute(f'SELECT COUNT(*) FROM "{tbl}"')
                    cnt = cur.fetchone()[0]
                    table_counts[tbl] = cnt
                    total_rows += cnt
                except Exception:
                    table_counts[tbl] = 0
            conn.close()
        except Exception:
            pass

        db_list.append({
            "filename": fn,
            "display_title": display_title,
            "month_key": month_key,
            "file_size_mb": size_mb,
            "file_size_bytes": size_bytes,
            "total_rows": total_rows,
            "table_counts": table_counts,
            "is_current": (fn == current_fn)
        })

    return db_list


def create_database_for_month(month_val: str) -> dict:
    """Tạo mới một file database SQLite cho tháng chỉ định và khởi tạo schema."""
    filename = get_db_filename_for_month(month_val)
    full_path = get_db_path(filename)
    is_new = not os.path.exists(full_path)
    init_db(full_path)
    return {
        "filename": filename,
        "path": f"Database/{filename}",
        "is_new": is_new,
        "month_key": normalize_month_key(month_val).replace("_", "-")
    }


def delete_database(db_name_or_month: str) -> bool:
    """Xóa hoàn toàn file database (.db) và các file liên quan (.db-wal, .db-shm) khỏi thư mục Database/."""
    if not db_name_or_month:
        raise ValueError("Tên database không hợp lệ.")
    safe_name = os.path.basename(str(db_name_or_month).strip())
    if not safe_name.endswith(".db"):
        safe_name = get_db_filename_for_month(safe_name)

    full_p = os.path.join(DB_DIR, safe_name)
    if not os.path.exists(full_p):
        return False

    for p in [full_p, f"{full_p}-wal", f"{full_p}-shm"]:
        if os.path.exists(p):
            try:
                os.remove(p)
            except Exception as e:
                print(f"Lỗi khi xóa file {p}: {e}")

    return True


def vacuum_database(db_name_or_month: str = None) -> dict:
    """Tối ưu hóa và giải phóng dung lượng đĩa của database (VACUUM)."""
    full_p = get_db_path(db_name_or_month)
    size_before = os.path.getsize(full_p) if os.path.exists(full_p) else 0
    conn = get_connection(full_p)
    try:
        conn.execute("VACUUM;")
    finally:
        conn.close()
    size_after = os.path.getsize(full_p) if os.path.exists(full_p) else 0
    return {
        "filename": os.path.basename(full_p),
        "size_before_mb": round(size_before / (1024 * 1024), 2),
        "size_after_mb": round(size_after / (1024 * 1024), 2),
        "reclaimed_bytes": max(0, size_before - size_after)
    }

DATA_SUITE_COLUMNS = [
    "whs_id",
    "sku_id",
    "sku_name",
    "purchase_type",
    "location_id",
    "dem_transaction_date",
    "quantity",
    "dem_stage",
    "dem_location_type",
    "dem_status_detail",
    "dem_break_down",
    "aging_dam",
    "is_confirmed_dem",
    "loc_id_list",
    "global_category_name_l1",
    "global_category_name_l2",
    "global_category_name_l3",
    "value_usd",
    "ob_whs_id",
    "aging_range",
    "update_date",
]

STANDARD_45_COLUMNS = [
    "date", "Carton", "Pallet", "Month", "Type", "SOP", "LM Tracking Number",
    "WH", "Retail Model", "Sku", "Name", "WMS Qty", "Actual Qty", "GAP",
    "IB price", "Amount", "Value left (%)", "Rank", "Damage ratio", "Class",
    "Compensation Rate (%)", "SN/ORDER", "Reasons", "Detail reasons", "Issue",
    "Date", "Location_id", "RTS/ Adjustment", "Remark for RTS/Adjust",
    "Supplier ID", "Supplier Name", "Shop id", "#REF!", "Task ID scanned out",
    "MP Reason", "Entity", "Remark", "Quarter", "Before/ After OB",
    "Reinbound type", "Mã Pallet", "Investigating/ Confirmed DEM",
    "Aging Investigating", "DEM type", "Thanh lý/ đền bù"
]

# SQLite không phân biệt hoa thường tên cột, cột 'date' (cột 0) và 'Date' (cột 25) cần đặt tên riêng
SQLITE_45_COLUMNS = [
    "date" if i == 0 else ("Date_2" if i == 25 else col)
    for i, col in enumerate(STANDARD_45_COLUMNS)
]

TABLE_DESCRIPTIONS = {
    "data_suite": "Data Suite (21 Cột Chuẩn)",
    "vndl_dem_after": "VNDL Damage After (Hàng hư hỏng)",
    "vndl_missing_after": "VNDL Missing After (Mất xác 0%)",
    "vndb_dem_after": "VNDB Damage After (Hàng hư hỏng)",
    "vndb_missing_after": "VNDB Missing After (Mất xác 0%)",
}


def get_connection(db_path: str = None) -> sqlite3.Connection:
    """Tạo kết nối tới SQLite Database."""
    path = get_db_path(db_path)
    conn = sqlite3.connect(path, timeout=30.0)
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    return conn


def init_db(db_path: str = None):
    """Khởi tạo cấu trúc các bảng và chỉ mục nếu chưa tồn tại."""
    path = get_db_path(db_path)
    conn = get_connection(path)
    try:
        cur = conn.cursor()

        # 1. Bảng data_suite
        ds_cols_sql = ", ".join([f'"{col}" TEXT' for col in DATA_SUITE_COLUMNS])
        cur.execute(f"""
            CREATE TABLE IF NOT EXISTS "data_suite" (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                {ds_cols_sql},
                "created_at" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        """)
        cur.execute("""
            CREATE INDEX IF NOT EXISTS idx_data_suite_key 
            ON "data_suite" ("whs_id", "sku_id", "dem_transaction_date", "location_id", "update_date");
        """)

        # 2. Các bảng VNDL và VNDB (45 cột)
        dem_cols_sql = ", ".join([f'"{col}" TEXT' for col in SQLITE_45_COLUMNS])
        for tbl in ["vndl_dem_after", "vndl_missing_after", "vndb_dem_after", "vndb_missing_after"]:
            cur.execute(f"""
                CREATE TABLE IF NOT EXISTS "{tbl}" (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    {dem_cols_sql},
                    "created_at" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );
            """)
            cur.execute(f"""
                CREATE INDEX IF NOT EXISTS idx_{tbl}_lm_sku 
                ON "{tbl}" ("LM Tracking Number", "Sku", "Actual Qty");
            """)

        conn.commit()
    finally:
        conn.close()

    # Tự động cập nhật Type nếu bảng đã có dữ liệu mà Type còn trống
    backfill_type_column(db_path)


def extract_type_from_issue(issue_val: str) -> str:
    """
    Trích xuất loại hư hỏng cho cột Type từ cột Issue.
    Bỏ số % (ví dụ: 'Bể vỡ 0% : Không chèn 6 mặt' -> 'Bể vỡ').
    """
    if not issue_val:
        return ""
    text = str(issue_val).strip()
    if not text:
        return ""

    if ":" in text:
        parts = text.split(":", 1)
        if "%" in parts[0]:
            target = parts[0]
        elif "%" in parts[1]:
            target = parts[1]
        else:
            target = parts[0]
    else:
        target = text

    cleaned = re.sub(r"\s*\d+%\s*", " ", target)
    cleaned = cleaned.replace("%", "").strip()
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def backfill_type_column(db_path: str = None):
    """Cập nhật dữ liệu cho cột Type từ cột Issue cho các bản ghi đã có trong database nếu Type đang trống."""
    real_path = get_db_path(db_path)
    conn = get_connection(real_path)
    try:
        cur = conn.cursor()
        for tbl in ["vndl_dem_after", "vndl_missing_after", "vndb_dem_after", "vndb_missing_after"]:
            cur.execute(f'SELECT id, "Issue", "Type" FROM "{tbl}" WHERE "Type" IS NULL OR "Type" = "";')
            rows = cur.fetchall()
            updates = []
            for r_id, issue_val, cur_type in rows:
                new_type = extract_type_from_issue(issue_val)
                if new_type:
                    updates.append((new_type, r_id))
            if updates:
                cur.executemany(f'UPDATE "{tbl}" SET "Type" = ? WHERE id = ?;', updates)
        conn.commit()
    finally:
        conn.close()


def update_carton_value(table_name: str, row_id: int, carton_val: str, db_path: str = None) -> bool:
    """Cập nhật giá trị cột Carton cho một bản ghi theo ID và lưu ngay vào Database."""
    valid_tables = ["vndl_dem_after", "vndl_missing_after", "vndb_dem_after", "vndb_missing_after"]
    if table_name not in valid_tables:
        raise ValueError(f"Bảng '{table_name}' không hỗ trợ chỉnh sửa Carton.")
    real_path = get_db_path(db_path)
    conn = get_connection(real_path)
    try:
        cur = conn.cursor()
        cur.execute(f'UPDATE "{table_name}" SET "Carton" = ? WHERE id = ?;', (carton_val, row_id))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def insert_data_suite(df: pd.DataFrame, overwrite: bool = False, db_path: str = None) -> dict:
    """
    Nạp dữ liệu Data Suite vào bảng data_suite trong SQLite.
    Hỗ trợ chế độ Overwrite và Append (chống trùng lặp).
    """
    real_path = get_db_path(db_path)
    init_db(real_path)
    conn = get_connection(real_path)
    total_input = len(df)
    inserted_count = 0
    duplicate_count = 0

    try:
        cur = conn.cursor()

        # Đảm bảo DataFrame chỉ có đúng các cột yêu cầu
        selected_cols = [c for c in DATA_SUITE_COLUMNS if c in df.columns]
        clean_df = df[selected_cols].copy()
        clean_df = clean_df.fillna("")

        if overwrite:
            print(f"🗑️ [SQLite] Đang xóa dữ liệu cũ bảng 'data_suite' (Ghi đè)...")
            cur.execute('DELETE FROM "data_suite";')
            cur.execute('DELETE FROM sqlite_sequence WHERE name="data_suite";')
            to_insert_df = clean_df
            inserted_count = len(to_insert_df)
        else:
            print(f"🔍 [SQLite] Đang kiểm tra trùng lặp trong bảng 'data_suite' (Ghi tiếp nối)...")
            cur.execute('SELECT "whs_id", "sku_id", "dem_transaction_date", "location_id", "update_date" FROM "data_suite";')
            existing_keys = {
                f"{str(r[0]).strip().lower()}__{str(r[1]).strip().lower()}__{str(r[2]).strip()}__{str(r[3]).strip().lower()}__{str(r[4]).strip()}"
                for r in cur.fetchall()
            }

            rows_to_keep = []
            for _, row in clean_df.iterrows():
                key = (
                    f"{str(row.get('whs_id', '')).strip().lower()}__"
                    f"{str(row.get('sku_id', '')).strip().lower()}__"
                    f"{str(row.get('dem_transaction_date', '')).strip()}__"
                    f"{str(row.get('location_id', '')).strip().lower()}__"
                    f"{str(row.get('update_date', '')).strip()}"
                )
                if key in existing_keys:
                    duplicate_count += 1
                else:
                    existing_keys.add(key)
                    rows_to_keep.append(row)

            if rows_to_keep:
                to_insert_df = pd.DataFrame(rows_to_keep)
                inserted_count = len(to_insert_df)
            else:
                to_insert_df = pd.DataFrame(columns=selected_cols)
                inserted_count = 0

        if inserted_count > 0:
            print(f"💾 [SQLite] Đang ghi {inserted_count:,} dòng vào bảng 'data_suite'...")
            cols_quoted = ", ".join([f'"{c}"' for c in selected_cols])
            placeholders = ", ".join(["?"] * len(selected_cols))
            sql = f'INSERT INTO "data_suite" ({cols_quoted}) VALUES ({placeholders});'

            records = to_insert_df.values.tolist()
            cur.executemany(sql, records)

        conn.commit()
        return {
            "table": "data_suite",
            "total_input": total_input,
            "inserted": inserted_count,
            "duplicates": duplicate_count,
            "mode": "overwrite" if overwrite else "append",
        }
    finally:
        conn.close()


def insert_dem_rows(
    table_name: str,
    headers: list[str],
    rows: list[list],
    overwrite: bool = False,
    db_path: str = None,
) -> dict:
    """
    Nạp dữ liệu DEM (VNDL/VNDB) vào bảng SQLite tương ứng.
    Hỗ trợ Overwrite và Append (chống trùng lặp theo LM Tracking Number + SKU + Actual Qty).
    """
    real_path = get_db_path(db_path)
    init_db(real_path)
    conn = get_connection(real_path)
    total_input = len(rows)
    inserted_count = 0
    duplicate_count = 0

    try:
        cur = conn.cursor()

        # Xác định vị trí các cột khóa chống trùng
        header_map = {str(h).strip().lower(): idx for idx, h in enumerate(headers)}
        idx_lm = header_map.get("lm tracking number", -1)
        idx_sku = header_map.get("sku", -1)
        idx_qty = header_map.get("actual qty", -1)

        if overwrite:
            print(f"🗑️ [SQLite] Đang xóa dữ liệu cũ bảng '{table_name}' (Ghi đè)...")
            cur.execute(f'DELETE FROM "{table_name}";')
            cur.execute(f'DELETE FROM sqlite_sequence WHERE name="{table_name}";')
            to_insert_rows = rows
            inserted_count = len(to_insert_rows)
        else:
            print(f"🔍 [SQLite] Đang kiểm tra trùng lặp trong bảng '{table_name}' (Ghi tiếp nối)...")
            cur.execute(f'SELECT "LM Tracking Number", "Sku", "Actual Qty" FROM "{table_name}";')
            existing_keys = {
                f"{str(r[0]).strip().lower()}__{str(r[1]).strip().lower()}__{str(r[2]).strip()}"
                for r in cur.fetchall()
            }

            to_insert_rows = []
            for r in rows:
                lm = str(r[idx_lm] if idx_lm != -1 and idx_lm < len(r) else "").strip().lower()
                sku = str(r[idx_sku] if idx_sku != -1 and idx_sku < len(r) else "").strip().lower()
                qty = str(r[idx_qty] if idx_qty != -1 and idx_qty < len(r) else "").strip()

                if lm and sku:
                    key = f"{lm}__{sku}__{qty}"
                    if key in existing_keys:
                        duplicate_count += 1
                        continue
                    existing_keys.add(key)
                to_insert_rows.append(r)

            inserted_count = len(to_insert_rows)

        if inserted_count > 0:
            print(f"💾 [SQLite] Đang ghi {inserted_count:,} dòng vào bảng '{table_name}'...")
            sqlite_cols = []
            for i, h in enumerate(headers):
                if str(h).strip().lower() == "date" and i > 0:
                    sqlite_cols.append("Date_2")
                else:
                    sqlite_cols.append(h)

            cols_quoted = ", ".join([f'"{c}"' for c in sqlite_cols])
            placeholders = ", ".join(["?"] * len(sqlite_cols))
            sql = f'INSERT INTO "{table_name}" ({cols_quoted}) VALUES ({placeholders});'
            cur.executemany(sql, to_insert_rows)

        conn.commit()
        return {
            "table": table_name,
            "total_input": total_input,
            "inserted": inserted_count,
            "duplicates": duplicate_count,
            "mode": "overwrite" if overwrite else "append",
        }
    finally:
        conn.close()


def get_db_stats(db_path: str = None) -> dict:
    """Trả về thống kê số dòng từng bảng và kích thước file database."""
    real_path = get_db_path(db_path)
    init_db(real_path)
    conn = get_connection(real_path)
    stats = {}
    try:
        cur = conn.cursor()
        for tbl in ["data_suite", "vndl_dem_after", "vndl_missing_after", "vndb_dem_after", "vndb_missing_after"]:
            cur.execute(f'SELECT COUNT(*) FROM "{tbl}";')
            count = cur.fetchone()[0]
            stats[tbl] = {
                "name": tbl,
                "description": TABLE_DESCRIPTIONS.get(tbl, tbl),
                "row_count": count
            }
        
        file_size = os.path.getsize(real_path) if os.path.exists(real_path) else 0
        return {
            "db_path": f"Database/{os.path.basename(real_path)}",
            "db_filename": os.path.basename(real_path),
            "file_size_bytes": file_size,
            "file_size_mb": round(file_size / (1024 * 1024), 2),
            "tables": stats
        }
    finally:
        conn.close()


def export_table_to_dataframe(table_name: str, db_path: str = None) -> pd.DataFrame:
    """Đọc toàn bộ dữ liệu bảng từ SQLite ra DataFrame (loại bỏ cột id, created_at nội bộ)."""
    valid_tables = ["data_suite", "vndl_dem_after", "vndl_missing_after", "vndb_dem_after", "vndb_missing_after"]
    if table_name not in valid_tables:
        raise ValueError(f"Bảng không hợp lệ: '{table_name}'.")
    real_path = get_db_path(db_path)
    conn = get_connection(real_path)
    try:
        df = pd.read_sql_query(f'SELECT * FROM "{table_name}";', conn)
        # Bỏ các cột kỹ thuật
        for drop_col in ["id", "created_at"]:
            if drop_col in df.columns:
                df = df.drop(columns=[drop_col])
        if "Date_2" in df.columns:
            df = df.rename(columns={"Date_2": "Date"})
        return df
    finally:
        conn.close()


def get_table_data(
    table_name: str,
    page: int = 1,
    limit: int = 50,
    search: str = "",
    date_filter: str = "",
    db_path: str = None
) -> dict:
    """Đọc dữ liệu phân trang, tìm kiếm và lọc theo ngày của một bảng để hiển thị lên giao diện UI."""
    valid_tables = ["data_suite", "vndl_dem_after", "vndl_missing_after", "vndb_dem_after", "vndb_missing_after"]
    if table_name not in valid_tables:
        raise ValueError(f"Bảng không hợp lệ: '{table_name}'. Chỉ hỗ trợ: {', '.join(valid_tables)}")

    real_path = get_db_path(db_path)
    init_db(real_path)
    conn = get_connection(real_path)
    conn.row_factory = sqlite3.Row
    try:
        cur = conn.cursor()

        # Lấy thông tin các cột
        cur.execute(f'PRAGMA table_info("{table_name}");')
        col_infos = cur.fetchall()
        all_cols = [c["name"] for c in col_infos]
        
        # Bỏ cột kỹ thuật khỏi danh sách hiển thị
        display_cols = [c for c in all_cols if c not in ["id", "created_at"]]
        search_cols = [c for c in display_cols]

        where_conditions = []
        params = []

        # 1. Tìm kiếm theo từ khóa
        if search and search.strip():
            s = f"%{search.strip()}%"
            or_parts = [f'CAST("{col}" AS TEXT) LIKE ?' for col in search_cols]
            where_conditions.append("(" + " OR ".join(or_parts) + ")")
            params.extend([s] * len(search_cols))

        # 2. Bộ lọc theo ngày (Date filter)
        if date_filter and date_filter.strip():
            df_str = date_filter.strip()
            # Hỗ trợ cả 2026-11-01 và 01/11/2026
            alt_date = df_str
            if "-" in df_str:
                p = df_str.split("-")
                if len(p) == 3:
                    alt_date = f"{p[2]}/{p[1]}/{p[0]}"
            elif "/" in df_str:
                p = df_str.split("/")
                if len(p) == 3:
                    alt_date = f"{p[2]}-{p[1]}-{p[0]}"

            if table_name == "data_suite":
                where_conditions.append('("dem_transaction_date" LIKE ? OR "dem_transaction_date" LIKE ? OR "update_date" LIKE ? OR "update_date" LIKE ?)')
                params.extend([f"%{df_str}%", f"%{alt_date}%", f"%{df_str}%", f"%{alt_date}%"])
            else:
                where_conditions.append('("date" LIKE ? OR "date" LIKE ? OR "Date_2" LIKE ? OR "Date_2" LIKE ?)')
                params.extend([f"%{df_str}%", f"%{alt_date}%", f"%{df_str}%", f"%{alt_date}%"])

        where_clause = ""
        if where_conditions:
            where_clause = " WHERE " + " AND ".join(where_conditions)

        # Đếm tổng số dòng
        cur.execute(f'SELECT COUNT(*) FROM "{table_name}"{where_clause};', params)
        total_rows = cur.fetchone()[0]

        # Phân trang
        page = max(1, int(page))
        limit = min(200, max(10, int(limit)))
        total_pages = max(1, (total_rows + limit - 1) // limit)
        if page > total_pages and total_rows > 0:
            page = total_pages
        offset = (page - 1) * limit

        # Lấy dữ liệu (bao gồm cả id kỹ thuật để hỗ trợ cập nhật Carton)
        select_cols = ['"id"'] + [f'"{c}"' for c in display_cols]
        cols_sql = ", ".join(select_cols)
        cur.execute(
            f'SELECT {cols_sql} FROM "{table_name}"{where_clause} ORDER BY id DESC LIMIT ? OFFSET ?;',
            params + [limit, offset]
        )
        fetched_rows = cur.fetchall()

        # Chuyển đổi tên cột (Date_2 -> Date) và đóng gói dạng list of dicts
        client_cols = ["Date" if c == "Date_2" else c for c in display_cols]
        rows = []
        for r in fetched_rows:
            row_dict = {"_id": r["id"]}
            for original_c, client_c in zip(display_cols, client_cols):
                val = r[original_c]
                row_dict[client_c] = "" if val is None else val
            rows.append(row_dict)

        return {
            "table": table_name,
            "description": TABLE_DESCRIPTIONS.get(table_name, table_name),
            "columns": client_cols,
            "rows": rows,
            "total_rows": total_rows,
            "page": page,
            "limit": limit,
            "total_pages": total_pages,
            "search": search,
            "date_filter": date_filter
        }
    finally:
        conn.close()


def reset_database(db_path: str = None) -> dict:
    """
    Xóa toàn bộ dữ liệu trong tất cả các bảng, reset auto-increment ID và chạy VACUUM
    để giải phóng dung lượng đĩa. Cấu trúc bảng và index vẫn được giữ nguyên sạch sẽ.
    """
    real_path = get_db_path(db_path)
    conn = get_connection(real_path)
    deleted_counts = {}
    try:
        cur = conn.cursor()
        tables = [
            "data_suite",
            "vndl_dem_after",
            "vndl_missing_after",
            "vndb_dem_after",
            "vndb_missing_after",
        ]
        for tbl in tables:
            try:
                cur.execute(f'SELECT COUNT(*) FROM "{tbl}"')
                cnt = cur.fetchone()[0]
                cur.execute(f'DELETE FROM "{tbl}"')
                deleted_counts[tbl] = cnt
            except sqlite3.OperationalError:
                deleted_counts[tbl] = 0

        # Reset auto-increment trong bảng sqlite_sequence
        try:
            cur.execute("DELETE FROM sqlite_sequence WHERE name IN ('data_suite', 'vndl_dem_after', 'vndl_missing_after', 'vndb_dem_after', 'vndb_missing_after')")
        except Exception:
            pass

        conn.commit()
        # Chạy VACUUM để giải phóng hoàn toàn dung lượng file về mức tối thiểu
        conn.execute("VACUUM;")
    finally:
        conn.close()

    # Đảm bảo cấu trúc bảng luôn sẵn sàng
    init_db(real_path)
    return deleted_counts

