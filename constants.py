# =============================================================================
# CONSTANTS & CONFIGURATION – Shopee WMS Smart RPA v4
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


WMS_BASE      = "https://wms.ssc.shopee.vn"
URL_ARRIVING  = f"{WMS_BASE}/v2/returninbound/arrving"
URL_QC        = f"{WMS_BASE}/v2/returninbound/qc"
URL_RECEIVE   = f"{WMS_BASE}/v2/returninbound/rimassreceive"
URL_JUDGE     = f"{WMS_BASE}/v2/returninbound/judge"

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
        "sample_payload": {}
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
            "return_reason": 0
        }
    },
    "qc_complete": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/riqc/complete_qc_task",
        "method": "POST",
        "sample_payload": {
            "task_id": "",
            "return_reason": 0
        }
    },
    "qc_confirm_auto_judge": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/riqc/confirm_auto_judge",
        "method": "POST",
        "sample_payload": {
            "inbound_id": "",
            "auto_judge_item_list": []
        }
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
            "is_fast_flow": 0
        }
    },
    "judging_confirm": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/judge/confirm_judge",
        "method": "POST",
        "sample_payload": {}
    },
    "receive": {
        "url": f"{WMS_BASE}/api/apps/process/returninbound/receiving/save_received_item",
        "method": "POST",
        "sample_payload": {}
    }
}

CARRIER_PREFIXES = {
    "SPX": ["SP", "SIN", "VN", "SI", "SPL", "SPCR"],
    "GHN": ["GHN", "S-G"],
    "WH":  ["RI", "WH", "RV"],
}

