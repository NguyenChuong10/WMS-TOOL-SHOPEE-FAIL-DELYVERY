import os
import sys
import io
import re
import time
import queue
import asyncio
import threading
import contextlib
from email.parser import BytesParser
from email.policy import default as email_default_policy
from typing import Optional

import pandas as pd
from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response, FileResponse, StreamingResponse

from config_utils import CURRENT_DIR

VND_DEM_DIR = os.path.join(CURRENT_DIR, "vnd_dem_after_OB")
if os.path.exists(VND_DEM_DIR) and VND_DEM_DIR not in sys.path:
    sys.path.insert(0, VND_DEM_DIR)

import db_manager as dem_db_manager
import vndl_dem
import vndb_dem
import upload_data_suite

dem_router = APIRouter()

TEMP_DIR = os.path.join(VND_DEM_DIR, "temp_uploads")
os.makedirs(TEMP_DIR, exist_ok=True)

MAX_DEM_UPLOAD_BYTES = 100 * 1024 * 1024  # Cho phép upload file Excel DEM tối đa 100MB
_PROCESS_LOCK = threading.Lock()


class RealtimeStreamCapture:
    """Bắt và đẩy trực tiếp output từ stdout/stderr vào queue cho SSE."""

    def __init__(self, log_queue: queue.Queue, target_tid: int, fallback_stream):
        self.log_queue = log_queue
        self.target_tid = target_tid
        self.fallback_stream = fallback_stream
        self.buffer = ""

    def write(self, s: str):
        if not s:
            return
        if threading.get_ident() != self.target_tid:
            if self.fallback_stream:
                try:
                    self.fallback_stream.write(s)
                except Exception:
                    pass
            return
        self.buffer += s
        while "\n" in self.buffer:
            line, self.buffer = self.buffer.split("\n", 1)
            line = line.strip("\r")
            if line:
                self.log_queue.put(line)

    def flush(self):
        if threading.get_ident() == self.target_tid:
            if self.buffer.strip():
                self.log_queue.put(self.buffer.strip("\r"))
                self.buffer = ""
        elif self.fallback_stream:
            try:
                self.fallback_stream.flush()
            except Exception:
                pass


def _safe_filename(filename: str) -> str:
    base = os.path.basename(filename or "upload.xlsx")
    clean = re.sub(r"[^A-Za-z0-9_.\-]", "_", base)
    return clean or f"upload_{int(time.time())}.xlsx"


def _parse_multipart_request(content_type: str, raw_body: bytes):
    fields = {}
    file_bytes = None
    file_name = ""
    if "multipart/form-data" not in content_type.lower():
        return fields, file_bytes, file_name

    header_block = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8")
    msg = BytesParser(policy=email_default_policy).parsebytes(header_block + raw_body)
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        fn = part.get_filename()
        payload = part.get_payload(decode=True) or b""
        if fn is not None or name == "file":
            file_bytes = payload
            file_name = fn or "upload.xlsx"
        elif name:
            fields[name] = payload.decode("utf-8", errors="replace").strip()
    return fields, file_bytes, file_name


@dem_router.get("/dem", response_class=HTMLResponse)
@dem_router.get("/autofd/dem", response_class=HTMLResponse)
@dem_router.get("/vnd_dem", response_class=HTMLResponse)
@dem_router.get("/autofd/vnd_dem", response_class=HTMLResponse)
async def serve_dem_ui():
    tpl_path = os.path.join(VND_DEM_DIR, "templates", "index.html")
    if os.path.exists(tpl_path):
        with open(tpl_path, "r", encoding="utf-8") as f:
            resp = HTMLResponse(content=f.read())
            resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
            resp.headers["Content-Security-Policy"] = (
                "frame-ancestors 'self' https://ops-nhanpt.site https://www.ops-nhanpt.site https://wms.ssc.shopee.vn"
            )
            return resp
    return HTMLResponse("<h1>DEM After OB UI not found</h1>", status_code=404)


@dem_router.get("/api/config")
@dem_router.get("/autofd/api/config")
async def get_dem_config():
    return {
        "db_filename": f"Database/{dem_db_manager.DB_FILENAME}",
        "vndl": {
            "name": "Kho VNDL (Miền Nam)",
            "tables": ["vndl_dem_after", "vndl_missing_after"],
            "table_names": {
                "vndl_dem_after": "VNDL Damage After",
                "vndl_missing_after": "VNDL Missing After",
            },
        },
        "vndb": {
            "name": "Kho VNDB (Miền Bắc)",
            "tables": ["vndb_dem_after", "vndb_missing_after"],
            "table_names": {
                "vndb_dem_after": "VNDB Damage After",
                "vndb_missing_after": "VNDB Missing After",
            },
        },
        "data_suite": {
            "name": "Data Suite (Trích xuất 21 cột)",
            "tables": ["data_suite"],
            "table_names": {
                "data_suite": "Data Suite (21 Cột Chuẩn)",
            },
        },
    }


@dem_router.get("/api/db/list")
@dem_router.get("/autofd/api/db/list")
async def list_databases_api():
    try:
        db_list = dem_db_manager.list_available_databases()
        current_fn = dem_db_manager.get_db_filename_for_month()
        return {
            "databases": db_list,
            "current_month": dem_db_manager.normalize_month_key().replace("_", "-"),
            "current_db": current_fn,
        }
    except Exception as e:
        print(f"[dem list_databases_api] Error: {e}")
        return JSONResponse({"error": "Không thể lấy danh sách database."}, status_code=500)


@dem_router.get("/api/db/stats")
@dem_router.get("/autofd/api/db/stats")
async def get_db_stats_api(db: Optional[str] = None):
    try:
        stats = dem_db_manager.get_db_stats(db)
        return stats
    except Exception as e:
        print(f"[dem get_db_stats_api] Error: {e}")
        return JSONResponse({"error": "Không thể lấy thống kê database."}, status_code=500)


@dem_router.get("/api/db/export/{table_name}")
@dem_router.get("/autofd/api/db/export/{table_name}")
async def export_table_api(table_name: str, db: Optional[str] = None):
    try:
        df = dem_db_manager.export_table_to_dataframe(table_name, db_path=db)
        output = io.BytesIO()
        with pd.ExcelWriter(output, engine="openpyxl") as writer:
            df.to_excel(writer, index=False, sheet_name=table_name[:31])
        output.seek(0)

        real_path = dem_db_manager.get_db_path(db)
        db_tag = os.path.splitext(os.path.basename(real_path))[0]
        safe_tbl = re.sub(r"[^A-Za-z0-9_\-]", "_", table_name)
        return Response(
            content=output.getvalue(),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={
                "Content-Disposition": f'attachment; filename="{safe_tbl}_{db_tag}_{int(time.time())}.xlsx"'
            },
        )
    except Exception as e:
        print(f"[dem export_table_api] Error: {e}")
        return JSONResponse({"error": f"Lỗi xuất bảng {table_name}."}, status_code=500)


@dem_router.get("/api/db/data/{table_name}")
@dem_router.get("/autofd/api/db/data/{table_name}")
async def get_table_data_api(
    table_name: str,
    page: int = 1,
    limit: int = 50,
    search: str = "",
    date: str = "",
    db: Optional[str] = None,
):
    try:
        data = dem_db_manager.get_table_data(
            table_name,
            page=page,
            limit=limit,
            search=search,
            date_filter=date,
            db_path=db,
        )
        return data
    except Exception as e:
        print(f"[dem get_table_data_api] Error: {e}")
        return JSONResponse({"error": f"Lỗi đọc dữ liệu bảng {table_name}."}, status_code=500)


@dem_router.post("/api/db/update_carton")
@dem_router.post("/autofd/api/db/update_carton")
async def update_carton_api(request: Request):
    try:
        data = await request.json()
    except Exception:
        data = {}
    try:
        table_name = data.get("table")
        row_id = data.get("id")
        carton = data.get("carton", "")
        target_db = data.get("db")
        if not table_name or row_id is None:
            return JSONResponse({"error": "Thiếu tham số table hoặc id."}, status_code=400)
        success = dem_db_manager.update_carton_value(
            table_name, int(row_id), str(carton).strip()[:120], db_path=target_db
        )
        return {"success": success}
    except Exception as e:
        print(f"[dem update_carton_api] Error: {e}")
        return JSONResponse({"error": "Không thể cập nhật cột Carton."}, status_code=500)


@dem_router.post("/api/db/reset")
@dem_router.post("/autofd/api/db/reset")
async def reset_db_api(request: Request, db: Optional[str] = None):
    try:
        data = await request.json()
    except Exception:
        data = {}
    try:
        target_db = (data or {}).get("db") or db
        deleted_counts = dem_db_manager.reset_database(target_db)
        real_path = dem_db_manager.get_db_path(target_db)
        return {
            "status": "success",
            "message": f"Đã reset database '{os.path.basename(real_path)}' và xóa toàn bộ dữ liệu thành công.",
            "deleted_counts": deleted_counts,
            "db_filename": os.path.basename(real_path),
        }
    except Exception as e:
        print(f"[dem reset_db_api] Error: {e}")
        return JSONResponse({"error": "Lỗi khi reset database."}, status_code=500)


@dem_router.post("/api/db/create")
@dem_router.post("/autofd/api/db/create")
async def create_db_api(request: Request):
    month_val = None
    try:
        data = await request.json()
        month_val = (data or {}).get("month")
    except Exception:
        raw_body = await request.body()
        fields, _, _ = _parse_multipart_request(request.headers.get("content-type", ""), raw_body)
        month_val = fields.get("month")
    try:
        if not month_val:
            return JSONResponse(
                {"error": "Vui lòng cung cấp tháng cần tạo (ví dụ: '2026-12')."},
                status_code=400,
            )
        res = dem_db_manager.create_database_for_month(str(month_val).strip()[:32])
        return {
            "status": "success",
            "message": f"Đã khởi tạo database '{res['filename']}' thành công.",
            "data": res,
        }
    except Exception as e:
        print(f"[dem create_db_api] Error: {e}")
        return JSONResponse({"error": "Lỗi khi khởi tạo database."}, status_code=500)


@dem_router.post("/api/db/vacuum")
@dem_router.post("/autofd/api/db/vacuum")
async def vacuum_db_api(request: Request, db: Optional[str] = None):
    try:
        data = await request.json()
    except Exception:
        data = {}
    try:
        target_db = (
            (data or {}).get("db")
            or (data or {}).get("db_name")
            or (data or {}).get("filename")
            or db
        )
        res = dem_db_manager.vacuum_database(target_db)
        return {
            "status": "success",
            "message": f"Đã tối ưu hóa database '{res['filename']}' thành công.",
            "data": res,
        }
    except Exception as e:
        print(f"[dem vacuum_db_api] Error: {e}")
        return JSONResponse({"error": "Lỗi tối ưu hóa database."}, status_code=500)


@dem_router.post("/api/db/delete")
@dem_router.post("/autofd/api/db/delete")
async def delete_db_api(request: Request, db: Optional[str] = None):
    try:
        data = await request.json()
    except Exception:
        data = {}
    try:
        target_db = (
            (data or {}).get("db")
            or (data or {}).get("db_name")
            or (data or {}).get("filename")
            or db
        )
        if not target_db:
            return JSONResponse({"error": "Vui lòng chỉ định tên file database cần xóa."}, status_code=400)
        safe_target = os.path.basename(str(target_db).strip())
        success = dem_db_manager.delete_database(safe_target)
        if success:
            return {
                "status": "success",
                "message": f"Đã xóa file database '{safe_target}' thành công.",
            }
        return JSONResponse({"error": f"Không tìm thấy file database '{safe_target}' để xóa."}, status_code=404)
    except Exception as e:
        print(f"[dem delete_db_api] Error: {e}")
        return JSONResponse({"error": "Lỗi xóa database."}, status_code=500)


@dem_router.get("/api/db/download/{filename}")
@dem_router.get("/autofd/api/db/download/{filename}")
async def download_db_api(filename: str):
    safe_fn = os.path.basename(filename)
    if not safe_fn.endswith(".db"):
        return JSONResponse({"error": "Tên file database không hợp lệ."}, status_code=400)
    full_path = os.path.join(dem_db_manager.DB_DIR, safe_fn)
    if not os.path.exists(full_path):
        return JSONResponse({"error": "Không tìm thấy file database."}, status_code=404)
    return FileResponse(full_path, filename=safe_fn, media_type="application/octet-stream")


@dem_router.post("/api/process")
@dem_router.post("/autofd/api/process")
async def process_dem_file(request: Request):
    content_length = request.headers.get("content-length")
    if content_length and content_length.isdigit() and int(content_length) > MAX_DEM_UPLOAD_BYTES:
        return JSONResponse({"error": "File tải lên vượt quá giới hạn 100MB!"}, status_code=413)

    raw_body = await request.body()
    if len(raw_body) > MAX_DEM_UPLOAD_BYTES:
        return JSONResponse({"error": "File tải lên vượt quá giới hạn 100MB!"}, status_code=413)

    fields, file_bytes, orig_filename = _parse_multipart_request(
        request.headers.get("content-type", ""), raw_body
    )
    if not file_bytes or not orig_filename:
        return JSONResponse({"error": "Không tìm thấy file tải lên."}, status_code=400)

    warehouse = fields.get("warehouse", "vndl").lower()
    action = fields.get("action", "all")
    overwrite = fields.get("overwrite", "false").lower() == "true"
    year_digits = fields.get("year_digits", "4")
    use_4_digit = year_digits == "4"
    db_month = fields.get("db_month", "auto").strip()

    safe_name = _safe_filename(orig_filename)
    temp_path = os.path.join(TEMP_DIR, f"{int(time.time() * 1000)}_{safe_name}")
    with open(temp_path, "wb") as f:
        f.write(file_bytes)

    log_queue: queue.Queue = queue.Queue()
    done_event = threading.Event()

    def worker():
        tid = threading.get_ident()
        capture = RealtimeStreamCapture(log_queue, tid, sys.__stdout__)
        with _PROCESS_LOCK:
            try:
                with contextlib.redirect_stdout(capture), contextlib.redirect_stderr(capture):
                    print(f"🚀 Bắt đầu phiên xử lý: {orig_filename}")
                    wh_display = (
                        "Data Suite (Trích xuất 21 cột)"
                        if warehouse == "data_suite"
                        else ("Kho VNDL (Miền Nam)" if warehouse == "vndl" else "Kho VNDB (Miền Bắc)")
                    )
                    print(f"📌 Mục tiêu: {wh_display}")

                    target_db_path = None
                    if db_month and db_month != "auto":
                        target_db_path = dem_db_manager.get_db_path(db_month)
                        print(f"📅 Tháng chỉ định: {db_month} -> Database/{os.path.basename(target_db_path)}")
                    else:
                        print("🔍 Chế độ Database: Tự động nhận diện tháng từ dữ liệu file...")

                    mode_str = "Ghi đè (Overwrite / Làm mới bảng)" if overwrite else "Ghi tiếp nối (Append / Chống trùng)"
                    print(f"⚙️ Tùy chọn tác vụ: {action} | Chế độ: {mode_str}")
                    print("-" * 55)

                    if warehouse == "data_suite":
                        print("📊 Đang đọc file và trích xuất 21 cột cho Data Suite...")
                        upload_data_suite.process_data_suite(temp_path, overwrite=overwrite, db_path=target_db_path)
                    elif warehouse == "vndb":
                        excel_data = vndb_dem.read_excel_data(temp_path)
                        detected_wh = vndb_dem.detect_file_warehouse(excel_data)
                        if detected_wh == "VNDL":
                            print("❌ LỖI BẢO VỆ DỮ LIỆU: Cột 'WHS' trong file Excel là kho VNDL!")
                            print("   👉 File này chỉ được phép upload lên các bảng của kho VNDL ('vndl_dem_after', 'vndl_missing_after').")
                            print("   👉 Thao tác ghi lên kho VNDB đã bị hủy để tránh làm sai lệch dữ liệu.")
                            raise ValueError("File Excel thuộc kho VNDL, không thể nạp vào kho VNDB!")
                        elif detected_wh == "VNDB":
                            print("✅ Xác thực hợp lệ: Cột 'WHS' xác nhận dữ liệu thuộc đúng kho VNDB.")

                        if action in ["dem-after", "all"]:
                            vndb_dem.process_dem_after(
                                src_values=excel_data,
                                use_4_digit_year=use_4_digit,
                                overwrite=overwrite,
                                db_path=target_db_path,
                            )
                        if action in ["missing-after", "all"]:
                            vndb_dem.process_missing_after(
                                src_values=excel_data,
                                use_4_digit_year=use_4_digit,
                                overwrite=overwrite,
                                db_path=target_db_path,
                            )
                    else:
                        excel_data = vndl_dem.read_excel_data(temp_path)
                        detected_wh = vndl_dem.detect_file_warehouse(excel_data)
                        if detected_wh == "VNDB":
                            print("❌ LỖI BẢO VỆ DỮ LIỆU: Cột 'WHS' trong file Excel này là kho VNDB!")
                            print("   👉 File này chỉ được phép upload lên 2 bảng của kho VNDB ('vndb_dem_after', 'vndb_missing_after').")
                            print("   👉 Thao tác ghi lên kho VNDL đã bị hủy để tránh làm sai lệch dữ liệu.")
                            raise ValueError("File Excel thuộc kho VNDB, không thể nạp vào kho VNDL!")
                        elif detected_wh == "VNDL":
                            print("✅ Xác thực hợp lệ: Cột 'WHS' xác nhận dữ liệu thuộc đúng kho VNDL.")

                        if action in ["dem-after", "all"]:
                            vndl_dem.process_dem_after(
                                src_values=excel_data,
                                use_4_digit_year=use_4_digit,
                                overwrite=overwrite,
                                db_path=target_db_path,
                            )
                        if action in ["missing-after", "all"]:
                            vndl_dem.process_missing_after(
                                src_values=excel_data,
                                use_4_digit_year=use_4_digit,
                                overwrite=overwrite,
                                db_path=target_db_path,
                            )

                    print("-" * 55)
                    print("🎉 TẤT CẢ TÁC VỤ ĐÃ HOÀN TẤT THÀNH CÔNG VÀO DATABASE SQLITE!")
            except Exception as e:
                capture.write(f"❌ Đã xảy ra lỗi trong quá trình xử lý: {str(e)}\n")
            finally:
                capture.flush()
                try:
                    if os.path.exists(temp_path):
                        os.remove(temp_path)
                except Exception:
                    pass
                done_event.set()

    t = threading.Thread(target=worker, daemon=True)
    t.start()

    async def generate_events():
        while not done_event.is_set() or not log_queue.empty():
            sent = False
            while not log_queue.empty():
                try:
                    msg = log_queue.get_nowait()
                    yield f"data: {msg}\n\n"
                    sent = True
                except queue.Empty:
                    break
            if not sent:
                yield ": keep-alive\n\n"
                await asyncio.sleep(0.2)
        yield "data: [DONE]\n\n"

    return StreamingResponse(generate_events(), media_type="text/event-stream")
