import io
import os
import re
import time
import sqlite3
import pandas as pd
import openpyxl
from typing import List, Any, Optional
from fastapi.responses import StreamingResponse, JSONResponse
from pydantic import BaseModel
from config.settings import PROJECT_ROOT, RETURN_INBOUND_DB_PATH, clean_code_str


class ExportPayload(BaseModel):
    title: str = "Report"
    columns: List[str]
    rows: List[List[Any]]


def query_intransit_db(warehouse: str = "VNDL", limit: int = 1500, status: Optional[str] = None):
    """Truy vấn dữ liệu In-Transit từ CSDL SQLite Return_Inbound.db."""
    db_paths = [
        p for p in [
            RETURN_INBOUND_DB_PATH,
            r"C:\NHAN\Databases\Return_Inbound.db",
            os.path.join(os.path.dirname(os.path.dirname(PROJECT_ROOT)), "Databases", "Return_Inbound.db"),
        ] if p
    ]
    target_db = None
    for p in db_paths:
        if os.path.exists(p):
            target_db = p
            break

    if not target_db:
        return {"status": "error", "message": "Không tìm thấy cơ sở dữ liệu Return_Inbound.db trên hệ thống"}

    wh_code = warehouse.strip().upper()
    conn = None
    try:
        conn = sqlite3.connect(target_db)
        c = conn.cursor()

        if status:
            c.execute(
                "SELECT tracking_number, sku, return_qty, box_id, status FROM return_inbound_orders WHERE whs_id = ? AND status = ? ORDER BY id DESC LIMIT ?",
                (wh_code, status, limit)
            )
            rows = c.fetchall()
        else:
            c.execute(
                "SELECT tracking_number, sku, return_qty, box_id, status FROM return_inbound_orders WHERE whs_id = ? AND status IN ('Pending', 'Checking', 'Putting') ORDER BY id DESC LIMIT ?",
                (wh_code, limit)
            )
            rows = c.fetchall()
            if len(rows) < 20:
                c.execute(
                    "SELECT tracking_number, sku, return_qty, box_id, status FROM return_inbound_orders WHERE whs_id = ? ORDER BY id DESC LIMIT ?",
                    (wh_code, limit)
                )
                rows = c.fetchall()
    except Exception as e:
        return {"status": "error", "message": f"Lỗi truy vấn CSDL: {e}"}
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass

    try:
        orders = {}
        total_skus = 0
        for r in rows:
            tracking, sku, qty, box, st = r
            if not tracking or not sku:
                continue
            tracking = str(tracking).strip()
            sku = str(sku).strip().upper()
            try:
                qty_val = max(1, int(float(qty))) if qty else 1
            except Exception:
                qty_val = 1

            if tracking not in orders:
                orders[tracking] = {"asn": "", "items": [], "status": st or "In-Transit"}
            existing_it = next((x for x in orders[tracking]["items"] if x["sku"] == sku), None)
            if existing_it:
                existing_it["returnQty"] += qty_val
            else:
                orders[tracking]["items"].append({"sku": sku, "returnQty": qty_val})
            total_skus += qty_val

        return {
            "status": "ok",
            "warehouse": wh_code,
            "total_orders": len(orders),
            "total_skus": total_skus,
            "orders": orders
        }
    except Exception as e:
        return JSONResponse({"status": "error", "message": f"Lỗi truy vấn database: {str(e)}"}, status_code=500)


def parse_in_transit_excel(content: bytes, filename: str):
    """Đọc file Excel In-Transit với bộ nhận diện cột thông minh, xử lý Merged Cells (ffill) và cộng dồn chuẩn FDv2."""
    try:
        df_raw = pd.read_excel(io.BytesIO(content), header=None)

        # 1. Tìm dòng tiêu đề (Header row) trong 7 dòng đầu tiên
        header_row_idx = 0
        best_match_count = 0
        for r in range(min(7, len(df_raw))):
            row_str = " ".join([str(v).lower().strip() for v in df_raw.iloc[r].dropna()])
            matches = 0
            if any(k in row_str for k in ["tracking", "vận đơn", "van don", "lm", "mã đơn", "order_sn", "sheet_id"]):
                matches += 1
            if any(k in row_str for k in ["sku", "mã sản phẩm", "mã hàng", "item_sku", "product"]):
                matches += 1
            if any(k in row_str for k in ["qty", "số lượng", "quantity", "return_qty", "sl"]):
                matches += 1
            if matches > best_match_count:
                best_match_count = matches
                header_row_idx = r

        df = df_raw.iloc[header_row_idx + 1:].copy()
        df.columns = [str(c).strip() for c in df_raw.iloc[header_row_idx]]

        # 2. Nhận diện các cột thông minh (loại trừ 100% cột giá tiền)
        PRICE_KEYWORDS = [
            "price", "giá", "gia", "đơn giá", "don gia", "cost", "tiền", "tien",
            "amount", "total", "fee", "phí", "phi", "discount", "chiết khấu",
            "chiet khau", "trợ giá", "tro gia", "rebate", "voucher", "thành tiền",
            "thanh tien", "tổng tiền", "tong tien", "doanh thu", "subtotal"
        ]

        def is_price_col(name: str) -> bool:
            nl = str(name).lower().strip()
            return any(p in nl for p in PRICE_KEYWORDS)

        col_tracking = None
        col_asn = None
        col_return_tn = None
        col_sku = None
        col_qty = None
        col_name = None
        upc_cols = []
        col_item_id = None
        col_model_id = None

        for col in df.columns:
            cname = str(col).lower().strip()
            if not col_asn and any(k in cname for k in ["return asn", "asn", "inbound_id", "inbound id"]):
                col_asn = col
            if not col_return_tn and cname in ("return tn", "return_tn"):
                col_return_tn = col
            if not col_tracking and any(k in cname for k in ["lm tracking", "tracking", "mã vận đơn", "vận đơn", "sheet_id", "waybill", "awb"]):
                col_tracking = col
            if not col_qty and not is_price_col(cname) and any(k in cname for k in ["return qty", "return_qty", "expected_qty", "expect_qty", "qty", "số lượng", "quantity", "so luong", "sl hoàn", "sl trả"]):
                col_qty = col
            if not col_name and any(k in cname for k in ["sku name", "sku_name", "item_name", "item name", "product_name", "product name", "tên sản phẩm", "tên hàng", "tên hàng hóa", "tên sku"]):
                col_name = col
            if any(k in cname for k in ["upc", "barcode", "mã vạch"]):
                upc_cols.append(col)
            if not col_item_id and any(k in cname for k in ["item id", "item_id", "id sản phẩm", "itemid"]):
                col_item_id = col
            if not col_model_id and any(k in cname for k in ["model id", "model_id", "variation id", "variation_id", "id phân loại", "modelid"]):
                col_model_id = col

        for col in df.columns:
            cname = str(col).lower().strip()
            if is_price_col(cname) or any(x in cname for x in ["name", "tên", "type", "loại", "quality", "chất lượng"]):
                continue
            if cname == "sku" or any(k in cname for k in [
                "sku_id", "sku id", "skuid", "item_sku", "item sku",
                "variation_sku", "variation sku", "shopee sku", "shopee_sku",
                "item_model_id", "item model id", "mã sku", "product_sku", "product sku"
            ]):
                col_sku = col
                break

        sku_item_model_regex = re.compile(r"^\d{6,}_\d{6,}$")
        if not col_sku:
            for col in df.columns:
                if is_price_col(str(col)):
                    continue
                sample_vals = df[col].dropna().astype(str).str.strip().head(50).tolist()
                matched_cnt = sum(1 for v in sample_vals if sku_item_model_regex.match(v))
                if matched_cnt > 0:
                    col_sku = col
                    break

        if col_tracking is None:
            col_tracking = df.columns[15] if len(df.columns) > 15 else df.columns[0]
        if col_sku is None and not (col_item_id and col_model_id):
            for idx in (32, 33, 34, 31, 30, 35, 28, 25, 1):
                if idx < len(df.columns) and not is_price_col(str(df.columns[idx])):
                    col_sku = df.columns[idx]
                    break
        if col_qty is None:
            if len(df.columns) > 41:
                col_qty = df.columns[41]
            elif len(df.columns) > 2:
                col_qty = df.columns[2]
        if col_name is None and len(df.columns) > 33:
            col_name = df.columns[33]

        for c_idx in (38, 39, 40):
            if c_idx < len(df.columns) and df.columns[c_idx] not in upc_cols:
                upc_cols.append(df.columns[c_idx])

        # 3. Xử lý Merged Cells (ffill cho mã vận đơn để bảo toàn mọi món trong đơn Combo)
        tracking_s = df[col_tracking].apply(clean_code_str).replace("", None).ffill()
        asn_s = df[col_asn].apply(clean_code_str).replace("", None).ffill() if col_asn else pd.Series([None] * len(df), index=df.index)
        rtn_s = df[col_return_tn].apply(clean_code_str).replace("", None).ffill() if col_return_tn else pd.Series([None] * len(df), index=df.index)

        if col_item_id and col_model_id and (col_sku is None or col_sku in (col_item_id, col_model_id)):
            item_vals = df[col_item_id].apply(clean_code_str)
            model_vals = df[col_model_id].apply(clean_code_str)
            sku_s = item_vals.combine(model_vals, lambda itm, mdl: f"{itm}_{mdl}" if itm and mdl else (itm or mdl))
        elif col_sku is not None:
            sku_s = df[col_sku].apply(clean_code_str)
        else:
            sku_s = pd.Series([""] * len(df), index=df.index)

        name_s = df[col_name].astype(str).str.strip().replace(["nan", "None", "NaN", "null"], "") if col_name else pd.Series([""] * len(df), index=df.index)
        qty_s = pd.to_numeric(df[col_qty], errors="coerce").fillna(1).astype(int) if col_qty else pd.Series([1] * len(df), index=df.index)

        upc_map = {}
        alias_map = {}
        agg = {}
        asn_by_trk = {}

        for idx_row in df.index:
            trk = tracking_s.loc[idx_row]
            asn_val = asn_s.loc[idx_row]
            rtn_val = rtn_s.loc[idx_row]
            if not trk and asn_val:
                trk = asn_val
            if not trk:
                continue

            if asn_val:
                asn_by_trk[trk] = asn_val
                if asn_val != trk:
                    alias_map[asn_val] = trk
                    alias_map[asn_val.upper()] = trk
            if rtn_val and rtn_val != trk:
                alias_map[rtn_val] = trk
                alias_map[rtn_val.upper()] = trk
            alias_map[trk.upper()] = trk

            sku = sku_s.loc[idx_row]
            if not sku or sku.lower() in ("nan", "none", "null", "item sku", "sku", "mã sku", "sku id"):
                continue

            item_name = name_s.loc[idx_row]
            ret_qty = max(1, int(qty_s.loc[idx_row]))

            row_barcodes = []
            if "_" in sku:
                parts = [p.strip() for p in sku.split("_") if p.strip()]
                row_barcodes.extend(parts)

            for uc in upc_cols:
                raw_bc = clean_code_str(df.loc[idx_row, uc]) if uc in df.columns else ""
                if raw_bc:
                    for part in raw_bc.replace(";", ",").split(","):
                        p = clean_code_str(part)
                        if p:
                            upc_map[p] = sku
                            upc_map[p.upper()] = sku
                            if p not in row_barcodes:
                                row_barcodes.append(p)

            key = (trk, sku)
            if key not in agg:
                agg[key] = {
                    "item_name": item_name,
                    "return_qty": ret_qty,
                    "barcodes": row_barcodes,
                }
            else:
                agg[key]["return_qty"] += ret_qty
                if not agg[key]["item_name"] and item_name:
                    agg[key]["item_name"] = item_name
                for bc in row_barcodes:
                    if bc not in agg[key]["barcodes"]:
                        agg[key]["barcodes"].append(bc)

        expected = {}
        order_list = []
        for (t, s), info in agg.items():
            expected.setdefault(t, []).append({
                "sku": s,
                "sku_name": info["item_name"],
                "item_name": info["item_name"],
                "return_qty": info["return_qty"],
                "returnQty": info["return_qty"],
                "expected_qty": info["return_qty"],
                "barcodes": info["barcodes"],
                "asn": asn_by_trk.get(t, ""),
            })
            order_list.append({
                "tracking": t,
                "asn": asn_by_trk.get(t, ""),
                "sku": s,
                "sku_name": info["item_name"],
                "return_qty": info["return_qty"],
                "barcodes": info["barcodes"],
            })

        return {
            "status": "ok",
            "success": True,
            "filename": filename,
            "total_orders": len(expected),
            "total_skus": sum(sum(x["return_qty"] for x in v) for v in expected.values()),
            "order_list": order_list,
            "expected_data": expected,
            "orders": expected,
            "upc_map": upc_map,
            "alias_map": alias_map,
        }
    except Exception as e:
        return JSONResponse({"status": "error", "success": False, "message": f"Lỗi đọc file Excel: {str(e)}"}, status_code=400)


def _sanitize_excel_cell(val: Any) -> Any:
    """Chống Excel Formula Injection (CSV/XLSX Injection) khi chuỗi bắt đầu bằng =, +, -, @."""
    if isinstance(val, str) and val and val[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{val}"
    return val


def build_export_excel(payload: ExportPayload):
    """Xuất danh sách đơn hàng sang file Excel định dạng đẹp."""
    wb = openpyxl.Workbook()
    ws = wb.active
    safe_title = re.sub(r'[\\/*?:\[\]\r\n"]+', "_", payload.title or "Report").strip() or "Report"
    ws.title = safe_title[:30]

    ws.append([_sanitize_excel_cell(c) for c in payload.columns])
    for col_idx in range(1, len(payload.columns) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.font = openpyxl.styles.Font(bold=True, color="FFFFFF")
        cell.fill = openpyxl.styles.PatternFill(start_color="EA580C", end_color="EA580C", fill_type="solid")
        cell.alignment = openpyxl.styles.Alignment(horizontal="center", vertical="center")

    for row in payload.rows:
        ws.append([_sanitize_excel_cell(v) for v in row])

    for col in ws.columns:
        col_letter = openpyxl.utils.get_column_letter(col[0].column)
        ws.column_dimensions[col_letter].width = 24
        for cell in col:
            cell.number_format = '@'

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)

    safe_file_prefix = re.sub(r"[^A-Za-z0-9_\-]+", "_", safe_title)[:40] or "Report"
    filename = f"{safe_file_prefix}_{time.strftime('%Y%m%d_%H%M%S')}.xlsx"
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


def build_template_excel():
    """Tải file template Excel chuẩn gồm 4 cột Tracking, SKU ID, Return Qty, Box ID."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Template_InTransit"
    headers = ["Tracking Number", "SKU ID", "Return Qty", "Box ID"]
    ws.append(headers)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.font = openpyxl.styles.Font(bold=True, color="FFFFFF")
        cell.fill = openpyxl.styles.PatternFill(start_color="EA580C", end_color="EA580C", fill_type="solid")

    samples = [
        ("SPXVN060214367095", "26026184102_157680281362", 1, ""),
        ("SPXVN060214367096", "26026184102_157680281363", 2, ""),
    ]
    for row in samples:
        ws.append(list(row))

    for col in ['A', 'B', 'C', 'D']:
        ws.column_dimensions[col].number_format = '@'
        ws.column_dimensions[col].width = 26

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="Template_InTransit_AutoFD.xlsx"'}
    )

