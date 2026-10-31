import io
import os
import json
import time
import sys
from datetime import datetime, timedelta
import sqlite3
import requests
import pandas as pd
import openpyxl
from typing import List, Dict, Any, Optional
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Body
from fastapi.responses import HTMLResponse, StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(CURRENT_DIR, "static")
os.makedirs(STATIC_DIR, exist_ok=True)

CONFIG_PATH = os.path.join(CURRENT_DIR, "config.json")
# Fallback to TOOL/auto_fd/config.json if not in Auto_FD
if not os.path.exists(CONFIG_PATH):
    alt_config = os.path.join(os.path.dirname(os.path.dirname(CURRENT_DIR)), "TOOL", "auto_fd", "config.json")
    if os.path.exists(alt_config):
        CONFIG_PATH = alt_config

PATTERNS_PATH = os.path.join(CURRENT_DIR, "api_patterns.json")
if not os.path.exists(PATTERNS_PATH):
    alt_patterns = os.path.join(os.path.dirname(os.path.dirname(CURRENT_DIR)), "TOOL", "auto_fd", "api_patterns.json")
    if os.path.exists(alt_patterns):
        PATTERNS_PATH = alt_patterns

SKU_BLOCK_PATH = os.path.join(CURRENT_DIR, "sku_block.json")

WMS_BASE = "https://wms.ssc.shopee.vn"
URL_ARRIVING = f"{WMS_BASE}/v2/returninbound/arrving"
URL_QC = f"{WMS_BASE}/v2/returninbound/qc"
URL_RECEIVE = f"{WMS_BASE}/v2/returninbound/rimassreceive"

CARRIER_PREFIXES = {
    "SPX": ["SP", "SIN", "VN", "SI", "SPL", "SPCR"],
    "GHN": ["GHN", "S-G"],
    "WH":  ["RI", "WH", "RV"],
}


def detect_carrier(tracking: str) -> str:
    clean = (tracking or "").strip().upper()
    for carrier, prefixes in CARRIER_PREFIXES.items():
        for p in prefixes:
            if clean.startswith(p):
                return carrier
    return "WH"


def parse_cookie_str(cookie_str: str) -> dict:
    cookies = {}
    for item in cookie_str.split(";"):
        item = item.strip()
        if "=" in item:
            k, v = item.split("=", 1)
            cookies[k.strip()] = v.strip()
    return cookies


def load_config() -> dict:
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return {"cookie": "", "warehouse": "VNDL"}


def load_patterns() -> dict:
    if os.path.exists(PATTERNS_PATH):
        try:
            with open(PATTERNS_PATH, "r", encoding="utf-8") as f:
                d = json.load(f)
                return d.get("patterns", {})
        except Exception:
            pass
    return {}


# =============================================================================
# WMS API CLIENT
# =============================================================================
class WMSApiClient:
    def __init__(self, cookies: dict, csrf: str, patterns: dict, wh_code: str):
        self.patterns = patterns
        self.wh_code = wh_code or "VNDL"

        cookies["setting_whs"] = self.wh_code
        cookies["setting_whs_v2"] = self.wh_code
        cookies["wms_setting_whs_v2"] = self.wh_code

        self.sess = requests.Session()
        self.sess.cookies.update(cookies)
        self.sess.headers.update({
            "accept": "application/json, text/plain, */*",
            "accept-language": "vi,en;q=0.9",
            "content-type": "application/json;charset=UTF-8",
            "x-cctv-tenant-id": "WMS",
            "x-csrftoken": csrf,
            "origin": WMS_BASE,
            "referer": URL_ARRIVING,
            "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            "sec-fetch-dest": "empty",
            "sec-fetch-mode": "cors",
            "sec-fetch-site": "same-origin",
        })

    def is_ok(self, resp: dict) -> bool:
        return isinstance(resp, dict) and resp.get("retcode", -1) == 0

    def arriving(self, tracking: str, status_type: str = "Good") -> dict:
        """Thực hiện chuỗi Arrive WMS: scan_sheet_id -> create_accept_reject_arrival."""
        try:
            url_scan = f"{WMS_BASE}/api/apps/process/returninbound/arrival/scan_sheet_id"
            r1 = self.sess.post(url_scan, json={"sheet_id": tracking}, timeout=15)
            resp1 = r1.json()
            if not self.is_ok(resp1):
                return {"status": "error", "message": resp1.get("message", "scan_sheet_id fail"), "raw": resp1}

            data = resp1.get("data", {})
            lst = data.get("list", [])
            asn_id = ""
            return_channel_id = "50021"
            if lst:
                asn_id = lst[0].get("asn_id") or lst[0].get("inbound_id") or ""
                return_channel_id = lst[0].get("return_channel_id", "50021")

            if not asn_id:
                asn_id = data.get("asn_id") or data.get("inbound_id") or ""

            if not asn_id:
                return {"status": "error", "message": "Không tìm thấy ASN ID từ WMS", "raw": resp1}

            # Submit arrival
            submit_url = f"{WMS_BASE}/api/apps/process/returninbound/arrival/create_accept_reject_arrival"
            parcel_quality = 1 if status_type.lower() == "damage" else 0
            payload = {
                "dock_no_list": [],
                "arrival_remark": "",
                "license_plate_num_list": [],
                "transporter_name_list": [],
                "is_group": 0,
                "asn_list": [{
                    "asn_id": asn_id,
                    "arrival_action": 1,
                    "suggest_follow_up": None,
                    "follow_up": None,
                    "parcel_quality": parcel_quality,
                    "is_support_fast_process": 0,
                    "qc_decision_type": None
                }],
                "arriving_handover_form": 0,
                "return_channel_id": return_channel_id
            }
            r2 = self.sess.post(submit_url, json=payload, headers={"referer": URL_ARRIVING}, timeout=15)
            resp2 = r2.json()
            if self.is_ok(resp2):
                return {"status": "ok", "message": "Arrive thành công", "asn_id": asn_id, "channel": return_channel_id}
            else:
                return {"status": "error", "message": resp2.get("message", "Lỗi tạo arrival"), "raw": resp2}
        except Exception as e:
            return {"status": "error", "message": str(e)}

    def fetch_task_ids(self, tracking: str):
        asn = ""
        qc_task_id = ""
        try:
            url1 = f"{WMS_BASE}/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id={tracking}"
            resp1 = self.sess.get(url1, timeout=12).json()
            if self.is_ok(resp1):
                data = resp1.get("data", {})
                if data:
                    lst = data.get("list", [])
                    if lst:
                        asn = lst[0].get("asn") or lst[0].get("inbound_id") or ""
                    if not asn:
                        asn = data.get("asn") or data.get("inbound_id") or ""
        except Exception:
            pass

        if not asn:
            try:
                url2 = f"{WMS_BASE}/api/apps/process/returninbound/judge/scan_sheet_id"
                resp2 = self.sess.post(url2, json={"sheet_id": tracking, "pageno": 1, "count": 1000}, timeout=12).json()
                if self.is_ok(resp2):
                    lst2 = resp2.get("data", {}).get("list", [])
                    if lst2:
                        asn = lst2[0].get("inbound_id") or lst2[0].get("asn") or ""
            except Exception:
                pass

        if not asn:
            return "", ""

        qc_task_id = self.fetch_qc_task_id(asn)
        return asn, qc_task_id

    def fetch_qc_task_id(self, asn: str) -> str:
        if not asn:
            return ""
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/riqc/search_asn?asn={asn}"
            resp = self.sess.get(url, timeout=12).json()
            if self.is_ok(resp):
                data = resp.get("data", {})
                if data:
                    qc_task_id = data.get("task_id") or data.get("qc_task_id") or ""
                    if not qc_task_id:
                        lst = data.get("list", [])
                        if lst:
                            qc_task_id = lst[0].get("task_id") or lst[0].get("qc_task_id") or ""
                    return qc_task_id
        except Exception:
            pass
        return ""

    def qc_scan(self, target_id: str, sku: str, qty: int, task_id: str = "") -> dict:
        url = f"{WMS_BASE}/api/apps/process/returninbound/riqc/save_qc_batch"
        payload = {
            "task_id": task_id,
            "sku_id": sku,
            "batch_qty": qty,
            "sku_quality": 0,
            "production_date": None,
            "expiration_date": None,
            "lifecycle": 0,
            "remark": "",
            "return_qc_images": [],
            "return_qc_videos": [],
            "return_qc_check_list": [],
            "return_reason": 0,
            "uid": ""
        }
        r = self.sess.post(url, json=payload, headers={"referer": URL_QC}, timeout=15)
        return r.json()

    def qc_complete(self, target_id: str, task_id: str = "") -> dict:
        url = f"{WMS_BASE}/api/apps/process/returninbound/riqc/complete_qc_task"
        payload = {"task_id": task_id, "return_reason": 0}
        r = self.sess.post(url, json=payload, headers={"referer": URL_QC}, timeout=15)
        return r.json()

    def fetch_qc_item_no(self, asn: str, sku: str, qc_task_id: str = "") -> str:
        try:
            params = f"inbound_id={asn}&sku_id={sku}&pageno=1&count=100"
            if qc_task_id:
                params += f"&task_id={qc_task_id}"
            url = f"{WMS_BASE}/api/apps/process/returninbound/judge/search_sku_checked_list?{params}"
            resp = self.sess.get(url, timeout=12).json()
            if self.is_ok(resp):
                lst = resp.get("data", {}).get("list", [])
                if lst:
                    return lst[0].get("qc_item_no", "")
        except Exception:
            pass
        return ""

    def judging_init(self, sheet_id: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/judge/scan_sheet_id"
            return self.sess.post(url, json={"sheet_id": sheet_id, "pageno": 1, "count": 1000}, headers={"referer": URL_QC}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def judging_scan_sku(self, asn: str, sku: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/judge/scan_sku_id"
            return self.sess.post(url, json={"inbound_id": asn, "sku_id": sku}, headers={"referer": URL_QC}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def scan_device_id(self, box_id: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/scan_device_id"
            return self.sess.post(url, json={"device_id": box_id}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def scan_receiving_sheet_id(self, sheet_id: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/scan_sheet_id"
            return self.sess.post(url, json={"sheet_id": sheet_id}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def receiving_scan_sku(self, asn: str, sku: str, box_id: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/scan_sku_id"
            return self.sess.post(url, json={"device_id": box_id, "inbound_id": asn, "sku_id": sku}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def judging_submit(self, target_id: str, sku: str, qc_item_no: str = "") -> dict:
        url = f"{WMS_BASE}/api/apps/process/returninbound/judge/next_item_judge"
        payload = {
            "pageno": 1,
            "count": 1000,
            "inbound_id": target_id,
            "sku_id": sku,
            "qc_item_no": qc_item_no,
            "is_skip_judge_result": True,
            "claim_images": [],
            "dispute_reason_code": None,
            "need_3pl_claim": 0,
            "suggest_follow_up": 4,
            "follow_up": 4,
            "follow_up_remark": ""
        }
        r = self.sess.post(url, json=payload, headers={"referer": URL_QC}, timeout=15)
        return r.json()

    def judging_confirm(self, target_id: str) -> dict:
        url = f"{WMS_BASE}/api/apps/process/returninbound/judge/confirm_judge"
        r = self.sess.post(url, json={"inbound_id": target_id}, headers={"referer": URL_QC}, timeout=15)
        return r.json()

    def select_receiving_asn(self, asn: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/select_receiving_asn"
            return self.sess.post(url, json={"inbound_id": asn}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def get_receive_item_no(self, asn: str, sku: str) -> str:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id={asn}&sku_id={sku}&pageno=1&count=100"
            resp = self.sess.get(url, timeout=12).json()
            if self.is_ok(resp):
                lst = resp.get("data", {}).get("list", [])
                if lst:
                    return lst[0].get("item_no", "")
        except Exception:
            pass
        return ""

    def receive(self, target_id: str, sku: str, qty: int, box_id: str, item_no: str = "") -> dict:
        url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/save_received_item"
        payload = {
            "device_id": box_id,
            "inbound_id": target_id,
            "item_no": item_no,
            "sku_id": sku,
            "qty": qty,
            "uid_list": []
        }
        r = self.sess.post(url, json=payload, headers={"referer": URL_RECEIVE}, timeout=15)
        return r.json()


def get_client(wh_code: str = "VNDL") -> Optional[WMSApiClient]:
    cfg = load_config()
    cookie_str = cfg.get("cookie", "")
    if not cookie_str:
        return None
    cookies = parse_cookie_str(cookie_str)
    csrf = cookies.get("csrftoken", "")
    patterns = load_patterns()
    return WMSApiClient(cookies, csrf, patterns, wh_code or cfg.get("warehouse", "VNDL"))


# =============================================================================
# FASTAPI APP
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
async def get_bookmarklet_js():
    file_path = os.path.join(STATIC_DIR, "autofd_bookmarklet.js")
    if os.path.exists(file_path):
        from fastapi.responses import FileResponse
        response = FileResponse(file_path, media_type="application/javascript")
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
        return response
    raise HTTPException(status_code=404, detail="Bookmarklet not found")

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/", response_class=HTMLResponse)
async def serve_index():
    index_file = os.path.join(CURRENT_DIR, "index.html")
    if os.path.exists(index_file):
        with open(index_file, "r", encoding="utf-8") as f:
            return HTMLResponse(content=f.read())
    return HTMLResponse("<h1>Auto Fail Delivery - index.html not found</h1>", status_code=404)


# =============================================================================
# CENTRAL HUB AUTH VERIFICATION FOR BOOKMARKLET HUD
# =============================================================================
CENTRAL_DIR = os.path.join(os.path.dirname(CURRENT_DIR), "Central_Hub")
if os.path.exists(CENTRAL_DIR) and CENTRAL_DIR not in sys.path:
    sys.path.insert(0, CENTRAL_DIR)

try:
    import auth as central_auth
except Exception:
    central_auth = None


class BookmarkletLoginRequest(BaseModel):
    email: str
    password: str


class BookmarkletTokenRequest(BaseModel):
    token: str


def has_autofd_permission(perms: dict) -> bool:
    if not perms:
        return False
    if perms.get("central_hub") == "admin":
        return True
    if "autofd" in perms:
        return True
    if "return" in perms:
        return True
    return False


@app.post("/api/auth/verify_login")
async def verify_bookmarklet_login(req: BookmarkletLoginRequest):
    email = req.email.strip().lower()
    plain_password = req.password

    db_file = os.path.join(CENTRAL_DIR, "central_users.db")
    if not os.path.exists(db_file):
        return JSONResponse({"success": False, "message": "Không tìm thấy cơ sở dữ liệu Central Hub!"}, status_code=500)

    try:
        conn = sqlite3.connect(db_file)
        conn.row_factory = sqlite3.Row
        c = conn.cursor()
        c.execute("SELECT id, email, password, status FROM users WHERE LOWER(email)=?", (email,))
        user = c.fetchone()

        if not user:
            conn.close()
            return JSONResponse({"success": False, "message": "Email hoặc mật khẩu không chính xác!"}, status_code=401)

        if user["status"] != "active":
            conn.close()
            return JSONResponse({"success": False, "message": "Tài khoản của bạn đã bị khóa hoặc ngừng kích hoạt!"}, status_code=403)

        # Check password
        pw_ok = False
        if central_auth:
            pw_ok = central_auth.verify_password(plain_password, user["password"])
        else:
            import bcrypt
            pw_ok = bcrypt.checkpw(plain_password.encode("utf-8"), user["password"].encode("utf-8"))

        if not pw_ok:
            conn.close()
            return JSONResponse({"success": False, "message": "Email hoặc mật khẩu không chính xác!"}, status_code=401)

        c.execute("SELECT project, role FROM permissions WHERE user_id=?", (user["id"],))
        perms = {row["project"]: row["role"] for row in c.fetchall()}
        conn.close()

        if not has_autofd_permission(perms):
            return JSONResponse({
                "success": False,
                "message": f"Tài khoản {email} chưa được cấp quyền sử dụng Tool Auto Fail Delivery trên Central Hub. Vui lòng liên hệ Admin!"
            }, status_code=403)

        # Generate JWT token
        import jwt
        token_data = {
            "sub": user["email"],
            "id": user["id"],
            "permissions": perms,
            "exp": datetime.utcnow() + timedelta(days=7)
        }
        secret = getattr(central_auth, "SECRET_KEY", "shopee_central_hub_super_secret")
        algorithm = getattr(central_auth, "ALGORITHM", "HS256")
        token = jwt.encode(token_data, secret, algorithm=algorithm)

        role_desc = "Admin" if perms.get("central_hub") == "admin" else (perms.get("autofd") or perms.get("return") or "User")

        return {
            "success": True,
            "email": user["email"],
            "role": role_desc,
            "token": token,
            "message": "Đăng nhập và xác thực thành công!"
        }
    except Exception as e:
        return JSONResponse({"success": False, "message": f"Lỗi xác thực: {str(e)}"}, status_code=500)


@app.post("/api/auth/verify_token")
async def verify_bookmarklet_token(req: BookmarkletTokenRequest):
    token = req.token
    if not token:
        return JSONResponse({"success": False, "message": "Token trống"}, status_code=401)

    try:
        import jwt
        secret = getattr(central_auth, "SECRET_KEY", "shopee_central_hub_super_secret")
        algorithm = getattr(central_auth, "ALGORITHM", "HS256")
        payload = jwt.decode(token, secret, algorithms=[algorithm])
        email = payload.get("sub", "").strip().lower()

        db_file = os.path.join(CENTRAL_DIR, "central_users.db")
        conn = sqlite3.connect(db_file)
        conn.row_factory = sqlite3.Row
        c = conn.cursor()
        c.execute("SELECT id, email, status FROM users WHERE LOWER(email)=?", (email,))
        user = c.fetchone()
        if not user or user["status"] != "active":
            conn.close()
            return JSONResponse({"success": False, "message": "Tài khoản không hoạt động"}, status_code=401)

        c.execute("SELECT project, role FROM permissions WHERE user_id=?", (user["id"],))
        perms = {row["project"]: row["role"] for row in c.fetchall()}
        conn.close()

        if not has_autofd_permission(perms):
            return JSONResponse({"success": False, "message": "Tài khoản chưa được cấp quyền Auto Fail Delivery"}, status_code=403)

        role_desc = "Admin" if perms.get("central_hub") == "admin" else (perms.get("autofd") or perms.get("return") or "User")

        return {
            "success": True,
            "email": user["email"],
            "role": role_desc,
            "permissions": perms
        }
    except Exception as e:
        return JSONResponse({"success": False, "message": f"Token hết hạn hoặc không hợp lệ: {str(e)}"}, status_code=401)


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
        "warehouse": cfg.get("warehouse", "VNDL")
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
        "patterns": list(patterns.keys())
    }


class SessionPayload(BaseModel):
    cookie: str
    warehouse: Optional[str] = "VNDL"


@app.post("/api/session")
async def update_session(payload: SessionPayload):
    try:
        data = {"cookie": payload.cookie.strip(), "warehouse": (payload.warehouse or "VNDL").strip().upper()}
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


@app.get("/api/get_intransit_db")
async def get_intransit_db(warehouse: str = "VNDL", limit: int = 1500, status: Optional[str] = None):
    """Truy vấn dữ liệu In-Transit từ CSDL SQLite Return_Inbound.db."""
    db_paths = [
        r"C:\NHAN\Databases\Return_Inbound.db",
        os.path.join(os.path.dirname(os.path.dirname(CURRENT_DIR)), "Databases", "Return_Inbound.db")
    ]
    target_db = None
    for p in db_paths:
        if os.path.exists(p):
            target_db = p
            break

    if not target_db:
        return {"status": "error", "message": "Không tìm thấy cơ sở dữ liệu Return_Inbound.db trên hệ thống"}

    wh_code = warehouse.strip().upper()
    try:
        conn = sqlite3.connect(target_db)
        c = conn.cursor()

        if status:
            c.execute(
                "SELECT tracking_number, sku, return_qty, box_id, status FROM return_inbound_orders WHERE whs_id = ? AND status = ? ORDER BY id DESC LIMIT ?",
                (wh_code, status, limit)
            )
        else:
            # Ưu tiên lấy các đơn đang trong luồng xử lý chưa hoàn tất (Pending, Checking, Putting)
            c.execute(
                "SELECT tracking_number, sku, return_qty, box_id, status FROM return_inbound_orders WHERE whs_id = ? AND status IN ('Pending', 'Checking', 'Putting') ORDER BY id DESC LIMIT ?",
                (wh_code, limit)
            )
            rows = c.fetchall()
            if len(rows) < 20:
                # Nếu không có đơn pending, lấy các đơn gần đây nhất của kho
                c.execute(
                    "SELECT tracking_number, sku, return_qty, box_id, status FROM return_inbound_orders WHERE whs_id = ? ORDER BY id DESC LIMIT ?",
                    (wh_code, limit)
                )

        rows = c.fetchall()
        conn.close()

        orders = {}
        total_skus = 0
        for r in rows:
            tracking, sku, qty, box, st = r
            if not tracking or not sku:
                continue
            tracking = str(tracking).strip()
            sku = str(sku).strip().toUpperCase() if hasattr(str(sku), 'toUpperCase') else str(sku).strip().upper()
            try:
                qty_val = int(qty) if qty else 1
            except Exception:
                qty_val = 1

            if tracking not in orders:
                orders[tracking] = {"asn": "", "items": [], "status": st or "In-Transit"}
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


@app.post("/api/parse_in_transit")
async def parse_in_transit(file: UploadFile = File(...)):
    """Đọc file Excel In-Transit (cả định dạng WMS thô hoặc định dạng chuẩn)."""
    try:
        content = await file.read()
        df = pd.read_excel(io.BytesIO(content), header=0)

        df_work = pd.DataFrame()
        upc_map = {}

        if len(df.columns) >= 40:
            # File raw WMS export: col 15 is tracking, col 32 is sku, col 41 is return_qty
            df_work = pd.DataFrame({
                "tracking": df.iloc[:, 15].astype(str).str.strip(),
                "sku": df.iloc[:, 32].astype(str).str.strip(),
                "return_qty": pd.to_numeric(df.iloc[:, 41], errors="coerce").fillna(0).astype(int),
            })
            for _, row in df.iterrows():
                try:
                    sku = str(row.iloc[32]).strip()
                    if not sku or sku == "nan":
                        continue
                    for col_idx in (38, 39, 40):
                        if col_idx < len(row):
                            val = str(row.iloc[col_idx]).strip()
                            if val and val != "nan":
                                for part in str(val).split(","):
                                    p = part.strip()
                                    if p:
                                        upc_map[p] = sku
                except Exception:
                    pass
        else:
            # Standard template: tracking, sku, return_qty
            cols = [str(c).strip().lower() for c in df.columns]
            t_col = next((c for c in df.columns if any(k in str(c).lower() for k in ["tracking", "sheet", "mã vận đơn", "asn"])), df.columns[0])
            s_col = next((c for c in df.columns if any(k in str(c).lower() for k in ["sku", "item"])), df.columns[1] if len(df.columns) > 1 else df.columns[0])
            q_col = next((c for c in df.columns if any(k in str(c).lower() for k in ["qty", "số lượng", "return_qty"])), df.columns[2] if len(df.columns) > 2 else None)

            df_work = pd.DataFrame({
                "tracking": df[t_col].astype(str).str.strip(),
                "sku": df[s_col].astype(str).str.strip(),
                "return_qty": pd.to_numeric(df[q_col], errors="coerce").fillna(1).astype(int) if q_col else 1,
            })

        df_work = df_work[
            df_work["tracking"].notna() &
            (df_work["tracking"] != "") &
            (df_work["tracking"].str.lower() != "nan")
        ]

        agg = {}
        for _, row in df_work.iterrows():
            key = (row["tracking"], row["sku"])
            agg[key] = agg.get(key, 0) + int(row["return_qty"])

        expected = {}
        order_list = []
        for (t, s), q in agg.items():
            expected.setdefault(t, []).append({"sku": s, "return_qty": q})
            order_list.append({"tracking": t, "sku": s, "return_qty": q})

        return {
            "status": "ok",
            "filename": file.filename,
            "total_orders": len(expected),
            "total_skus": sum(len(v) for v in expected.values()),
            "order_list": order_list,
            "expected_data": expected,
            "upc_map": upc_map
        }
    except Exception as e:
        return JSONResponse({"status": "error", "message": f"Lỗi đọc file Excel: {str(e)}"}, status_code=400)


# =============================================================================
# RUNNING ENDPOINTS
# =============================================================================
class ArrivingSinglePayload(BaseModel):
    tracking: str
    wh_code: Optional[str] = "VNDL"
    carrier: Optional[str] = ""
    order_status: Optional[str] = "Good"


@app.post("/api/arriving_single")
async def run_arriving_single(payload: ArrivingSinglePayload):
    client = get_client(payload.wh_code)
    if not client:
        return JSONResponse({"status": "error", "message": "Chưa nạp WMS Cookie/Session! Vui lòng bấm 'Cập nhật Session'."}, status_code=400)

    carrier = payload.carrier or detect_carrier(payload.tracking)
    res = client.arriving(payload.tracking, status_type=payload.order_status)
    res["carrier"] = carrier
    res["tracking"] = payload.tracking
    return res


class QcReceiveSinglePayload(BaseModel):
    tracking: str
    sku: str
    qty: int = 1
    box_id: str
    wh_code: Optional[str] = "VNDL"


@app.post("/api/qc_receive_single")
async def run_qc_receive_single(payload: QcReceiveSinglePayload):
    client = get_client(payload.wh_code)
    if not client:
        return JSONResponse({"status": "error", "message": "Chưa nạp WMS Cookie/Session!"}, status_code=400)

    tracking = payload.tracking.strip()
    sku = payload.sku.strip()
    qty = payload.qty
    box_id = payload.box_id.strip()

    if not box_id:
        return JSONResponse({"status": "error", "message": "Mã Box ID không được để trống!"}, status_code=400)

    try:
        # 1. Tra cứu ASN & QC task ID
        asn, qc_task_id = client.fetch_task_ids(tracking)
        target_id = asn if asn else tracking

        # 2. QC Scan
        qc_scan_res = client.qc_scan(target_id, sku, qty, task_id=qc_task_id)

        # 3. QC Complete
        qc_comp_res = client.qc_complete(target_id, task_id=qc_task_id)

        # 4. Initialize Judge & Scan SKU
        client.judging_init(tracking)
        client.judging_init(target_id)
        client.judging_scan_sku(target_id, sku)

        # 5. Fetch qc_item_no & Submit Judge
        qc_item_no = client.fetch_qc_item_no(target_id, sku, qc_task_id)
        judge_sub_res = client.judging_submit(target_id, sku, qc_item_no=qc_item_no)

        # 6. Judging Confirm
        judge_conf_res = client.judging_confirm(target_id)

        # 7. Select Receiving ASN (Bind Device + Scan Sheet ID first)
        client.scan_device_id(box_id)
        client.scan_receiving_sheet_id(tracking)
        client.scan_receiving_sheet_id(target_id)
        client.select_receiving_asn(target_id)

        # 8. Scan SKU in Receiving & Get Receive Item No
        client.receiving_scan_sku(target_id, sku, box_id)
        item_no = client.get_receive_item_no(target_id, sku)

        # 9. Mass Receive
        rcv_res = client.receive(target_id, sku, qty, box_id, item_no=item_no)

        if client.is_ok(rcv_res):
            return {
                "status": "ok",
                "message": f"Hoàn tất QC → Judging → Receive vào Box {box_id}",
                "target_id": target_id,
                "box_id": box_id
            }
        else:
            return {
                "status": "error",
                "message": f"Lỗi Receive: {rcv_res.get('message', 'Không nhận được hàng')}",
                "raw": rcv_res
            }
    except Exception as e:
        return JSONResponse({"status": "error", "message": str(e)}, status_code=500)


class ExportPayload(BaseModel):
    title: str = "Report"
    columns: List[str]
    rows: List[List[Any]]


@app.post("/api/export_excel")
async def export_excel(payload: ExportPayload):
    """Xuất danh sách đơn hàng sang file Excel định dạng đẹp."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = payload.title[:30]

    # Header
    ws.append(payload.columns)
    for col_idx in range(1, len(payload.columns) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.font = openpyxl.styles.Font(bold=True, color="FFFFFF")
        cell.fill = openpyxl.styles.PatternFill(start_color="EA580C", end_color="EA580C", fill_type="solid")
        cell.alignment = openpyxl.styles.Alignment(horizontal="center", vertical="center")

    for row in payload.rows:
        ws.append(row)

    # Format text
    for col in ws.columns:
        col_letter = openpyxl.utils.get_column_letter(col[0].column)
        ws.column_dimensions[col_letter].width = 24
        for cell in col:
            cell.number_format = '@'

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)

    filename = f"{payload.title.replace(' ', '_')}_{time.strftime('%Y%m%d_%H%M%S')}.xlsx"
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


@app.get("/api/template")
async def download_template():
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


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8005)

