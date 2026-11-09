"""
app.py
======
Flask backend server cung cấp giao diện Web React.js cho hệ thống tự động hóa kho VNDL & VNDB.
Hỗ trợ:
- Upload file Excel (.xlsx)
- Chọn kho VNDL hoặc VNDB
- Chọn tác vụ (Dem After, Missing After, All)
- Tùy chọn Ghi tiếp nối (Append) hoặc Ghi đè (Overwrite)
- Streaming log thời gian thực về giao diện React qua Server-Sent Events (SSE)
"""

import os
import sys
import queue
import threading
import time
import contextlib
import webbrowser
from flask import Flask, render_template, request, Response, jsonify, send_from_directory
from werkzeug.utils import secure_filename

# Import module xử lý của 2 kho, Data Suite và Quản lý Database SQLite
import vndl_dem
import vndb_dem
import upload_data_suite
import db_manager
import io
import pandas as pd

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 100 * 1024 * 1024  # Cho phép upload file tối đa 100MB

TEMP_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "temp_uploads")
os.makedirs(TEMP_DIR, exist_ok=True)


class RealtimeStreamCapture:
    """Bắt và đẩy trực tiếp output từ stdout/stderr vào queue cho SSE."""
    def __init__(self, log_queue):
        self.log_queue = log_queue
        self.buffer = ""

    def write(self, s):
        if not s:
            return
        self.buffer += s
        while "\n" in self.buffer:
            line, self.buffer = self.buffer.split("\n", 1)
            line = line.strip("\r")
            if line:
                self.log_queue.put(line)

    def flush(self):
        if self.buffer.strip():
            self.log_queue.put(self.buffer.strip("\r"))
            self.buffer = ""


@app.route("/")
def index():
    """Hiển thị trang giao diện React.js."""
    return render_template("index.html")


@app.route("/api/config", methods=["GET"])
def get_config():
    """Trả về thông tin cấu hình và cơ sở dữ liệu SQLite mục tiêu."""
    return jsonify({
        "db_filename": f"Database/{db_manager.DB_FILENAME}",
        "vndl": {
            "name": "Kho VNDL (Miền Nam)",
            "tables": ["vndl_dem_after", "vndl_missing_after"],
            "table_names": {
                "vndl_dem_after": "VNDL Damage After",
                "vndl_missing_after": "VNDL Missing After"
            }
        },
        "vndb": {
            "name": "Kho VNDB (Miền Bắc)",
            "tables": ["vndb_dem_after", "vndb_missing_after"],
            "table_names": {
                "vndb_dem_after": "VNDB Damage After",
                "vndb_missing_after": "VNDB Missing After"
            }
        },
        "data_suite": {
            "name": "Data Suite (Trích xuất 21 cột)",
            "tables": ["data_suite"],
            "table_names": {
                "data_suite": "Data Suite (21 Cột Chuẩn)"
            }
        }
    })


@app.route("/api/db/list", methods=["GET"])
def list_databases_api():
    """Trả về danh sách tất cả các file database theo tháng trong thư mục Database/."""
    try:
        db_list = db_manager.list_available_databases()
        current_fn = db_manager.get_db_filename_for_month()
        return jsonify({
            "databases": db_list,
            "current_month": db_manager.normalize_month_key().replace("_", "-"),
            "current_db": current_fn
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/db/stats", methods=["GET"])
def get_db_stats_api():
    """Trả về thống kê số dòng từng bảng và kích thước file database SQLite (hỗ trợ chọn file theo tháng)."""
    try:
        target_db = request.args.get("db")
        stats = db_manager.get_db_stats(target_db)
        return jsonify(stats)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/db/export/<table_name>", methods=["GET"])
def export_table_api(table_name):
    """Xuất một bảng SQLite ra file Excel (.xlsx) để tải về máy."""
    try:
        target_db = request.args.get("db")
        df = db_manager.export_table_to_dataframe(table_name, db_path=target_db)
        output = io.BytesIO()
        with pd.ExcelWriter(output, engine="openpyxl") as writer:
            df.to_excel(writer, index=False, sheet_name=table_name[:31])
        output.seek(0)
        
        real_path = db_manager.get_db_path(target_db)
        db_tag = os.path.splitext(os.path.basename(real_path))[0]
        return Response(
            output.getvalue(),
            mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f"attachment; filename={table_name}_{db_tag}_{int(time.time())}.xlsx"}
        )
    except Exception as e:
        return jsonify({"error": f"Lỗi xuất bảng {table_name}: {str(e)}"}), 500


@app.route("/api/db/data/<table_name>", methods=["GET"])
def get_table_data_api(table_name):
    """Lấy dữ liệu bảng SQLite hỗ trợ phân trang, tìm kiếm và lọc theo ngày để hiển thị trực tiếp lên UI."""
    try:
        page = int(request.args.get("page", 1))
        limit = int(request.args.get("limit", 50))
        search = request.args.get("search", "")
        date_filter = request.args.get("date", "")
        target_db = request.args.get("db")
        data = db_manager.get_table_data(
            table_name,
            page=page,
            limit=limit,
            search=search,
            date_filter=date_filter,
            db_path=target_db
        )
        return jsonify(data)
    except Exception as e:
        return jsonify({"error": f"Lỗi đọc dữ liệu bảng {table_name}: {str(e)}"}), 500


@app.route("/api/db/update_carton", methods=["POST"])
def update_carton_api():
    """Cập nhật giá trị cột Carton cho bản ghi cụ thể theo ID."""
    try:
        data = request.get_json() or {}
        table_name = data.get("table")
        row_id = data.get("id")
        carton = data.get("carton", "")
        target_db = data.get("db")
        if not table_name or row_id is None:
            return jsonify({"error": "Thiếu tham số table hoặc id."}), 400
        success = db_manager.update_carton_value(table_name, int(row_id), str(carton).strip(), db_path=target_db)
        return jsonify({"success": success})
    except Exception as e:
        return jsonify({"error": f"Lỗi cập nhật Carton: {str(e)}"}), 500


@app.route("/api/db/reset", methods=["POST"])
def reset_db_api():
    """Xóa toàn bộ dữ liệu trong tất cả các bảng và reset SQLite Database."""
    try:
        data = request.get_json() if request.is_json else {}
        target_db = (data or {}).get("db") or request.args.get("db")
        deleted_counts = db_manager.reset_database(target_db)
        real_path = db_manager.get_db_path(target_db)
        return jsonify({
            "status": "success",
            "message": f"Đã reset database '{os.path.basename(real_path)}' và xóa toàn bộ dữ liệu thành công.",
            "deleted_counts": deleted_counts,
            "db_filename": os.path.basename(real_path)
        })
    except Exception as e:
        return jsonify({"error": f"Lỗi reset database: {str(e)}"}), 500


@app.route("/api/db/create", methods=["POST"])
def create_db_api():
    """Tạo mới một file database SQLite cho tháng chỉ định."""
    try:
        data = request.get_json() if request.is_json else {}
        month_val = (data or {}).get("month") or request.form.get("month")
        if not month_val:
            return jsonify({"error": "Vui lòng cung cấp tháng cần tạo (ví dụ: '2026-12')."}), 400
        res = db_manager.create_database_for_month(month_val)
        return jsonify({
            "status": "success",
            "message": f"Đã khởi tạo database '{res['filename']}' thành công.",
            "data": res
        })
    except Exception as e:
        return jsonify({"error": f"Lỗi tạo database: {str(e)}"}), 500


@app.route("/api/db/vacuum", methods=["POST"])
def vacuum_db_api():
    """Tối ưu hóa dung lượng (VACUUM) cho database chỉ định."""
    try:
        data = request.get_json() if request.is_json else {}
        target_db = (data or {}).get("db") or (data or {}).get("db_name") or (data or {}).get("filename") or request.args.get("db")
        res = db_manager.vacuum_database(target_db)
        return jsonify({
            "status": "success",
            "message": f"Đã tối ưu hóa database '{res['filename']}' thành công.",
            "data": res
        })
    except Exception as e:
        return jsonify({"error": f"Lỗi tối ưu hóa database: {str(e)}"}), 500


@app.route("/api/db/delete", methods=["POST"])
def delete_db_api():
    """Xóa file database SQLite khỏi đĩa."""
    try:
        data = request.get_json() if request.is_json else {}
        target_db = (data or {}).get("db") or (data or {}).get("db_name") or (data or {}).get("filename") or request.args.get("db")
        if not target_db:
            return jsonify({"error": "Vui lòng chỉ định tên file database cần xóa."}), 400
        success = db_manager.delete_database(target_db)
        if success:
            return jsonify({
                "status": "success",
                "message": f"Đã xóa file database '{target_db}' thành công."
            })
        else:
            return jsonify({"error": f"Không tìm thấy file database '{target_db}' để xóa."}), 404
    except Exception as e:
        return jsonify({"error": f"Lỗi xóa database: {str(e)}"}), 500


@app.route("/api/db/download/<path:filename>", methods=["GET"])
def download_db_api(filename):
    """Tải trực tiếp file .db về máy tính."""
    try:
        safe_fn = os.path.basename(filename)
        return send_from_directory(db_manager.DB_DIR, safe_fn, as_attachment=True)
    except Exception as e:
        return jsonify({"error": f"Lỗi tải file {filename}: {str(e)}"}), 500


@app.route("/api/process", methods=["POST"])
def process_file():
    """Nhận file Excel và tham số, xử lý và stream logs qua SSE (lưu trực tiếp vào SQLite theo tháng)."""
    if "file" not in request.files:
        return jsonify({"error": "Không tìm thấy file tải lên."}), 400

    file = request.files["file"]
    if file.filename == "":
        return jsonify({"error": "Tên file không hợp lệ."}), 400

    warehouse = request.form.get("warehouse", "vndl").lower()
    action = request.form.get("action", "all")
    overwrite_str = request.form.get("overwrite", "false")
    overwrite = overwrite_str.lower() == "true"
    year_digits = request.form.get("year_digits", "4")
    use_4_digit = (year_digits == "4")
    db_month = request.form.get("db_month", "auto").strip()

    # Lưu file tạm thời
    safe_name = secure_filename(file.filename) or f"upload_{int(time.time())}.xlsx"
    temp_path = os.path.join(TEMP_DIR, f"{int(time.time())}_{safe_name}")
    file.save(temp_path)

    log_queue = queue.Queue()
    done_event = threading.Event()

    def worker():
        capture = RealtimeStreamCapture(log_queue)
        try:
            with contextlib.redirect_stdout(capture), contextlib.redirect_stderr(capture):
                print(f"🚀 Bắt đầu phiên xử lý: {file.filename}")
                wh_display = "Data Suite (Trích xuất 21 cột)" if warehouse == "data_suite" else ("Kho VNDL (Miền Nam)" if warehouse == "vndl" else "Kho VNDB (Miền Bắc)")
                print(f"📌 Mục tiêu: {wh_display}")

                # Xác định database tháng mục tiêu
                target_db_path = None
                if db_month and db_month != "auto":
                    target_db_path = db_manager.get_db_path(db_month)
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

                    # Kiểm tra bảo vệ dữ liệu theo cột WHS
                    detected_wh = vndb_dem.detect_file_warehouse(excel_data)
                    if detected_wh == "VNDL":
                        print("❌ LỖI BẢO VỆ DỮ LIỆU: Cột 'WHS' trong file Excel là kho VNDL!")
                        print("   👉 File này chỉ được phép upload lên các bảng của kho VNDL ('vndl_dem_after', 'vndl_missing_after').")
                        print("   👉 Thao tác ghi lên kho VNDB đã bị hủy để tránh làm sai lệch dữ liệu.")
                        raise ValueError("File Excel thuộc kho VNDL, không thể nạp vào kho VNDB!")
                    elif detected_wh == "VNDB":
                        print("✅ Xác thực hợp lệ: Cột 'WHS' xác nhận dữ liệu thuộc đúng kho VNDB.")

                    if action in ["dem-after", "all"]:
                        vndb_dem.process_dem_after(src_values=excel_data, use_4_digit_year=use_4_digit, overwrite=overwrite, db_path=target_db_path)
                    if action in ["missing-after", "all"]:
                        vndb_dem.process_missing_after(src_values=excel_data, use_4_digit_year=use_4_digit, overwrite=overwrite, db_path=target_db_path)
                else:
                    excel_data = vndl_dem.read_excel_data(temp_path)

                    # Kiểm tra bảo vệ dữ liệu theo cột WHS
                    detected_wh = vndl_dem.detect_file_warehouse(excel_data)
                    if detected_wh == "VNDB":
                        print("❌ LỖI BẢO VỆ DỮ LIỆU: Cột 'WHS' trong file Excel này là kho VNDB!")
                        print("   👉 File này chỉ được phép upload lên 2 bảng của kho VNDB ('vndb_dem_after', 'vndb_missing_after').")
                        print("   👉 Thao tác ghi lên kho VNDL đã bị hủy để tránh làm sai lệch dữ liệu.")
                        raise ValueError("File Excel thuộc kho VNDB, không thể nạp vào kho VNDL!")
                    elif detected_wh == "VNDL":
                        print("✅ Xác thực hợp lệ: Cột 'WHS' xác nhận dữ liệu thuộc đúng kho VNDL.")

                    if action in ["dem-after", "all"]:
                        vndl_dem.process_dem_after(src_values=excel_data, use_4_digit_year=use_4_digit, overwrite=overwrite, db_path=target_db_path)
                    if action in ["missing-after", "all"]:
                        vndl_dem.process_missing_after(src_values=excel_data, use_4_digit_year=use_4_digit, overwrite=overwrite, db_path=target_db_path)

                print("-" * 55)
                print("🎉 TẤT CẢ TÁC VỤ ĐÃ HOÀN TẤT THÀNH CÔNG VÀO DATABASE SQLITE!")
        except Exception as e:
            capture.write(f"❌ Đã xảy ra lỗi trong quá trình xử lý: {str(e)}\n")
        finally:
            capture.flush()
            # Dọn dẹp file tạm
            try:
                if os.path.exists(temp_path):
                    os.remove(temp_path)
            except Exception:
                pass
            done_event.set()

    # Chạy worker trong background thread
    t = threading.Thread(target=worker, daemon=True)
    t.start()

    def generate_events():
        while not done_event.is_set() or not log_queue.empty():
            try:
                msg = log_queue.get(timeout=0.3)
                # Format SSE
                yield f"data: {msg}\n\n"
            except queue.Empty:
                # Gửi heartbeat giữ kết nối
                yield ": keep-alive\n\n"
        yield "data: [DONE]\n\n"

    return Response(generate_events(), mimetype="text/event-stream")


if __name__ == "__main__":
    port = 5000
    print("=" * 60)
    print("  🚀 VNDL & VNDB Warehouse Automation - Web Interface")
    print(f"  🌐 Đang khởi động tại: http://localhost:{port}")
    print("=" * 60)
    app.run(host="0.0.0.0", port=port, debug=False)
