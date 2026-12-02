import os
import re
import json
import asyncio
import threading
from typing import List, Dict, Any, Optional

import time
import datetime
from pathlib import Path
import requests
from requests.adapters import HTTPAdapter
from config.settings import (
    CURRENT_DIR,
    DATA_DIR,
    STATIC_DIR,
    WEB_TEMPLATES_DIR,
    PROFILE_DIR,
    CONFIG_PATH,
    PATTERNS_PATH,
    SKU_BLOCK_PATH,
    SERVER_HOST,
    SERVER_PORT,
    atomic_write_text,
    detect_carrier,
    parse_cookie_str,
    load_config,
    save_config_patch,
    load_patterns,
    bundle_bookmarklet_js,
    get_bookmarklet_js_content,
)
from core.api_learner import APILearner, PLAYWRIGHT_OK

from fastapi import FastAPI, Request, HTTPException, Response
from fastapi.responses import HTMLResponse, JSONResponse, FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from core.wms_api_client import WMSApiClient
from core.scanned_history_manager import ScannedHistoryManager

history_mgr = ScannedHistoryManager(DATA_DIR)
from web.auth_service import (
    BookmarkletLoginRequest,
    BookmarkletTokenRequest,
    verify_bookmarklet_login_service,
    verify_bookmarklet_token_service,
)
from web.report_service import (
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

def get_client(wh_code: str = "VNDL") -> Optional[WMSApiClient]:
    try:
        cfg = load_config()
        cookie_str = cfg.get("cookie", "")
        if not cookie_str:
            return None
        cookies = parse_cookie_str(cookie_str)
        csrf = cookies.get("csrftoken", "")
        patterns = load_patterns()
        return WMSApiClient(cookies, csrf, patterns, wh_code or cfg.get("warehouse", "VNDL"))
    except Exception as e:
        print(f"[get_client] Không thể khởi tạo WMSApiClient: {e}")
        return None

app = FastAPI(title="Auto Fail Delivery", docs_url=None, redoc_url=None)

ALLOWED_ORIGINS = [
    "https://ops-nhanpt.site",
    "https://www.ops-nhanpt.site",
    "https://wms.ssc.shopee.vn",
    "http://localhost:8055",
    "http://127.0.0.1:8055",
    "http://localhost:8005",
    "http://127.0.0.1:8005",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
]

_PROXY_PERSIST_LOCK = threading.Lock()
_SKU_BLOCK_LOCK = threading.Lock()
_PROXY_SESSION = requests.Session()
_PROXY_ADAPTER = HTTPAdapter(pool_connections=32, pool_maxsize=64)
_PROXY_SESSION.mount("https://", _PROXY_ADAPTER)
_PROXY_SESSION.mount("http://", _PROXY_ADAPTER)
_DEMO_RETRY_SEEN: Dict[str, int] = {}
_DEMO_RETRY_LOCK = threading.Lock()

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def strip_autofd_prefix_middleware(request: Request, call_next):
    path = request.scope.get("path", "")
    if path == "/autofd":
        request.scope["path"] = "/"
    elif path.startswith("/autofd/"):
        request.scope["path"] = path[len("/autofd"):]
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    if "Content-Security-Policy" not in response.headers:
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    return response


@app.get("/static/autofd_bookmarklet.js")
@app.get("/autofd/static/autofd_bookmarklet.js")
async def get_bookmarklet_js():
    content = await asyncio.to_thread(get_bookmarklet_js_content, True)
    if content:
        response = Response(content=content, media_type="application/javascript; charset=utf-8")
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
        return response
    raise HTTPException(status_code=404, detail="Bookmarklet not found")


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
app.mount("/autofd/static", StaticFiles(directory=STATIC_DIR), name="autofd_static")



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
    index_file = os.path.join(WEB_TEMPLATES_DIR, "index.html")
    if os.path.exists(index_file):
        with open(index_file, "r", encoding="utf-8") as f:
            resp = HTMLResponse(content=f.read())
            resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
            resp.headers["Pragma"] = "no-cache"
            resp.headers["Expires"] = "0"
            return resp
    return HTMLResponse("<h1>Auto Fail Delivery - index.html not found</h1>", status_code=404)


@app.get("/hub", response_class=HTMLResponse)
@app.get("/autofd/hub", response_class=HTMLResponse)
@app.get("/app", response_class=HTMLResponse)
async def serve_hub():
    hub_file = os.path.join(WEB_TEMPLATES_DIR, "hub.html")
    if os.path.exists(hub_file):
        with open(hub_file, "r", encoding="utf-8") as f:
            resp = HTMLResponse(content=f.read())
            resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
            resp.headers["Pragma"] = "no-cache"
            resp.headers["Expires"] = "0"
            return resp
    # Fallback nếu hub.html chưa tạo xong
    return await serve_index()


@app.get("/landing", response_class=HTMLResponse)
async def serve_landing():
    landing_file = os.path.join(WEB_TEMPLATES_DIR, "landing.html")
    if os.path.exists(landing_file):
        with open(landing_file, "r", encoding="utf-8") as f:
            return HTMLResponse(content=f.read())
    return HTMLResponse("<h1>Landing not found</h1>", status_code=404)


# =============================================================================
# CENTRAL HUB AUTHENTICATION ROUTES
# =============================================================================
@app.post("/api/auth/verify_login")
async def verify_bookmarklet_login(req: BookmarkletLoginRequest):
    return await asyncio.to_thread(verify_bookmarklet_login_service, req)


@app.post("/api/auth/verify_token")
async def verify_bookmarklet_token(req: BookmarkletTokenRequest):
    return await asyncio.to_thread(verify_bookmarklet_token_service, req)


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
        "csrf": csrf[:8] + "..." if csrf else "",
        "patterns": list(patterns.keys()),
    }


class SessionPayload(BaseModel):
    cookie: str
    warehouse: Optional[str] = "VNDL"


@app.post("/api/session")
async def update_session(payload: SessionPayload):
    try:
        wh = (payload.warehouse or "VNDL").strip().upper()
        if wh not in ("VNDL", "VNDB"):
            wh = "VNDL"
        data = {
            "cookie": payload.cookie.strip(),
            "warehouse": wh,
        }
        save_config_patch(data, indent=2)
        return {"status": "ok", "message": "Đã lưu WMS Session thành công!"}
    except Exception as e:
        print(f"[update_session] Error: {e}")
        return JSONResponse({"status": "error", "message": "Không thể lưu cấu hình phiên làm việc."}, status_code=500)



# =============================================================================
# WMS API LEARNER / LIVE CAPTURE MANAGER (PLAYWRIGHT BACKGROUND RUNNER)
# =============================================================================
class LearnerManager:
    def __init__(self):
        self.learner: Optional[APILearner] = None
        self.running: bool = False
        self.logs: list = []
        self.captured_orders: list = []
        self.wh_code: str = "VNDL"

    def start(self, wh_code: str = "VNDL"):
        if not PLAYWRIGHT_OK:
            return {"status": "error", "message": "Playwright chưa được cài đặt!"}
        if self.running and self.learner:
            return {"status": "already_running", "wh_code": self.wh_code}

        self.wh_code = wh_code
        profile_path = Path(PROFILE_DIR)
        profile_path.mkdir(parents=True, exist_ok=True)
        self.learner = APILearner(profile_path)
        self.learner.captured = {**load_patterns()}
        self.running = True
        self.logs.clear()
        self.captured_orders.clear()

        def on_progress(name):
            pass

        def on_done(ok):
            self.running = False
            self.save_session()

        def on_log(msg):
            self.logs.append(msg)
            if len(self.logs) > 300:
                self.logs.pop(0)

        def on_order_captured(ord_info):
            self.captured_orders.append(ord_info)

        self.learner.start_capture_thread(
            wh_code=wh_code,
            on_progress=on_progress,
            on_done=on_done,
            on_log=on_log,
            on_order_captured=on_order_captured,
        )
        return {"status": "started", "wh_code": wh_code}

    def stop(self):
        if self.learner:
            self.learner.stop()
        self.running = False
        self.save_session()
        return {"status": "stopped"}

    def save_session(self):
        if not self.learner:
            return
        merged_patterns = {**load_patterns(), **self.learner.captured}
        cookies_to_save = self.learner.cookies
        csrf_to_save = self.learner.csrf
        data = {
            "patterns": merged_patterns,
            "cookies": cookies_to_save,
            "csrf": csrf_to_save,
            "captured_at": datetime.datetime.now().isoformat(),
            "captured_at_ts": time.time(),
            "wh_code": self.wh_code,
        }
        try:
            with open(PATTERNS_PATH, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            patch = {"warehouse": self.wh_code}
            if cookies_to_save:
                patch["cookie"] = "; ".join(f"{k}={v}" for k, v in cookies_to_save.items())
            if csrf_to_save:
                patch["csrf"] = csrf_to_save
            save_config_patch(patch, indent=2)
        except Exception as e:
            print(f"[LearnerManager] save_session error: {e}")

learner_mgr = LearnerManager()


@app.post("/api/learner/start")
async def api_learner_start(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    wh_code = body.get("wh_code", "VNDL")
    return learner_mgr.start(wh_code)


@app.post("/api/learner/stop")
async def api_learner_stop():
    return learner_mgr.stop()


@app.get("/api/learner/status")
async def api_learner_status():
    pats = list(learner_mgr.learner.captured.keys()) if (learner_mgr.learner and learner_mgr.learner.captured) else list(load_patterns().keys())
    has_cookies = bool(learner_mgr.learner.cookies) if (learner_mgr.learner and learner_mgr.learner.cookies) else bool(load_config().get("cookie"))
    csrf = (learner_mgr.learner.csrf if learner_mgr.learner else "") or load_config().get("csrf", "")
    masked_csrf = f"{csrf[:8]}..." if csrf else ""
    return {
        "running": learner_mgr.running,
        "wh_code": learner_mgr.wh_code,
        "logs": learner_mgr.logs[-15:],
        "patterns": pats,
        "has_cookies": has_cookies,
        "csrf": masked_csrf,
        "captured_count": len(learner_mgr.captured_orders)
    }


@app.get("/api/learner/captured_orders")
async def api_learner_captured_orders(since: int = 0):
    orders = learner_mgr.captured_orders[since:]
    return {
        "orders": orders,
        "total": len(learner_mgr.captured_orders)
    }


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


# =============================================================================
# SCANNED ORDERS HISTORY ROUTES (ĐƠN ĐÃ QUÉT - ZERO DATA LOSS)
# =============================================================================
class ScannedRecordPayload(BaseModel):
    tracking: str
    batch_num: int = 1
    batch_idx: Optional[int] = None
    wh_code: str = "VNDL"
    box_id: str = ""
    actual_box_id: str = ""
    skus: List[Dict[str, Any]] = []
    items: List[Dict[str, Any]] = []
    is_done: bool = False
    wms_completed: Optional[bool] = None
    status: str = ""
    wms_status: str = ""
    check_status: str = ""
    error_tier: str = ""
    failed_stage: str = ""
    error_detail: str = ""
    retry_count: int = 0


class ScannedBulkRecordPayload(BaseModel):
    records: List[ScannedRecordPayload] = []
    light: bool = True


class ScannedMarkDonePayload(BaseModel):
    tracking: str
    wms_status: str = "WMS Hoàn tất (OK)"
    box_id: str = ""


class ScannedDeletePayload(BaseModel):
    tracking: str


def _normalize_history_order(o: Dict[str, Any]) -> Dict[str, Any]:
    raw_skus = o.get("skus") or o.get("items") or []
    is_done = bool(o.get("wms_completed")) or (o.get("status") == "DONE")
    total_qty = int(o.get("total_qty") or o.get("total_receive") or o.get("total_return") or 0)
    if total_qty == 0 and raw_skus:
        total_qty = sum(int(it.get("return_qty") or it.get("receive_qty") or it.get("qty") or 1) for it in raw_skus)
    sku_cnt = int(o.get("total_sku_count") or o.get("sku_count") or len(raw_skus))
    batch_val = int(o.get("batch_num") or o.get("batch_idx") or 1)
    err_tier = o.get("error_tier", "")
    st_val = "DONE" if is_done else (o.get("status") or ("FAILED" if err_tier else "PENDING"))
    eff_box = o.get("actual_box_id") or o.get("box_id") or ""
    return {
        **o,
        "tracking": o.get("tracking", ""),
        "batch_num": batch_val,
        "batch_idx": batch_val,
        "wh_code": o.get("wh_code", "VNDL"),
        "box_id": eff_box,
        "actual_box_id": eff_box,
        "skus": raw_skus,
        "items": raw_skus,
        "total_sku_count": sku_cnt,
        "sku_count": sku_cnt,
        "total_qty": total_qty,
        "total_return": total_qty,
        "total_receive": total_qty,
        "status": st_val,
        "wms_completed": is_done,
        "error_tier": err_tier,
        "failed_stage": o.get("failed_stage", ""),
        "error_detail": o.get("error_detail", ""),
        "retry_count": int(o.get("retry_count", 0) or 0),
        "check_status": o.get("check_status", "Đủ ✓" if is_done else "Chờ kiểm"),
        "wms_status": o.get("wms_status", "WMS Hoàn tất (OK)" if is_done else "⏳ Chờ chạy WMS"),
        "scanned_at": o.get("scanned_at", ""),
        "updated_at": o.get("last_updated") or o.get("updated_at") or o.get("scanned_at") or "",
        "completed_at": o.get("done_at") or o.get("completed_at") or "",
    }


def _build_history_summary_response(light: bool = False) -> Dict[str, Any]:
    all_orders = [_normalize_history_order(o) for o in history_mgr.get_all_orders()]
    pending_orders = [o for o in all_orders if not o.get("wms_completed")]
    done_orders = [o for o in all_orders if o.get("wms_completed")]
    failed_orders = [o for o in pending_orders if o.get("status") in ("FAILED", "BOX_CONFLICT") or bool(o.get("error_tier"))]
    total_skus = sum(int(o.get("total_qty", 0) or 0) for o in all_orders)
    summary = {
        "total": len(all_orders),
        "done": len(done_orders),
        "pending": len(pending_orders),
        "failed": len(failed_orders),
        "total_skus": total_skus,
    }
    if light:
        return {"status": "ok", "summary": summary, **summary}
    return {
        "status": "ok",
        "summary": summary,
        "records": all_orders,
        "total": len(all_orders),
        "done": len(done_orders),
        "pending": len(pending_orders),
        "failed": len(failed_orders),
        "total_skus": total_skus,
        "all_orders": all_orders,
        "pending_orders": pending_orders,
        "done_orders": done_orders,
        "failed_orders": failed_orders,
    }


@app.get("/api/scanned_history")
@app.get("/autofd/api/scanned_history")
async def api_get_scanned_history(light: int = 0):
    return await asyncio.to_thread(_build_history_summary_response, bool(light))


@app.post("/api/scanned_history/record")
@app.post("/autofd/api/scanned_history/record")
async def api_record_scanned_order(payload: ScannedRecordPayload, light: int = 0):
    effective_skus = payload.skus if payload.skus else payload.items
    effective_batch = payload.batch_idx if payload.batch_idx is not None else payload.batch_num
    effective_done = bool(payload.wms_completed) if payload.wms_completed is not None else payload.is_done

    def _do():
        history_mgr.record_order(
            tracking=payload.tracking,
            batch_num=effective_batch,
            wh_code=payload.wh_code,
            box_id=payload.box_id,
            skus=effective_skus,
            is_done=effective_done,
            wms_status=payload.wms_status,
            check_status=payload.check_status,
            error_tier=payload.error_tier,
            failed_stage=payload.failed_stage,
            error_detail=payload.error_detail,
            retry_count=payload.retry_count,
            actual_box_id=payload.actual_box_id,
            explicit_status=payload.status,
        )
        return _build_history_summary_response(bool(light))

    return await asyncio.to_thread(_do)


@app.post("/api/scanned_history/bulk_record")
@app.post("/autofd/api/scanned_history/bulk_record")
async def api_bulk_record_scanned_orders(payload: ScannedBulkRecordPayload):
    def _do():
        batch_recs = []
        for item in payload.records:
            effective_skus = item.skus if item.skus else item.items
            effective_batch = item.batch_idx if item.batch_idx is not None else item.batch_num
            effective_done = bool(item.wms_completed) if item.wms_completed is not None else item.is_done
            batch_recs.append({
                "tracking": item.tracking,
                "batch_num": effective_batch,
                "wh_code": item.wh_code,
                "box_id": item.box_id,
                "actual_box_id": item.actual_box_id,
                "skus": effective_skus,
                "is_done": effective_done,
                "status": item.status,
                "wms_status": item.wms_status,
                "check_status": item.check_status,
                "error_tier": item.error_tier,
                "failed_stage": item.failed_stage,
                "error_detail": item.error_detail,
                "retry_count": item.retry_count,
            })
        updated = history_mgr.record_orders_bulk(batch_recs)
        res = _build_history_summary_response(payload.light)
        res["updated"] = updated
        return res

    return await asyncio.to_thread(_do)


@app.post("/api/scanned_history/mark_done")
@app.post("/autofd/api/scanned_history/mark_done")
async def api_mark_done_scanned_order(payload: ScannedMarkDonePayload, light: int = 0):
    def _do():
        history_mgr.mark_order_done(payload.tracking, wms_status=payload.wms_status, box_id=payload.box_id)
        return _build_history_summary_response(bool(light))

    return await asyncio.to_thread(_do)


@app.post("/api/scanned_history/delete")
@app.post("/autofd/api/scanned_history/delete")
async def api_delete_scanned_order(payload: ScannedDeletePayload):
    def _do():
        ok = history_mgr.delete_order(payload.tracking)
        res = _build_history_summary_response(False)
        res["deleted"] = ok
        return res

    return await asyncio.to_thread(_do)


@app.post("/api/scanned_history/clear")
@app.post("/autofd/api/scanned_history/clear")
async def api_clear_scanned_history():
    await asyncio.to_thread(history_mgr.clear_all)
    return {"status": "ok"}


class SkuBlockPayload(BaseModel):
    skus: List[str]


@app.post("/api/sku_block")
async def save_sku_block(payload: SkuBlockPayload):
    try:
        clean_skus = [s.strip()[:120] for s in payload.skus[:5000] if s and s.strip()]
        def _save():
            with _SKU_BLOCK_LOCK:
                atomic_write_text(SKU_BLOCK_PATH, json.dumps(clean_skus, ensure_ascii=False, indent=2))
        await asyncio.to_thread(_save)
        return {"status": "ok", "count": len(clean_skus)}
    except Exception as e:
        print(f"[save_sku_block] Error: {e}")
        return JSONResponse({"status": "error", "message": "Không thể lưu danh sách SKU Block."}, status_code=500)


# =============================================================================
# IN-TRANSIT PARSER, DATABASE & EXCEL EXPORT ROUTES
# =============================================================================
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # Giới hạn 25MB chống tràn RAM (DoS)


@app.get("/api/get_intransit_db")
async def get_intransit_db(warehouse: str = "VNDL", limit: int = 1500, status: Optional[str] = None):
    safe_limit = min(max(1, int(limit or 1500)), 5000)
    return await asyncio.to_thread(query_intransit_db, warehouse, safe_limit, status)


@app.post("/api/parse_in_transit")
@app.post("/autofd/api/parse_in_transit")
async def parse_in_transit(request: Request):
    content_length = request.headers.get("content-length")
    if content_length and content_length.isdigit() and int(content_length) > MAX_UPLOAD_BYTES:
        return JSONResponse(
            {"status": "error", "success": False, "message": "File tải lên vượt quá giới hạn 25MB!"},
            status_code=413,
        )
    raw_body = await request.body()
    if len(raw_body) > MAX_UPLOAD_BYTES:
        return JSONResponse(
            {"status": "error", "success": False, "message": "File tải lên vượt quá giới hạn 25MB!"},
            status_code=413,
        )
    filename = os.path.basename(request.headers.get("x-filename", "in_transit.xlsx"))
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
    return await asyncio.to_thread(parse_in_transit_excel, file_bytes, filename)


@app.post("/api/export_excel")
async def export_excel(payload: ExportPayload):
    return await asyncio.to_thread(build_export_excel, payload)


@app.get("/api/template")
@app.get("/autofd/api/template")
async def download_template():
    return await asyncio.to_thread(build_template_excel)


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
    sku_quality: int = 0
    damage_type: int = 0
    damage_degree: int = 0
    remark: Optional[str] = ""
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
            "sku_quality": payload.sku_quality,
            "mock": True
        }

    items = payload.items or ([{
        "sku": payload.sku.strip(),
        "qty": payload.qty,
        "sku_quality": payload.sku_quality,
        "damage_type": payload.damage_type,
        "damage_degree": payload.damage_degree,
        "remark": payload.remark or "",
    }] if payload.sku else [])
    if not items:
        return JSONResponse({"status": "error", "message": "Danh sách SKU trống!"}, status_code=400)

    try:
        ok, msg = client.auto_process_order(
            tracking,
            items,
            box_id,
            known_asn=payload.known_asn or "",
            sku_quality=payload.sku_quality,
            damage_type=payload.damage_type,
            damage_degree=payload.damage_degree,
            remark=payload.remark or "",
        )
        if ok:
            return {
                "status": "ok",
                "message": f"Hoàn tất QC → Judging → Receive vào Box {box_id} ({msg})",
                "box_id": box_id,
                "detected_wh": client.active_wh,
            }
        return {"status": "error", "message": msg}
    except Exception as e:
        print(f"[run_qc_receive_single] Error: {e}")
        return JSONResponse({"status": "error", "message": "Lỗi xử lý đơn hàng trên máy chủ."}, status_code=500)


@app.get("/api/fetch_order_skus")
async def api_fetch_order_skus(request: Request, tracking: str, wh_code: str = "VNDL"):
    if not _is_demo_mode(request):
        client = get_client(wh_code)
        if client and load_config().get("cookie"):
            try:
                asn, task_id, items = client.fetch_order_skus(tracking.strip())
                norm_items = []
                for it in (items or []):
                    ret_q = int(it.get("return_qty", it.get("returnQty", it.get("qty", 1))) or 1)
                    norm_items.append({
                        **it,
                        "sku": it.get("sku", ""),
                        "sku_name": it.get("item_name") or it.get("name") or it.get("sku_name") or "",
                        "returnQty": ret_q,
                        "qty": ret_q,
                        "upcs": it.get("barcodes") or it.get("upcs") or [],
                        "image": it.get("image") or "",
                    })
                return {
                    "status": "ok",
                    "tracking": tracking.strip(),
                    "asn": asn,
                    "task_id": task_id,
                    "detected_wh": client.active_wh,
                    "items": norm_items,
                }
            except Exception as e:
                print(f"[api_fetch_order_skus] Error calling client: {e}")
        return {
            "status": "ok",
            "tracking": tracking.strip(),
            "asn": "",
            "task_id": "",
            "detected_wh": wh_code.strip().upper(),
            "items": [],
        }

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



# =============================================================================
# WMS API TRANSPARENT PROXY & MOCK FALLBACK (CHUẨN 100% DESKTOP APP)
# =============================================================================
def _is_demo_mode(request: Request) -> bool:
    if request.headers.get("x-afd-fake-api") == "1" or request.query_params.get("fake_api") == "1":
        return True
    host = (request.headers.get("host") or "").lower()
    is_local = host.startswith("127.0.0.1") or host.startswith("localhost")
    cfg = load_config()
    has_cookie = bool(cfg.get("cookie")) or bool(learner_mgr.learner and learner_mgr.learner.cookies)
    return is_local and not has_cookie


def _persist_session_updates(cookies: dict, wh_code: str = "", csrf: str = ""):
    with _PROXY_PERSIST_LOCK:
        try:
            if os.path.exists(PATTERNS_PATH):
                with open(PATTERNS_PATH, "r", encoding="utf-8") as fp:
                    pd = json.load(fp)
                if isinstance(pd.get("cookies"), dict):
                    pd["cookies"].update(cookies)
                else:
                    pd["cookies"] = dict(cookies)
                if wh_code:
                    pd["wh_code"] = wh_code
                if csrf:
                    pd["csrf"] = csrf
                atomic_write_text(PATTERNS_PATH, json.dumps(pd, ensure_ascii=False, indent=2))
        except Exception:
            pass
        try:
            patch = {"cookie": "; ".join(f"{k}={v}" for k, v in cookies.items())}
            if wh_code:
                patch["warehouse"] = wh_code
            if csrf:
                patch["csrf"] = csrf
            save_config_patch(patch, indent=2)
        except Exception:
            pass


def _sync_proxy_request(method: str, target_url: str, headers: dict, cookies: dict, req_body):
    return _PROXY_SESSION.request(
        method,
        target_url,
        headers=headers,
        cookies=cookies,
        data=req_body,
        timeout=(3.05, 16.0),
    )


async def forward_to_real_wms(request: Request, endpoint_path: str):
    """
    Chuyển tiếp request lên Shopee WMS không chặn event loop (via asyncio.to_thread + connection pool).
    Giữ nguyên mã lỗi HTTP (401/403/429/5xx) để Bookmarklet phân loại lỗi 3 Tầng chuẩn xác.
    """
    if request.headers.get("x-afd-fake-api") == "1" or request.query_params.get("fake_api") == "1":
        return None

    cfg = load_config()
    cookie_str = cfg.get("cookie", "")
    if not cookie_str and learner_mgr.learner and learner_mgr.learner.cookies:
        cookie_str = "; ".join(f"{k}={v}" for k, v in learner_mgr.learner.cookies.items())

    if not cookie_str:
        return None

    cookies = parse_cookie_str(cookie_str)
    csrf = cookies.get("csrftoken", "") or cfg.get("csrf", "") or (learner_mgr.learner.csrf if learner_mgr.learner else "")

    clean_path = re.sub(r"^/autofd(?=/|$)", "", endpoint_path or "") or "/"

    if (
        not (clean_path.startswith("/api/apps/") or clean_path.startswith("/api/v2/apps/"))
        or ".." in clean_path
        or "//" in clean_path
        or "\\" in clean_path
        or "@" in clean_path
        or "\r" in clean_path
        or "\n" in clean_path
    ):
        return JSONResponse(
            {"retcode": -1, "code": -1, "message": "Đường dẫn API WMS không hợp lệ!"},
            status_code=400,
        )

    if request.method not in ("GET", "POST"):
        return JSONResponse(
            {"retcode": -1, "code": -1, "message": "Phương thức HTTP không được phép!"},
            status_code=405,
        )

    query_str = request.url.query or ""
    if "\r" in query_str or "\n" in query_str:
        return JSONResponse(
            {"retcode": -1, "code": -1, "message": "Tham số truy vấn không hợp lệ!"},
            status_code=400,
        )

    req_body = None
    body_json = {}
    if request.method == "POST":
        req_body = await request.body()
        if req_body and len(req_body) > 5 * 1024 * 1024:
            return JSONResponse(
                {"retcode": -1, "code": -1, "message": "Dữ liệu gửi lên vượt quá giới hạn cho phép!"},
                status_code=413,
            )
        if req_body:
            try:
                body_json = json.loads(req_body.decode("utf-8", errors="ignore"))
                if not isinstance(body_json, dict):
                    body_json = {}
            except Exception:
                body_json = {}

    # Cô lập ngữ cảnh Kho / Box theo từng request để hỗ trợ chạy đa Lô an toàn
    if clean_path.endswith("/set_user_setting") and body_json.get("name") == "whs":
        new_wh = str(body_json.get("value") or "").strip().upper()
        if new_wh in ("VNDL", "VNDB"):
            cookies["setting_whs"] = new_wh
            cookies["setting_whs_v2"] = new_wh
            cookies["wms_setting_whs_v2"] = new_wh
            await asyncio.to_thread(_persist_session_updates, dict(cookies), new_wh, csrf)

    req_wh = str(
        request.headers.get("x-afd-wh-code")
        or body_json.get("wh_code")
        or request.query_params.get("wh_code")
        or ""
    ).strip().upper()
    if req_wh in ("VNDL", "VNDB"):
        cookies["setting_whs"] = req_wh
        cookies["setting_whs_v2"] = req_wh
        cookies["wms_setting_whs_v2"] = req_wh

    dev_id = str(
        request.headers.get("x-afd-device-id")
        or body_json.get("device_id")
        or request.query_params.get("device_id")
        or ""
    ).strip().upper()
    if dev_id:
        cookies["wms_device_id"] = dev_id

    target_url = f"https://wms.ssc.shopee.vn{clean_path}"
    if request.url.query:
        target_url += f"?{request.url.query}"

    referer = "https://wms.ssc.shopee.vn/v2/returninbound/qc"
    if "/arrival/" in clean_path or clean_path.endswith("/set_user_setting"):
        referer = "https://wms.ssc.shopee.vn/v2/returninbound/arrving"
    elif "/judge/" in clean_path:
        inb = body_json.get("inbound_id") or request.query_params.get("inbound_id") or ""
        referer = f"https://wms.ssc.shopee.vn/v2/returninbound/judging?id={inb}" if inb else "https://wms.ssc.shopee.vn/v2/returninbound/judging"
    elif "/receiving/" in clean_path:
        referer = "https://wms.ssc.shopee.vn/v2/returninbound/rimassreceive"

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "en-US,en;q=0.9,vi;q=0.8",
        "Origin": "https://wms.ssc.shopee.vn",
        "Referer": referer,
        "x-cctv-tenant-id": "WMS",
        "priority": "u=1, i",
    }
    if csrf:
        headers["x-csrftoken"] = csrf
    if request.method in ("POST", "PUT", "PATCH"):
        headers["Content-Type"] = request.headers.get("content-type") or "application/json;charset=UTF-8"

    try:
        resp = await asyncio.to_thread(_sync_proxy_request, request.method, target_url, headers, dict(cookies), req_body)
        if resp.cookies:
            # Chỉ lưu cookie xác thực (không ghi đè setting_whs/wms_device_id giữa các Lô song song)
            auth_cookie_updates = {}
            for c in resp.cookies:
                if c.name not in ("setting_whs", "setting_whs_v2", "wms_setting_whs_v2", "wms_device_id"):
                    if cookies.get(c.name) != c.value:
                        auth_cookie_updates[c.name] = c.value
            if auth_cookie_updates:
                merged = parse_cookie_str(cookie_str)
                merged.update(auth_cookie_updates)
                await asyncio.to_thread(_persist_session_updates, merged, "", merged.get("csrftoken", csrf))

        # Trả nguyên status code thật (200, 401, 403, 429, 5xx) để client phân loại đúng Tầng lỗi!
        return Response(
            content=resp.content,
            status_code=resp.status_code,
            media_type=resp.headers.get("content-type", "application/json"),
        )
    except requests.exceptions.Timeout:
        print(f"[forward_to_real_wms] Timeout calling {target_url}")
        if not _is_demo_mode(request):
            return JSONResponse(
                {"retcode": -1, "code": -1, "error_kind": "TIMEOUT", "message": "Quá thời gian chờ mạng khi gọi Shopee WMS (Timeout)."},
                status_code=504,
            )
    except Exception as e:
        print(f"[forward_to_real_wms] Exception calling {target_url}: {e}")
        if not _is_demo_mode(request):
            return JSONResponse(
                {"retcode": -1, "code": -1, "error_kind": "NETWORK", "message": f"Lỗi kết nối Shopee WMS: {str(e)[:120]}"},
                status_code=502,
            )
    return None

# =============================================================================
# SHOPEE WMS MOCK PROCESS ENDPOINTS FOR LOCAL TEST & STANDALONE SIMULATION
# =============================================================================
@app.post("/api/v2/apps/system/user/set_user_setting")
@app.post("/api/apps/system/user/set_user_setting")
async def mock_wms_set_user_setting(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {"code": 0, "retcode": 0, "message": "success"}


@app.post("/api/apps/process/returninbound/arrival/scan_sheet_id")
async def mock_wms_arrival_scan(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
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
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {"retcode": 0, "code": 0, "message": "success", "data": {"status": 1}}


@app.get("/api/apps/process/returninbound/riqc/scan_sheet_id")
@app.post("/api/apps/process/returninbound/riqc/scan_sheet_id")
async def mock_wms_riqc_scan(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    sheet = request.query_params.get("sheet_id", "")
    if not sheet and request.method == "POST":
        try:
            sheet = str((await request.json()).get("sheet_id", ""))
        except Exception:
            sheet = ""
    s_up = sheet.upper()
    if "NOASN" in s_up:
        return {"retcode": -1, "code": -1, "message": "cannot find any inbound orders"}
    tag = "SIMILAR" if "SIMILAR" in s_up else ("RETRY" if "RETRY" in s_up else "261001")
    asn = f"RIVNDL_{tag}_{abs(hash(sheet)) % 9000 + 1000}" if sheet else "RIVNDL26100199"
    task = f"TASK_{tag}_{abs(hash(sheet)) % 9000 + 1000}" if sheet else "TASK_20261101_01"
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "asn": asn,
            "inbound_id": asn,
            "order_id": "241029ABCDE123",
            "task_id": task,
            "list": [
                {
                    "asn": asn,
                    "inbound_id": asn,
                    "order_id": "241029ABCDE123",
                    "task_id": task
                }
            ]
        }
    }


@app.get("/api/apps/process/returninbound/riasn/search_asn_detail")
async def mock_wms_riasn_detail(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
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


@app.get("/api/apps/process/returninbound/riasn/get_oms_sku_list")
async def mock_wms_riasn_oms_sku_list(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {"retcode": 0, "code": 0, "message": "success", "data": {"list": []}}


@app.get("/api/apps/process/returninbound/riqc/search_asn")
async def mock_wms_riqc_search_asn(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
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
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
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
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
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
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {"retcode": 0, "code": 0, "message": "success", "data": {"matched": True}}


@app.get("/api/apps/process/returninbound/riqc/get_qc_sku_info")
async def mock_wms_riqc_sku_info(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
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
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    if "save_qc_batch" in request.url.path:
        try:
            body = await request.json()
        except Exception:
            body = {}
        if int(body.get("sku_quality", 0) or 0) == 1:
            if not int(body.get("damage_type", 0) or 0):
                return {"retcode": -3041001, "code": -3041001, "message": "Damage sku must have exception reason (damage_type should not be nil)"}
            if not int(body.get("damage_degree", 0) or 0):
                return {"retcode": -3041002, "code": -3041002, "message": "Damage degree is required"}
    return {"retcode": 0, "code": 0, "message": "success", "data": {}}


@app.post("/api/apps/process/returninbound/judge/scan_sheet_id")
async def mock_wms_judge_scan(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {"retcode": 0, "code": 0, "message": "success", "data": {"inbound_id": "RIVNDL26100199"}}


@app.get("/api/apps/process/returninbound/judge/check_is_all_judged")
async def mock_wms_judge_all_judged(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {"retcode": 0, "code": 0, "message": "success", "data": {"is_all_judged": 1}}


@app.get("/api/apps/process/returninbound/judge/get_working_list")
@app.get("/api/apps/process/returninbound/judge/search_sku_checked_list")
async def mock_wms_judge_lists(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "list": [
                {
                    "sku_id": "41719877008_253916948277",
                    "qc_item_no": "QC_ITEM_20261101",
                    "item_no": "QC_ITEM_20261101",
                    "qty": 1
                }
            ]
        }
    }


@app.post("/api/apps/process/returninbound/judge/scan_sku_id")
@app.post("/api/apps/process/returninbound/judge/next_item_judge")
@app.post("/api/apps/process/returninbound/judge/confirm_judge")
async def mock_wms_judge_confirm(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {"retcode": 0, "code": 0, "message": "success", "data": {}}


@app.post("/api/apps/process/returninbound/receiving/scan_device_id")
async def mock_wms_recv_device(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {"retcode": 0, "code": 0, "message": "success", "data": {"device_id": "rib00123"}}


@app.post("/api/apps/process/returninbound/receiving/scan_sheet_id")
@app.post("/api/apps/process/returninbound/receiving/select_receiving_asn")
async def mock_wms_recv_select(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    try:
        body = await request.json()
    except Exception:
        body = {}
    inb = str(body.get("inbound_id") or body.get("sheet_id") or "RIVNDL26100199")
    if "RETRY" in inb.upper() and "select_receiving_asn" in request.url.path:
        with _DEMO_RETRY_LOCK:
            seen = _DEMO_RETRY_SEEN.get(inb.upper(), 0)
            _DEMO_RETRY_SEEN[inb.upper()] = seen + 1
        if seen == 0:
            return {"retcode": -3071009, "code": -3071009, "message": "not found receiveTask"}
    return {"retcode": 0, "code": 0, "message": "success", "data": {"inbound_id": inb}}


@app.post("/api/apps/process/returninbound/receiving/scan_sku_id")
async def mock_wms_recv_scan_sku(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {"retcode": 0, "code": 0, "message": "success", "data": {"item_no": "RCV_ITEM_20261101"}}


@app.get("/api/apps/process/returninbound/receiving/get_to_receive_item_list")
async def mock_wms_recv_items(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {
        "retcode": 0,
        "code": 0,
        "message": "success",
        "data": {
            "list": [
                {
                    "sku_id": "41719877008_253916948277",
                    "item_no": "RCV_ITEM_20261101",
                    "qc_item_no": "QC_ITEM_20261101",
                    "qty": 1,
                    "to_receive_qty": 1
                }
            ]
        }
    }


@app.get("/api/apps/process/returninbound/receiving/get_received_item_list")
@app.get("/api/apps/process/returninbound/receiving/get_working_list")
async def mock_wms_recv_working_lists(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    return {"retcode": 0, "code": 0, "message": "success", "data": {"list": []}}


@app.post("/api/apps/process/returninbound/receiving/save_received_item")
async def mock_wms_recv_save(request: Request):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res: return real_res
    try:
        body = await request.json()
    except Exception:
        body = {}
    inb = str(body.get("inbound_id") or "").upper()
    dev = str(body.get("device_id") or "").upper()
    # Cho phép test Demo Local kịch bản Similar SKU (chỉ từ chối trên box mặc định RIB00123/RIB01, chấp nhận trên box phụ!)
    if ("SIMILAR" in inb or request.headers.get("x-afd-mock-error") == "SIMILAR_SKU") and dev in ("RIB00123", "RIB01", "RIB03308"):
        return {"retcode": -309001, "code": -309001, "message": "Similar Sku Can not mix in same box"}
    return {"retcode": 0, "code": 0, "message": "success", "data": {}}


# Chuyển hướng sang phân hệ Quản Lý DEM After OB độc lập (/dem/)
@app.get("/dem")
@app.get("/autofd/dem")
@app.get("/vnd_dem")
@app.get("/autofd/vnd_dem")
def redirect_to_standalone_dem():
    return RedirectResponse(url="/dem/", status_code=307)



@app.api_route("/api/apps/{rest_of_path:path}", methods=["GET", "POST"])
@app.api_route("/api/v2/apps/{rest_of_path:path}", methods=["GET", "POST"])
async def catch_all_wms_proxy(request: Request, rest_of_path: str):
    real_res = await forward_to_real_wms(request, request.url.path)
    if real_res:
        return real_res
    return {"retcode": -1, "code": -1, "message": "WMS endpoint not available in demo mode"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=SERVER_HOST, port=SERVER_PORT)
