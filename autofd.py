import os
import json
from typing import List, Dict, Any, Optional

from config_utils import (
    CURRENT_DIR,
    STATIC_DIR,
    CONFIG_PATH,
    SKU_BLOCK_PATH,
    detect_carrier,
    parse_cookie_str,
    load_config,
    load_patterns,
    bundle_bookmarklet_js,
)

from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from wms_api_client import WMSApiClient, get_client
from auth_service import (
    BookmarkletLoginRequest,
    BookmarkletTokenRequest,
    verify_bookmarklet_login_service,
    verify_bookmarklet_token_service,
)
from report_service import (
    ExportPayload,
    query_intransit_db,
    parse_in_transit_excel,
    build_export_excel,
    build_template_excel,
)

# Tự động đồng bộ các file trong static/modules/*.js sang static/autofd_bookmarklet.js khi khởi động
bundle_bookmarklet_js()

# =============================================================================
# FASTAPI APP & ROUTES
# =============================================================================
app = FastAPI(title="Auto Fail Delivery", docs_url=None, redoc_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/static/autofd_bookmarklet.js")
@app.get("/autofd/static/autofd_bookmarklet.js")
async def get_bookmarklet_js():
    file_path = bundle_bookmarklet_js()
    if os.path.exists(file_path):
        response = FileResponse(file_path, media_type="application/javascript")
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
        return response
    raise HTTPException(status_code=404, detail="Bookmarklet not found")


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")



@app.get("/preview", response_class=HTMLResponse)
async def serve_preview():
    html_content = """<!DOCTYPE html>
<html lang="vi">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Shopee WMS Simulator (Auto Fail Delivery v4 Preview)</title>
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
    <style>
        * { box-sizing: border-box; }
        body {
            margin: 0;
            padding: 0;
            background: #f1f5f9;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            color: #1e293b;
            min-height: 100vh;
            display: flex;
            flex-direction: column;
        }
        .wms-topbar {
            height: 52px;
            background: #ee4d2d;
            color: #ffffff;
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 0 24px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.12);
        }
        .wms-logo { font-size: 16px; font-weight: 700; display: flex; align-items: center; gap: 10px; }
        .wms-nav { display: flex; gap: 20px; font-size: 13px; font-weight: 600; }
        .wms-container { flex: 1; padding: 24px; display: flex; flex-direction: column; gap: 16px; max-width: 1400px; }
        .wms-card {
            background: #ffffff;
            border-radius: 10px;
            padding: 20px 24px;
            border: 1px solid #e2e8f0;
            box-shadow: 0 1px 3px rgba(0,0,0,0.05);
        }
    </style>
</head>
<body>
    <div class="wms-topbar">
        <div class="wms-logo">
            <i class="fa-solid fa-boxes-packing"></i>
            <span>Shopee WMS — Inbound Return Platform</span>
        </div>
        <div class="wms-nav">
            <span>🏢 Kho VNDL (Default)</span>
            <span>📋 Return Management</span>
            <span>👤 User: nhan.phamtien@shopee.com</span>
        </div>
    </div>
    <div class="wms-container">
        <div class="wms-card">
            <h2 style="margin: 0 0 8px 0; font-size: 17px; color: #0f172a;">Trang Giả Lập Môi Trường Shopee WMS</h2>
            <p style="margin: 0; font-size: 13px; color: #64748b; line-height: 1.5;">
                Cửa sổ nổi <strong>Shopee WMS Smart RPA – v4 (CustomTkinter 2026 Edition)</strong> đang được kích hoạt ở góc phải màn hình.<br>
                Bạn có thể thử kéo thả thanh tiêu đề, chuyển đổi Task (Arriving / QC), bật Fake API (Demo), quét thử mã đơn <code>SPXVN045123456789</code> hoặc barcode <code>8934868175223</code> để kiểm tra giao diện và tính năng.
            </p>
        </div>
    </div>
    <script src="/static/autofd_bookmarklet.js"></script>
</body>
</html>"""
    return HTMLResponse(content=html_content)

@app.get("/", response_class=HTMLResponse)
async def serve_index():
    index_file = os.path.join(CURRENT_DIR, "index.html")
    if os.path.exists(index_file):
        with open(index_file, "r", encoding="utf-8") as f:
            resp = HTMLResponse(content=f.read())
            resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
            resp.headers["Pragma"] = "no-cache"
            resp.headers["Expires"] = "0"
            return resp
    return HTMLResponse("<h1>Auto Fail Delivery - index.html not found</h1>", status_code=404)


@app.get("/landing", response_class=HTMLResponse)
async def serve_landing():
    landing_file = os.path.join(CURRENT_DIR, "landing.html")
    if os.path.exists(landing_file):
        with open(landing_file, "r", encoding="utf-8") as f:
            return HTMLResponse(content=f.read())
    return HTMLResponse("<h1>Landing not found</h1>", status_code=404)


# =============================================================================
# CENTRAL HUB AUTHENTICATION ROUTES
# =============================================================================
@app.post("/api/auth/verify_login")
async def verify_bookmarklet_login(req: BookmarkletLoginRequest):
    return verify_bookmarklet_login_service(req)


@app.post("/api/auth/verify_token")
async def verify_bookmarklet_token(req: BookmarkletTokenRequest):
    return verify_bookmarklet_token_service(req)


# =============================================================================
# SESSION, CONFIG & SKU BLOCKLIST ROUTES
# =============================================================================
@app.get("/api/health")
async def health_check():
    cfg = load_config()
    cookie_present = bool(cfg.get("cookie"))
    patterns = load_patterns()
    return {
        "status": "healthy",
        "module": "Auto Fail Delivery",
        "session_configured": cookie_present,
        "patterns_count": len(patterns),
        "warehouse": cfg.get("warehouse", "VNDL"),
    }


@app.get("/api/session")
async def get_session():
    cfg = load_config()
    cookie_str = cfg.get("cookie", "")
    cookies = parse_cookie_str(cookie_str)
    csrf = cookies.get("csrftoken", "")
    user_display = cookies.get("wms_display_name", "")
    patterns = load_patterns()
    return {
        "has_cookie": bool(cookie_str),
        "warehouse": cfg.get("warehouse", "VNDL"),
        "user": user_display,
        "csrf": csrf[:12] + "..." if csrf else "",
        "patterns": list(patterns.keys()),
    }


class SessionPayload(BaseModel):
    cookie: str
    warehouse: Optional[str] = "VNDL"


@app.post("/api/session")
async def update_session(payload: SessionPayload):
    try:
        data = {
            "cookie": payload.cookie.strip(),
            "warehouse": (payload.warehouse or "VNDL").strip().upper(),
        }
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        return {"status": "ok", "message": "Đã lưu WMS Session thành công!"}
    except Exception as e:
        return JSONResponse({"status": "error", "message": str(e)}, status_code=500)


@app.get("/api/sku_block")
async def get_sku_block():
    if os.path.exists(SKU_BLOCK_PATH):
        try:
            with open(SKU_BLOCK_PATH, "r", encoding="utf-8") as f:
                skus = json.load(f)
                return {"status": "ok", "skus": skus}
        except Exception:
            pass
    return {"status": "ok", "skus": []}


class SkuBlockPayload(BaseModel):
    skus: List[str]


@app.post("/api/sku_block")
async def save_sku_block(payload: SkuBlockPayload):
    try:
        clean_skus = [s.strip() for s in payload.skus if s.strip()]
        with open(SKU_BLOCK_PATH, "w", encoding="utf-8") as f:
            json.dump(clean_skus, f, ensure_ascii=False, indent=2)
        return {"status": "ok", "count": len(clean_skus)}
    except Exception as e:
        return JSONResponse({"status": "error", "message": str(e)}, status_code=500)


# =============================================================================
# IN-TRANSIT PARSER, DATABASE & EXCEL EXPORT ROUTES
# =============================================================================
@app.get("/api/get_intransit_db")
async def get_intransit_db(warehouse: str = "VNDL", limit: int = 1500, status: Optional[str] = None):
    return query_intransit_db(warehouse=warehouse, limit=limit, status=status)


@app.post("/api/parse_in_transit")
@app.post("/autofd/api/parse_in_transit")
async def parse_in_transit(request: Request):
    raw_body = await request.body()
    filename = request.headers.get("x-filename", "in_transit.xlsx")
    content_type = request.headers.get("content-type", "")
    file_bytes = raw_body
    if "multipart/form-data" in content_type and "boundary=" in content_type:
        boundary = content_type.split("boundary=")[-1].split(";")[0].strip().encode("utf-8")
        parts = raw_body.split(b"--" + boundary)
        for part in parts:
            if b"filename=" in part and b"\r\n\r\n" in part:
                header_bytes, body_bytes = part.split(b"\r\n\r\n", 1)
                if body_bytes.endswith(b"\r\n"):
                    body_bytes = body_bytes[:-2]
                file_bytes = body_bytes
                try:
                    header_str = header_bytes.decode("utf-8", errors="ignore")
                    if 'filename="' in header_str:
                        filename = header_str.split('filename="', 1)[1].split('"', 1)[0]
                except Exception:
                    pass
                break
    return parse_in_transit_excel(file_bytes, filename)


@app.post("/api/export_excel")
async def export_excel(payload: ExportPayload):
    return build_export_excel(payload)


@app.get("/api/template")
@app.get("/autofd/api/template")
async def download_template():
    return build_template_excel()


# =============================================================================
# WMS EXECUTION ROUTES (ARRIVING & QC -> JUDGE -> MASS RECEIVE)
# =============================================================================
class ArrivingSinglePayload(BaseModel):
    tracking: str
    wh_code: Optional[str] = "VNDL"
    carrier: Optional[str] = ""
    order_status: Optional[str] = "Good"


@app.post("/api/arriving_single")
async def run_arriving_single(payload: ArrivingSinglePayload):
    carrier = payload.carrier or detect_carrier(payload.tracking)
    client = get_client(payload.wh_code)
    if not client:
        return {
            "status": "ok",
            "retcode": 0,
            "message": "Đã Arrive thành công (Local Test Mode)",
            "carrier": carrier,
            "tracking": payload.tracking,
            "asn": f"RI{payload.wh_code or 'VNDL'}26100199",
            "quality": payload.order_status or "Good",
            "mock": True
        }

    res = client.arriving(payload.tracking, status_type=payload.order_status)
    res["carrier"] = carrier
    res["tracking"] = payload.tracking
    return res


class QcReceiveSinglePayload(BaseModel):
    tracking: str
    sku: Optional[str] = ""
    qty: int = 1
    items: Optional[List[Dict[str, Any]]] = None
    box_id: str
    wh_code: Optional[str] = "VNDL"
    known_asn: Optional[str] = ""


@app.post("/api/qc_receive_single")
async def run_qc_receive_single(payload: QcReceiveSinglePayload):
    tracking = payload.tracking.strip()
    box_id = payload.box_id.strip()
    if not box_id:
        return JSONResponse({"status": "error", "message": "Mã Box ID không được để trống!"}, status_code=400)

    client = get_client(payload.wh_code)
    if not client:
        return {
            "status": "ok",
            "message": f"Hoàn tất QC → Judging → Receive vào Box {box_id} (Local Test OK)",
            "box_id": box_id,
            "detected_wh": payload.wh_code or "VNDL",
            "mock": True
        }

    items = payload.items or ([{"sku": payload.sku.strip(), "qty": payload.qty}] if payload.sku else [])
    if not items:
        return JSONResponse({"status": "error", "message": "Danh sách SKU trống!"}, status_code=400)

    try:
        ok, msg = client.auto_process_order(tracking, items, box_id, known_asn=payload.known_asn or "")
        if ok:
            return {
                "status": "ok",
                "message": f"Hoàn tất QC → Judging → Receive vào Box {box_id} ({msg})",
                "box_id": box_id,
                "detected_wh": client.active_wh,
            }
        return {"status": "error", "message": msg}
    except Exception as e:
        return JSONResponse({"status": "error", "message": str(e)}, status_code=500)


@app.get("/api/fetch_order_skus")
async def api_fetch_order_skus(tracking: str, wh_code: str = "VNDL"):
    client = get_client(wh_code)
    if not client:
        clean_trk = tracking.strip()
        wh = wh_code.strip().upper()
        return {
            "status": "ok",
            "tracking": clean_trk,
            "asn": f"RI{wh}00012345",
            "task_id": "TASK_20261101_01",
            "detected_wh": wh,
            "items": [
                {
                    "sku": "41719877008_253916948277",
                    "sku_name": "Áo Thun Shopee Ops Test (Size L - Đen)",
                    "name": "Áo Thun Shopee Ops Test (Size L - Đen)",
                    "qty": 1,
                    "returnQty": 1,
                    "order_qty": 1,
                    "upcs": ["8934868175223", "41719877008_253916948277"],
                    "image": "https://cf.shopee.vn/file/vn-11134207-7r98o-lm6t2s8jvxr6fa"
                }
            ],
            "mock": True
        }
    asn, task_id, items = client.fetch_order_skus(tracking.strip())
    return {
        "status": "ok",
        "tracking": tracking.strip(),
        "asn": asn,
        "task_id": task_id,
        "detected_wh": client.active_wh,
        "items": items,
    }


# =============================================================================
# SHOPEE WMS MOCK PROCESS ENDPOINTS FOR LOCAL TEST & STANDALONE SIMULATION
# =============================================================================
@app.post("/api/v2/apps/system/user/set_user_setting")
@app.post("/api/apps/system/user/set_user_setting")
async def mock_wms_set_user_setting(request: Request):
    return {"code": 0, "retcode": 0, "message": "success"}


@app.post("/api/apps/process/returninbound/arrival/scan_sheet_id")
async def mock_wms_arrival_scan(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    sheet_id = str(body.get("sheet_id", "SPXVN045123456789")).strip().upper()
    wh = str(body.get("wh_code", "VNDL")).strip().upper()
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "list": [
                {
                    "asn_id": f"RI{wh}26100199",
                    "inbound_id": f"RI{wh}26100199",
                    "return_channel_id": "50021",
                    "outbound_whs_id_list": [wh],
                    "sheet_id": sheet_id
                }
            ]
        }
    }


@app.post("/api/apps/process/returninbound/arrival/create_accept_reject_arrival")
async def mock_wms_arrival_accept(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {"status": 1}}


@app.get("/api/apps/process/returninbound/riqc/scan_sheet_id")
@app.post("/api/apps/process/returninbound/riqc/scan_sheet_id")
async def mock_wms_riqc_scan(request: Request):
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "asn": "RIVNDL26100199",
            "inbound_id": "RIVNDL26100199",
            "order_id": "241029ABCDE123",
            "task_id": "TASK_20261101_01",
            "list": [
                {
                    "asn": "RIVNDL26100199",
                    "inbound_id": "RIVNDL26100199",
                    "order_id": "241029ABCDE123",
                    "task_id": "TASK_20261101_01"
                }
            ]
        }
    }


@app.get("/api/apps/process/returninbound/riasn/search_asn_detail")
async def mock_wms_riasn_detail(request: Request):
    inbound_id = request.query_params.get("inbound_id", "RIVNDL26100199")
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "inbound_id": inbound_id,
            "task_status": 1,
            "order_sn_list": ["241029ABCDE123"]
        }
    }


@app.get("/api/apps/process/returninbound/riqc/search_asn")
async def mock_wms_riqc_search_asn(request: Request):
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "task_id": "TASK_20261101_01",
            "order_sn_list": ["241029ABCDE123"]
        }
    }


@app.get("/api/apps/process/returninbound/riqc/get_qc_work_list")
async def mock_wms_riqc_work_list(request: Request):
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "list": [
                {
                    "sku_id": "41719877008_253916948277",
                    "sku_name": "Áo Thun Shopee Ops Test (Size L - Đen)",
                    "order_qty": 1,
                    "return_qty": 1,
                    "qty": 1,
                    "upc_list": ["8934868175223", "41719877008_253916948277"]
                }
            ]
        }
    }


@app.get("/api/apps/process/returninbound/riqc/get_working_list_summary")
async def mock_wms_riqc_working_summary(request: Request):
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "list": [
                {
                    "sku_id": "41719877008_253916948277",
                    "sku_name": "Áo Thun Shopee Ops Test (Size L - Đen)",
                    "qty": 1,
                    "upc_list": ["8934868175223"]
                }
            ]
        }
    }


@app.get("/api/apps/process/returninbound/riqc/scan_sku_id")
@app.post("/api/apps/process/returninbound/riqc/scan_sku_id")
async def mock_wms_riqc_scan_sku(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {"matched": True}}


@app.get("/api/apps/process/returninbound/riqc/get_qc_sku_info")
async def mock_wms_riqc_sku_info(request: Request):
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "sku_id": "41719877008_253916948277",
            "sku_name": "Áo Thun Shopee Ops Test (Size L - Đen)",
            "image_url": "https://cf.shopee.vn/file/vn-11134207-7r98o-lm6t2s8jvxr6fa"
        }
    }


@app.post("/api/apps/process/returninbound/riqc/save_qc_batch")
@app.get("/api/apps/process/returninbound/riqc/pre_complete_qc_task")
@app.post("/api/apps/process/returninbound/riqc/pre_complete_qc_task")
@app.post("/api/apps/process/returninbound/riqc/complete_qc_task")
@app.post("/api/apps/process/returninbound/riqc/confirm_auto_judge")
async def mock_wms_riqc_actions(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {}}


@app.post("/api/apps/process/returninbound/judge/scan_sheet_id")
async def mock_wms_judge_scan(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {"inbound_id": "RIVNDL26100199"}}


@app.get("/api/apps/process/returninbound/judge/check_is_all_judged")
async def mock_wms_judge_all_judged(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {"is_all_judged": 1}}


@app.get("/api/apps/process/returninbound/judge/get_working_list")
@app.get("/api/apps/process/returninbound/judge/search_sku_checked_list")
async def mock_wms_judge_lists(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {"list": []}}


@app.post("/api/apps/process/returninbound/judge/scan_sku_id")
@app.post("/api/apps/process/returninbound/judge/next_item_judge")
@app.post("/api/apps/process/returninbound/judge/confirm_judge")
async def mock_wms_judge_confirm(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {}}


@app.post("/api/apps/process/returninbound/receiving/scan_device_id")
async def mock_wms_recv_device(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {"device_id": "rib00123"}}


@app.post("/api/apps/process/returninbound/receiving/scan_sheet_id")
@app.post("/api/apps/process/returninbound/receiving/select_receiving_asn")
async def mock_wms_recv_select(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {"inbound_id": "RIVNDL26100199"}}


@app.post("/api/apps/process/returninbound/receiving/scan_sku_id")
async def mock_wms_recv_scan_sku(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {}}


@app.get("/api/apps/process/returninbound/receiving/get_to_receive_item_list")
async def mock_wms_recv_items(request: Request):
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "list": [
                {
                    "sku_id": "41719877008_253916948277",
                    "qty": 1,
                    "to_receive_qty": 1
                }
            ]
        }
    }


@app.post("/api/apps/process/returninbound/receiving/save_received_item")
async def mock_wms_recv_save(request: Request):
    return {"retcode": 0, "code": 0, "message": "success", "data": {}}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8005)
