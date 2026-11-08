import os
import re
import sys
import json
import types
import typing
import warnings

# Tương thích Python 3.14+ nếu thiếu gói typing_extensions rời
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

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(CURRENT_DIR, "static")
MODULES_DIR = os.path.join(STATIC_DIR, "modules")
os.makedirs(STATIC_DIR, exist_ok=True)
os.makedirs(MODULES_DIR, exist_ok=True)

CONFIG_PATH = os.path.join(CURRENT_DIR, "config.json")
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
URL_JUDGE = f"{WMS_BASE}/v2/returninbound/judging"
URL_RECEIVE = f"{WMS_BASE}/v2/returninbound/rimassreceive"

CARRIER_PREFIXES = {
    "SPX": ["SPX", "SP", "SIN", "VN", "SI", "SPL", "SPCR", "SHP"],
    "GHN": ["GHN", "G", "S-G", "SOC", "NL"],
    "WH":  ["RI", "WH", "RV", "GYR"],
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
    for item in (cookie_str or "").split(";"):
        item = item.strip()
        if "=" in item:
            k, v = item.split("=", 1)
            cookies[k.strip()] = v.strip()
    return cookies


def load_config() -> dict:
    cfg = {"cookie": "", "warehouse": "VNDL"}
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    cfg.update(loaded)
        except Exception:
            pass
    # Nếu chưa có cookie trong config.json, nạp từ api_patterns.json (nơi APILearner lưu session)
    if not cfg.get("cookie") and os.path.exists(PATTERNS_PATH):
        try:
            with open(PATTERNS_PATH, "r", encoding="utf-8") as fp:
                pd = json.load(fp)
                cookies_dict = pd.get("cookies", {})
                if isinstance(cookies_dict, dict) and cookies_dict:
                    cfg["cookie"] = "; ".join(f"{k}={v}" for k, v in cookies_dict.items())
                if pd.get("wh_code"):
                    cfg["warehouse"] = pd.get("wh_code")
                if pd.get("csrf"):
                    cfg["csrf"] = pd.get("csrf")
            # Tự động lưu bản sao sang config.json (đã nằm trong .gitignore) để bảo toàn session riêng trên server
            if cfg.get("cookie") and not os.path.exists(CONFIG_PATH):
                try:
                    with open(CONFIG_PATH, "w", encoding="utf-8") as fc:
                        json.dump(cfg, fc, ensure_ascii=False, indent=2)
                except Exception:
                    pass
        except Exception:
            pass
    return cfg


def load_patterns() -> dict:
    if os.path.exists(PATTERNS_PATH):
        try:
            with open(PATTERNS_PATH, "r", encoding="utf-8") as f:
                d = json.load(f)
                return d.get("patterns", {})
        except Exception:
            pass
    return {}


def clean_code_str(val) -> str:
    """Làm sạch chuỗi mã vạch/SKU (loại bỏ đuôi .0 do pandas đọc kiểu float) - Chuẩn FDv2."""
    if val is None:
        return ""
    s = str(val).strip()
    if s.lower() in ("nan", "none", "null", "-", ""):
        return ""
    return re.sub(r"\.0$", "", s)


def bundle_bookmarklet_js() -> str:
    """Tự động ghép các file module JS nhỏ trong static/modules/ thành static/autofd_bookmarklet.js."""
    bundle_path = os.path.join(STATIC_DIR, "autofd_bookmarklet.js")
    if os.path.isdir(MODULES_DIR):
        module_files = sorted(
            f for f in os.listdir(MODULES_DIR) if f.endswith(".js")
        )
        if module_files:
            parts = []
            for fname in module_files:
                fpath = os.path.join(MODULES_DIR, fname)
                with open(fpath, "r", encoding="utf-8") as mf:
                    parts.append(mf.read())
            combined = "".join(parts)
            try:
                with open(bundle_path, "w", encoding="utf-8") as bf:
                    bf.write(combined)
            except Exception:
                pass
            return bundle_path
    return bundle_path
