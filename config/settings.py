"""Cấu hình trung tâm, đường dẫn chuẩn và hằng số dùng chung cho Auto Fail Delivery."""

import json
import os
import re
import sys
import threading
import time
import types
import typing
import warnings

# =============================================================================
# 1. TƯƠNG THÍCH PYTHON 3.14+ (nếu thiếu gói typing_extensions rời)
# =============================================================================
try:
    import typing_extensions  # noqa: F401
except ImportError:
    _te = types.ModuleType("typing_extensions")
    for _k in dir(typing):
        setattr(_te, _k, getattr(typing, _k))

    class _Sentinel:
        def __init__(self, *args, **kwargs):
            pass

    _te.Sentinel = _Sentinel
    _te.NoExtraItems = _Sentinel("NoExtraItems")
    _te.deprecated = getattr(warnings, "deprecated", lambda *a, **kw: (lambda f: f))
    _te.Doc = lambda x: x
    if hasattr(typing, "_TypedDictMeta"):
        _orig_td_new = typing._TypedDictMeta.__new__

        def _patched_td_new(cls, name, bases, ns, total=True, **kwargs):
            return _orig_td_new(cls, name, bases, ns, total=total)

        typing._TypedDictMeta.__new__ = _patched_td_new
    sys.modules["typing_extensions"] = _te

# =============================================================================
# 2. THƯ MỤC & ĐƯỜNG DẪN CHUẨN (tương thích cả chạy Python gốc lẫn PyInstaller .exe)
# =============================================================================
IS_FROZEN = bool(getattr(sys, "frozen", False))
if IS_FROZEN:
    PROJECT_ROOT = os.path.dirname(os.path.abspath(sys.executable))
    BUNDLE_ROOT = getattr(sys, "_MEIPASS", PROJECT_ROOT)
else:
    PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    BUNDLE_ROOT = PROJECT_ROOT

CONFIG_DIR = os.path.join(PROJECT_ROOT, "config")
BUNDLED_CONFIG_DIR = os.path.join(BUNDLE_ROOT, "config")
DATA_DIR = os.path.join(PROJECT_ROOT, "data")
LOGS_DIR = os.path.join(DATA_DIR, "logs")
STATIC_DIR = os.path.join(BUNDLE_ROOT, "static")
MODULES_DIR = os.path.join(STATIC_DIR, "modules")
WEB_TEMPLATES_DIR = os.path.join(BUNDLE_ROOT, "web", "templates")
DESKTOP_STYLES_DIR = os.path.join(BUNDLE_ROOT, "desktop", "styles")
DOCS_DIR = os.path.join(BUNDLE_ROOT, "docs")

for _d in (CONFIG_DIR, DATA_DIR, LOGS_DIR):
    os.makedirs(_d, exist_ok=True)
if not IS_FROZEN:
    for _d in (STATIC_DIR, MODULES_DIR):
        os.makedirs(_d, exist_ok=True)

# Giữ tên cũ CURRENT_DIR để tương thích với các module Web hiện hữu
CURRENT_DIR = PROJECT_ROOT


def _load_dotenv_file(env_path: str) -> None:
    """Đọc file .env đơn giản (không cần thư viện ngoài); biến môi trường hệ thống vẫn được ưu tiên."""
    if not os.path.isfile(env_path):
        return
    try:
        with open(env_path, "r", encoding="utf-8") as f:
            for raw in f:
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                key = k.strip()
                val = v.strip().strip('"').strip("'")
                if key:
                    os.environ.setdefault(key, val)
    except Exception:
        pass


_load_dotenv_file(os.path.join(PROJECT_ROOT, ".env"))


def _resolve_runtime_file(preferred_path: str, legacy_candidates: list, example_path: str = "") -> str:
    """
    Ưu tiên file ở vị trí chuẩn (config/ hoặc data/).
    Nếu chưa tồn tại nhưng còn file cũ từ phiên bản trước, tự động đọc fallback hoặc sao chép sang vị trí mới.
    """
    if os.path.exists(preferred_path):
        return preferred_path

    for legacy in legacy_candidates:
        if legacy and os.path.exists(legacy):
            try:
                os.makedirs(os.path.dirname(preferred_path), exist_ok=True)
                with open(legacy, "r", encoding="utf-8") as src:
                    content = src.read()
                with open(preferred_path, "w", encoding="utf-8") as dst:
                    dst.write(content)
                return preferred_path
            except Exception:
                return legacy

    if example_path and os.path.exists(example_path):
        try:
            os.makedirs(os.path.dirname(preferred_path), exist_ok=True)
            with open(example_path, "r", encoding="utf-8") as src:
                content = src.read()
            with open(preferred_path, "w", encoding="utf-8") as dst:
                dst.write(content)
        except Exception:
            pass

    return preferred_path


_LEGACY_TOOL_DIR = os.path.join(os.path.dirname(os.path.dirname(PROJECT_ROOT)), "TOOL", "auto_fd")

CONFIG_EXAMPLE_PATH = os.path.join(BUNDLED_CONFIG_DIR, "config.example.json")
PATTERNS_EXAMPLE_PATH = os.path.join(BUNDLED_CONFIG_DIR, "api_patterns.example.json")
SKU_BLOCK_EXAMPLE_PATH = os.path.join(BUNDLED_CONFIG_DIR, "sku_block.example.json")

CONFIG_PATH = _resolve_runtime_file(
    os.path.join(CONFIG_DIR, "config.json"),
    [
        os.path.join(PROJECT_ROOT, "config.json"),
        os.path.join(_LEGACY_TOOL_DIR, "config.json"),
    ],
)

PATTERNS_PATH = _resolve_runtime_file(
    os.path.join(CONFIG_DIR, "api_patterns.json"),
    [
        os.path.join(PROJECT_ROOT, "api_patterns.json"),
        os.path.join(_LEGACY_TOOL_DIR, "api_patterns.json"),
    ],
    example_path=PATTERNS_EXAMPLE_PATH,
)

SKU_BLOCK_PATH = _resolve_runtime_file(
    os.path.join(CONFIG_DIR, "sku_block.json"),
    [os.path.join(PROJECT_ROOT, "sku_block.json")],
    example_path=SKU_BLOCK_EXAMPLE_PATH,
)

SCANNED_HISTORY_PATH = _resolve_runtime_file(
    os.path.join(DATA_DIR, "scanned_orders_history.json"),
    [os.path.join(PROJECT_ROOT, "scanned_orders_history.json")],
)

SESSION_CACHE_PATH = _resolve_runtime_file(
    os.path.join(DATA_DIR, "wms_session_cache.json"),
    [os.path.join(PROJECT_ROOT, "wms_session_cache.json")],
)

PROFILE_DIR = os.path.join(DATA_DIR, "wms_chrome_profile")
if not os.path.exists(PROFILE_DIR):
    _legacy_profile = os.path.join(PROJECT_ROOT, "wms_chrome_profile")
    if os.path.exists(_legacy_profile):
        PROFILE_DIR = _legacy_profile

RUNTIME_LOG_PATH = os.path.join(LOGS_DIR, "app_runtime.log")
QSS_STYLE_PATH = os.path.join(DESKTOP_STYLES_DIR, "style_pyside.qss")

# Biến môi trường cấu hình Server & Đường dẫn liên kết
SERVER_HOST = os.getenv("AFD_HOST", "127.0.0.1")
try:
    SERVER_PORT = int(os.getenv("AFD_PORT", "8005"))
except ValueError:
    SERVER_PORT = 8005

CENTRAL_HUB_DIR = os.getenv("AFD_CENTRAL_HUB_DIR") or os.path.join(os.path.dirname(PROJECT_ROOT), "Central_Hub")
RETURN_INBOUND_DB_PATH = os.getenv("AFD_DB_PATH", "").strip()


def _env_int(name: str, default: int, min_val: int = 1, max_val: int = 32) -> int:
    try:
        v = int(os.getenv(name, str(default)))
        return max(min_val, min(max_val, v))
    except Exception:
        return default


# Cấu hình Turbo 3-Wave & Retry mặc định (an toàn cho Shopee WMS)
TURBO_QC_WORKERS = _env_int("AFD_QC_WORKERS", 5, 1, 16)
TURBO_JUDGE_WORKERS = _env_int("AFD_JUDGE_WORKERS", 5, 1, 16)
TURBO_RECEIVE_WORKERS = _env_int("AFD_RECEIVE_WORKERS", 2, 1, 8)
TURBO_GLOBAL_MAX_WORKERS = _env_int("AFD_GLOBAL_MAX_WORKERS", 10, 1, 32)
TURBO_MAX_RETRIES = _env_int("AFD_MAX_RETRIES", 4, 0, 6)
TURBO_LOOKUP_WORKERS = _env_int("AFD_LOOKUP_WORKERS", 5, 1, 12)
try:
    TURBO_RETRY_BACKOFF_SEC = max(0.3, float(os.getenv("AFD_RETRY_BACKOFF_SEC", "1.5")))
except Exception:
    TURBO_RETRY_BACKOFF_SEC = 1.5

_CONFIG_IO_LOCK = threading.Lock()
_BUNDLE_LOCK = threading.Lock()
_BUNDLE_CACHE = {"sig": None, "content": ""}


def atomic_write_text(file_path: str, content: str, retries: int = 4) -> None:
    """Ghi file nguyên tử qua tệp tạm + os.replace() kèm retry ngắn cho Windows."""
    parent = os.path.dirname(file_path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    tmp_path = f"{file_path}.{threading.get_ident()}.tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        f.write(content)
    last_err = None
    for attempt in range(retries):
        try:
            os.replace(tmp_path, file_path)
            return
        except PermissionError as exc:
            last_err = exc
            time.sleep(0.05 * (attempt + 1))
        except Exception as exc:
            last_err = exc
            break
    try:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
    except Exception:
        pass
    if last_err is not None:
        raise last_err

# =============================================================================
# 3. KIỂM TRA THƯ VIỆN TÙY CHỌN (Dùng chung cho Desktop & Core)
# =============================================================================
try:
    import customtkinter as ctk
    CTK_OK = True
except ImportError:
    ctk = None
    CTK_OK = False

try:
    import pandas as pd
    PANDAS_OK = True
except ImportError:
    pd = None
    PANDAS_OK = False

try:
    import requests
    REQUESTS_OK = True
except ImportError:
    requests = None
    REQUESTS_OK = False

try:
    from playwright.sync_api import sync_playwright
    PLAYWRIGHT_OK = True
except ImportError:
    sync_playwright = None
    PLAYWRIGHT_OK = False

try:
    import winsound
    WINSOUND_OK = True
except ImportError:
    winsound = None
    WINSOUND_OK = False

# =============================================================================
# 4. HẰNG SỐ SHOPEE WMS & MẪU API MẶC ĐỊNH
# =============================================================================
WMS_BASE = "https://wms.ssc.shopee.vn"
URL_ARRIVING = f"{WMS_BASE}/v2/returninbound/arrving"
URL_QC = f"{WMS_BASE}/v2/returninbound/qc"
URL_RECEIVE = f"{WMS_BASE}/v2/returninbound/rimassreceive"
URL_JUDGE = f"{WMS_BASE}/v2/returninbound/judge"
URL_JUDGING = f"{WMS_BASE}/v2/returninbound/judging"

REQUIRED_PATTERNS = [
    "arriving",
    "qc_scan",
    "qc_complete",
    "judging_submit",
    "judging_confirm",
    "receive",
]

DEFAULT_PATTERNS = {
    "arriving": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/arrival/scan_sheet_id",
        "method": "POST",
        "sample_payload": {},
    },
    "qc_scan": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/riqc/save_qc_batch",
        "method": "POST",
        "sample_payload": {
            "sku_quality": 0,
            "lifecycle": 0,
            "return_qc_images": [],
            "return_qc_videos": [],
            "return_qc_check_list": [],
            "return_reason": 0,
        },
    },
    "qc_complete": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/riqc/complete_qc_task",
        "method": "POST",
        "sample_payload": {
            "task_id": "",
            "return_reason": 0,
        },
    },
    "qc_confirm_auto_judge": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/riqc/confirm_auto_judge",
        "method": "POST",
        "sample_payload": {
            "inbound_id": "",
            "auto_judge_item_list": [],
        },
    },
    "judging_submit": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/judge/next_item_judge",
        "method": "POST",
        "sample_payload": {
            "pageno": 1,
            "count": 1000,
            "is_skip_judge_result": True,
            "claim_images": [],
            "suggest_follow_up": 4,
            "follow_up": 4,
            "judge_result": 0,
            "is_fast_flow": 0,
        },
    },
    "judging_confirm": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/judge/confirm_judge",
        "method": "POST",
        "sample_payload": {},
    },
    "receive": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/receiving/save_received_item",
        "method": "POST",
        "sample_payload": {},
    },
}

CARRIER_PREFIXES = {
    "SPX": ["SPX", "SPCR", "SHP", "SPL", "SIN", "SP", "VN", "SI"],
    "WH": ["GYR", "RI", "WH", "RV"],
    "GHN": ["GHN", "S-G", "SOC", "NL", "G"],
}

# =============================================================================
# 4B. CẤU HÌNH CHẤT LƯỢNG QC (GOOD / DAMAGE) & QUY TẮC RỔ LẺ / RỔ CHẴN
# (Trích xuất chuẩn 1:1 từ Shopee WMS returninbound/enums & domain/enums)
# =============================================================================
DEFAULT_DAMAGE_TYPE = 6    # Physical Damage - 3PL Error
DEFAULT_DAMAGE_DEGREE = 1  # Minor (1%-10%)

DAMAGE_TYPES = [
    (6, "6 - Physical Damage - 3PL Error (Lỗi 3PL vận chuyển)"),
    (7, "7 - Physical Damage (Hư hỏng vật lý chung)"),
    (21, "21 - Outer packaging damage (Hư hỏng hộp ngoài)"),
    (14, "14 - Packaging Breakage (Rách / vỡ bao bì)"),
    (13, "13 - Product Breakage (Bể vỡ sản phẩm)"),
    (5, "5 - Physical Damage - WH Error (Lỗi Kho)"),
    (10, "10 - Physical damage - Seller Error (Lỗi Seller)"),
    (11, "11 - Physical damage - Buyer Error (Lỗi Buyer)"),
    (2, "2 - Manufacturing Defect (Lỗi nhà sản xuất)"),
    (3, "3 - Expiring (Sắp hết hạn)"),
    (4, "4 - Expired (Hết hạn sử dụng)"),
    (15, "15 - Tags & Labels Missing (Mất tem / nhãn)"),
    (16, "16 - Lack of Parts (Thiếu linh kiện / phụ kiện)"),
    (17, "17 - Unsealed (Mất niêm phong / Đã khui)"),
    (18, "18 - Wrong Item (Sai sản phẩm)"),
    (8, "8 - Received Wrong Return Product (Nhận sai hàng hoàn)"),
    (23, "23 - Received products in used condition (Hàng đã qua sử dụng)"),
    (20, "20 - Shortage (Thiếu hàng)"),
    (22, "22 - Missing Item (Mất hàng)"),
    (12, "12 - Surplus (Dư hàng)"),
    (1, "1 - Cannot QC (Không thể QC)"),
    (19, "19 - Others (Khác)"),
]

DAMAGE_TYPE_MAP = {code: label for code, label in DAMAGE_TYPES}
DAMAGE_TYPE_SHORT_MAP = {
    6: "3PL Error",
    7: "Physical",
    21: "Hộp ngoài",
    14: "Rách bao bì",
    13: "Bể vỡ SP",
    5: "WH Error",
    10: "Seller Error",
    11: "Buyer Error",
    2: "Lỗi NSX",
    3: "Sắp hết hạn",
    4: "Hết hạn",
    15: "Mất tem",
    16: "Thiếu PK",
    17: "Đã khui",
    18: "Sai SP",
    8: "Sai hàng hoàn",
    23: "Đã sử dụng",
    20: "Thiếu hàng",
    22: "Mất hàng",
    12: "Dư hàng",
    1: "Cannot QC",
    19: "Khác",
}

DAMAGE_DEGREES = [
    (1, "1 - Minor (1%-10%)"),
    (2, "2 - Minor (11%-20%)"),
    (3, "3 - Moderate (21%-30%)"),
    (4, "4 - Moderate (31%-40%)"),
    (5, "5 - Major (41%-50%)"),
    (6, "6 - Major (51%-60%)"),
    (7, "7 - Severe (61%-70%)"),
    (8, "8 - Severe (71%-80%)"),
    (9, "9 - Critical (81%-90%)"),
    (10, "10 - Critical (91%-100%)"),
]

DAMAGE_DEGREE_MAP = {code: label for code, label in DAMAGE_DEGREES}
DAMAGE_DEGREE_SHORT_MAP = {
    1: "1-10%",
    2: "11-20%",
    3: "21-30%",
    4: "31-40%",
    5: "41-50%",
    6: "51-60%",
    7: "61-70%",
    8: "71-80%",
    9: "81-90%",
    10: "91-100%",
}

REMARK_QUICK_PRESETS = [
    "Hư hỏng 3PL",
    "Móp hộp",
    "Rách bao bì",
    "Bể vỡ",
    "Chảy nước",
]

# Rổ Lẻ = Hàng GOOD (sku_quality = 0) | Rổ Chẵn = Hàng DAMAGE (sku_quality = 1)
GOOD_BOX_PRESETS = {
    "VNDL": ["RIB00123", "RIB00125", "RIB00127", "RIB00129"],
    "VNDB": ["RIB00301", "RIB00711", "RIB00713", "RIB00715", "RIB00717", "RIB00719"],
}

DAMAGE_BOX_PRESETS = {
    "VNDL": ["RIB00124", "RIB00126", "RIB00128", "RIB00130"],
    "VNDB": ["RIB00302", "RIB00712", "RIB00714", "RIB00716", "RIB00718", "RIB00720"],
}


def get_box_parity(box_id: str) -> str:
    """Kiểm tra mã Box là số LẺ ('ODD' -> Good) hay số CHẴN ('EVEN' -> Damage)."""
    clean = str(box_id or "").strip().upper()
    if not clean:
        return "UNKNOWN"
    m = re.search(r"(\d+)$", clean)
    if not m:
        digits = re.findall(r"\d", clean)
        if not digits:
            return "UNKNOWN"
        last_num = int(digits[-1])
    else:
        last_num = int(m.group(1))
    return "EVEN" if (last_num % 2 == 0) else "ODD"


def suggest_paired_box(box_id: str, to_damage: bool = True, wh_code: str = "VNDL") -> str:
    """Gợi ý mã Rổ Chẵn (Damage) đi cặp với Rổ Lẻ (Good) hoặc ngược lại."""
    wh = str(wh_code or "VNDL").strip().upper()
    presets = DAMAGE_BOX_PRESETS if to_damage else GOOD_BOX_PRESETS
    default_list = presets.get(wh) or presets["VNDL"]
    clean = str(box_id or "").strip().upper()
    m = re.match(r"^(.*?)(\d+)$", clean)
    if not m:
        return default_list[0]
    prefix, num_str = m.group(1), m.group(2)
    num_val = int(num_str)
    if to_damage:
        target_num = num_val if (num_val % 2 == 0) else (num_val + 1)
    else:
        target_num = num_val if (num_val % 2 == 1) else max(1, num_val - 1)
    return f"{prefix}{str(target_num).zfill(len(num_str))}"


def validate_box_for_quality_mode(box_id: str, is_damage_mode: bool, wh_code: str = "VNDL") -> tuple:
    """
    Kiểm tra mã Box có khớp với trang hiện tại không (Good = Rổ Lẻ, Damage = Rổ Chẵn).
    Trả về: (is_valid: bool, error_message: str, suggested_box: str)
    """
    clean = str(box_id or "").strip().upper()
    if not clean:
        return True, "", ""
    wh = str(wh_code or "VNDL").strip().upper()
    parity = get_box_parity(clean)
    if parity == "UNKNOWN":
        return True, "", clean

    if is_damage_mode and parity == "ODD":
        suggested = suggest_paired_box(clean, to_damage=True, wh_code=wh)
        examples = ", ".join((DAMAGE_BOX_PRESETS.get(wh) or DAMAGE_BOX_PRESETS["VNDL"])[:4])
        msg = (
            f"🚨 Mã Box [{clean}] là RỔ LẺ (dành cho hàng GOOD)!\n\n"
            f"Shopee WMS không cho phép bỏ hàng Damage chung với rổ Good.\n"
            f"Tại trang QC-Judge-Receive (Damage), vui lòng dùng RỔ CHẴN (VD kho {wh}: {examples}).\n"
            f"👉 Gợi ý đổi sang rổ chẵn: {suggested}"
        )
        return False, msg, suggested

    if (not is_damage_mode) and parity == "EVEN":
        suggested = suggest_paired_box(clean, to_damage=False, wh_code=wh)
        examples = ", ".join((GOOD_BOX_PRESETS.get(wh) or GOOD_BOX_PRESETS["VNDL"])[:4])
        msg = (
            f"⚠️ Mã Box [{clean}] là RỔ CHẴN (dành cho hàng DAMAGE)!\n\n"
            f"Tại trang QC-Judge-Receive (Good), vui lòng dùng RỔ LẺ (VD kho {wh}: {examples}).\n"
            f"👉 Gợi ý đổi sang rổ lẻ: {suggested}"
        )
        return False, msg, suggested

    return True, "", clean


def format_damage_badge(damage_type: int = DEFAULT_DAMAGE_TYPE, damage_degree: int = DEFAULT_DAMAGE_DEGREE, remark: str = "") -> str:
    """Định dạng chuỗi tóm tắt ngắn gọn tình trạng Damage để hiển thị trên cột Kiểm tra."""
    dt_short = DAMAGE_TYPE_SHORT_MAP.get(int(damage_type or DEFAULT_DAMAGE_TYPE), f"Type {damage_type}")
    dd_short = DAMAGE_DEGREE_SHORT_MAP.get(int(damage_degree or DEFAULT_DAMAGE_DEGREE), f"Deg {damage_degree}")
    rem = str(remark or "").strip()
    if rem:
        return f"🔴 DMG [{dt_short} | {dd_short} | {rem[:18]}]"
    return f"🔴 DMG [{dt_short} | {dd_short}]"

# =============================================================================
# 5. HÀM TIỆN ÍCH CẤU HÌNH & BUNDLE JS
# =============================================================================
def detect_carrier(tracking: str) -> str:
    """Nhận diện đơn vị vận chuyển (SPX / GHN / WH) dựa theo tiền tố mã vận đơn."""
    clean = (tracking or "").strip().upper()
    for carrier, prefixes in CARRIER_PREFIXES.items():
        for p in prefixes:
            if clean.startswith(p):
                return carrier
    return "WH"


def parse_cookie_str(cookie_str: str) -> dict:
    """Chuyển chuỗi Cookie header thành dict {key: value}."""
    cookies = {}
    for item in (cookie_str or "").split(";"):
        item = item.strip()
        if "=" in item:
            k, v = item.split("=", 1)
            cookies[k.strip()] = v.strip()
    return cookies


def load_config() -> dict:
    """Đọc cấu hình dùng chung (tự fallback cookie/kho từ api_patterns.json nếu cần)."""
    cfg = {"cookie": "", "warehouse": "VNDL"}
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    cfg.update(loaded)
        except Exception:
            pass

    if not cfg.get("cookie") and os.path.exists(PATTERNS_PATH):
        try:
            with open(PATTERNS_PATH, "r", encoding="utf-8") as fp:
                pd_json = json.load(fp)
                cookies_dict = pd_json.get("cookies", {})
                if isinstance(cookies_dict, dict) and cookies_dict:
                    cfg["cookie"] = "; ".join(f"{k}={v}" for k, v in cookies_dict.items())
                if pd_json.get("wh_code"):
                    cfg["warehouse"] = pd_json.get("wh_code")
                if pd_json.get("csrf"):
                    cfg["csrf"] = pd_json.get("csrf")
            if cfg.get("cookie") and not os.path.exists(CONFIG_PATH):
                save_config_patch(cfg)
        except Exception:
            pass
    return cfg


def save_config_patch(patch: dict, indent: int = 2) -> None:
    """Cập nhật từng phần vào config/config.json an toàn đa luồng & ghi nguyên tử."""
    with _CONFIG_IO_LOCK:
        current = {}
        if os.path.exists(CONFIG_PATH):
            try:
                with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                    if isinstance(loaded, dict):
                        current.update(loaded)
            except Exception:
                pass
        current.update(patch or {})
        atomic_write_text(CONFIG_PATH, json.dumps(current, ensure_ascii=False, indent=indent))


def load_patterns() -> dict:
    """Đọc danh sách API patterns từ config/api_patterns.json (fallback về DEFAULT_PATTERNS)."""
    patterns = dict(DEFAULT_PATTERNS)
    if os.path.exists(PATTERNS_PATH):
        try:
            with open(PATTERNS_PATH, "r", encoding="utf-8") as f:
                d = json.load(f)
                loaded = d.get("patterns", {})
                if isinstance(loaded, dict) and loaded:
                    patterns.update(loaded)
                    return patterns
        except Exception:
            pass
    return patterns


def clean_code_str(val) -> str:
    """Làm sạch chuỗi mã vạch/SKU (loại bỏ đuôi .0 do pandas đọc kiểu float)."""
    if val is None:
        return ""
    s = str(val).strip()
    if s.lower() in ("nan", "none", "null", "-", ""):
        return ""
    return re.sub(r"\.0$", "", s)


def get_bookmarklet_js_content(write_disk: bool = True) -> str:
    """Ghép các module JS trong static/modules/ có cache mtime + khóa đa luồng + ghi nguyên tử."""
    bundle_path = os.path.join(STATIC_DIR, "autofd_bookmarklet.js")
    with _BUNDLE_LOCK:
        if os.path.isdir(MODULES_DIR):
            module_files = sorted(f for f in os.listdir(MODULES_DIR) if f.endswith(".js"))
            if module_files:
                sig = []
                for fname in module_files:
                    fpath = os.path.join(MODULES_DIR, fname)
                    try:
                        st = os.stat(fpath)
                        sig.append((fname, st.st_mtime_ns, st.st_size))
                    except OSError:
                        sig.append((fname, 0, 0))
                sig_tuple = tuple(sig)
                if _BUNDLE_CACHE["sig"] == sig_tuple and _BUNDLE_CACHE["content"]:
                    if write_disk and not os.path.exists(bundle_path):
                        try:
                            atomic_write_text(bundle_path, _BUNDLE_CACHE["content"])
                        except Exception:
                            pass
                    return _BUNDLE_CACHE["content"]

                parts = []
                for fname in module_files:
                    fpath = os.path.join(MODULES_DIR, fname)
                    with open(fpath, "r", encoding="utf-8") as mf:
                        parts.append(mf.read())
                combined = "\n".join(parts)
                _BUNDLE_CACHE["sig"] = sig_tuple
                _BUNDLE_CACHE["content"] = combined
                if write_disk:
                    try:
                        atomic_write_text(bundle_path, combined)
                    except Exception:
                        pass
                return combined
        if os.path.exists(bundle_path):
            with open(bundle_path, "r", encoding="utf-8") as bf:
                return bf.read()
        return ""


def bundle_bookmarklet_js() -> str:
    """Tự động ghép các file module JS nhỏ trong static/modules/ thành static/autofd_bookmarklet.js."""
    bundle_path = os.path.join(STATIC_DIR, "autofd_bookmarklet.js")
    get_bookmarklet_js_content(write_disk=True)
    return bundle_path
