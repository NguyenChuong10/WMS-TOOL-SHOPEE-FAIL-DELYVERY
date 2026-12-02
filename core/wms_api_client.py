# =============================================================================
# WMS API CLIENT – Shopee WMS Smart RPA v5 (Thread-Safe Worker Clones + 3-Wave)
# =============================================================================

import os
import copy
import json
import time
import threading
import requests
from requests.adapters import HTTPAdapter

from config.settings import (
    WMS_BASE,
    URL_ARRIVING,
    URL_QC,
    URL_RECEIVE,
    URL_JUDGE,
    PATTERNS_PATH,
    atomic_write_text,
)
from core.api_learner import APILearner
from core.error_classifier import ErrorTier, classify_wms_error

_PERSIST_LOCK = threading.Lock()


class WMSApiClient:
    def __init__(
        self,
        cookies: dict,
        csrf: str,
        patterns: dict,
        wh_code: str,
        is_fake: bool = False,
        allow_wh_switch: bool = True,
        pool_maxsize: int = 8,
    ):
        self.is_fake           = is_fake
        self.allow_wh_switch   = allow_wh_switch
        self._external_cookies = cookies if isinstance(cookies, dict) else None
        self.cookies           = dict(cookies) if cookies else {}
        self.csrf              = csrf or self.cookies.get("csrftoken", "")
        self.patterns          = copy.deepcopy(patterns) if patterns else {}
        self.wh_code           = (wh_code or "VNDL").strip().upper()
        cookie_wh              = (self.cookies.get("setting_whs_v2") or self.cookies.get("setting_whs") or self.wh_code).strip().upper()
        self.active_wh         = cookie_wh

        self.sess              = requests.Session()
        adapter = HTTPAdapter(pool_connections=max(2, pool_maxsize), pool_maxsize=max(2, pool_maxsize))
        self.sess.mount("https://", adapter)
        self.sess.mount("http://", adapter)

        if self.cookies:
            self.sess.cookies.update(self.cookies)
        self.sess.headers.update({
            "accept":             "application/json, text/plain, */*",
            "accept-language":    "en-US,en;q=0.9,vi;q=0.8",
            "content-type":       "application/json;charset=UTF-8",
            "x-cctv-tenant-id":   "WMS",
            "x-csrftoken":        self.csrf,
            "origin":             WMS_BASE,
            "referer":            f"{WMS_BASE}/v2/returninbound/qc",
            "user-agent":         ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                                   "AppleWebKit/537.36 (KHTML, like Gecko) "
                                   "Chrome/124.0.0.0 Safari/537.36"),
            "priority":           "u=1, i",
        })

        if self.allow_wh_switch and not self.is_fake and self.cookies and self.wh_code and cookie_wh != self.wh_code:
            self.switch_warehouse(self.wh_code)

    def clone_for_worker(
        self,
        box_id: str = "",
        wh_code: str = "",
        allow_wh_switch: bool = False,
        pool_maxsize: int = 4,
    ) -> "WMSApiClient":
        """Tạo bản sao cô lập `requests.Session` cho từng luồng worker (không ghi đè cookie dùng chung)."""
        with _PERSIST_LOCK:
            cookies_snap = dict(self.cookies)
            csrf_snap = self.csrf
            patterns_snap = copy.deepcopy(self.patterns)
            wh_snap = (wh_code or self.active_wh or self.wh_code or "VNDL").strip().upper()

        dev_id = (box_id or "").strip().upper()
        if dev_id:
            cookies_snap["wms_device_id"] = dev_id

        worker = WMSApiClient(
            cookies=cookies_snap,
            csrf=csrf_snap,
            patterns=patterns_snap,
            wh_code=wh_snap,
            is_fake=self.is_fake,
            allow_wh_switch=allow_wh_switch,
            pool_maxsize=pool_maxsize,
        )
        worker._external_cookies = None
        worker.active_wh = wh_snap
        return worker

    def bind_receive_device(self, box_id: str) -> dict:
        """Kích hoạt liên kết mã Box thiết bị (device_id) trên Shopee WMS (gọi 1 lần đầu Pha 3a / 3b)."""
        dev_id = (box_id or "").strip().upper()
        if not dev_id:
            return {"retcode": -1, "message": "Thiếu mã Box ID"}
        if self.is_fake:
            return {"retcode": 0, "message": "success"}
        self.sess.cookies.set("wms_device_id", dev_id)
        try:
            r = self.sess.post(
                f"{WMS_BASE}/api/apps/process/returninbound/receiving/scan_device_id",
                json={"device_id": dev_id},
                headers={"referer": URL_RECEIVE},
                timeout=(3.05, 10.0),
            )
            return self._parse_http_response(r)
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def _parse_http_response(self, r) -> dict:
        """Chuẩn hóa JSON response và đính kèm _http_status / _raw_body khi lỗi mạng/HTTP."""
        status = getattr(r, "status_code", 200)
        try:
            data = r.json()
            if isinstance(data, dict):
                if status >= 400:
                    data.setdefault("_http_status", status)
                return data
            return {"retcode": 0 if status < 400 else -1, "data": data, "_http_status": status}
        except Exception:
            txt = (getattr(r, "text", "") or "")[:400]
            return {
                "retcode": -1,
                "_http_status": status,
                "_raw_body": txt,
                "message": f"HTTP {status}: Phản hồi không phải JSON hợp lệ",
            }

    def _persist_cookies(self):
        with _PERSIST_LOCK:
            if isinstance(self._external_cookies, dict):
                self._external_cookies.update(self.cookies)
            try:
                pat_path = PATTERNS_PATH
                if os.path.exists(pat_path):
                    with open(pat_path, "r", encoding="utf-8") as f:
                        data = json.load(f)
                    data["cookies"] = dict(self.cookies)
                    data["csrf"] = self.csrf
                    data["wh_code"] = self.active_wh
                    atomic_write_text(pat_path, json.dumps(data, ensure_ascii=False, indent=2))
            except Exception:
                pass

    def switch_warehouse(self, target_wh: str) -> bool:
        if not target_wh:
            return False
        target_wh = str(target_wh).strip().upper()
        if self.is_fake:
            self.active_wh = target_wh
            return True
        if self.active_wh == target_wh:
            return True

        # Luôn cập nhật trực tiếp Session Cookies & Header sang kho đích
        self.cookies["setting_whs"] = target_wh
        self.cookies["setting_whs_v2"] = target_wh
        self.cookies["wms_setting_whs_v2"] = target_wh
        self.sess.cookies.set("setting_whs", target_wh)
        self.sess.cookies.set("setting_whs_v2", target_wh)
        self.sess.cookies.set("wms_setting_whs_v2", target_wh)
        self.active_wh = target_wh

        # Gửi request set_user_setting lên Shopee WMS
        for ep in [
            f"{WMS_BASE}/api/v2/apps/system/user/set_user_setting",
            f"{WMS_BASE}/api/apps/system/user/set_user_setting"
        ]:
            try:
                r = self.sess.post(ep, json={"name": "whs", "value": target_wh}, headers={"referer": URL_ARRIVING}, timeout=5)
                res = r.json()
                if self.is_ok(res):
                    for c in r.cookies:
                        self.cookies[c.name] = c.value
                    if self.cookies.get("csrftoken"):
                        self.csrf = self.cookies["csrftoken"]
                        self.sess.headers["x-csrftoken"] = self.csrf
                    break
            except Exception:
                pass

        self._persist_cookies()
        return True

    def detect_order_warehouse(self, tracking: str, known_asn: str = "") -> str:
        """Tự động kiểm tra xem đơn thuộc kho VNDL hay VNDB theo đúng dữ liệu API WMS Shopee.
        Nếu trong list của API có trả về phần tử thì đơn thuộc kho đó.
        Nếu list rỗng hoặc báo belongs to thì thuộc kho còn lại."""
        # 1. Kiểm tra nhanh tiền tố ASN / Inbound ID nếu có
        for code in [known_asn, tracking]:
            c_up = str(code or "").upper().strip()
            if "RIVNDL" in c_up:
                return "VNDL"
            if "RIVNDB" in c_up:
                return "VNDB"

        if self.is_fake:
            return self.active_wh or "VNDL"

        first_wh = self.active_wh or self.wh_code or "VNDL"
        alt_wh = "VNDB" if first_wh == "VNDL" else "VNDL"

        # 2. Kiểm tra API arrival/scan_sheet_id với kho thứ nhất
        url_arr = f"{WMS_BASE}/api/apps/process/returninbound/arrival/scan_sheet_id"
        try:
            r1 = self.sess.post(url_arr, json={"sheet_id": tracking, "wh_code": first_wh}, headers={"referer": URL_ARRIVING}, timeout=8).json()
            if self.is_ok(r1):
                lst1 = r1.get("data", {}).get("list", []) or []
                if lst1 and isinstance(lst1[0], dict):
                    wh_list = lst1[0].get("outbound_whs_id_list") or []
                    inb = str(lst1[0].get("inbound_id") or "").upper()
                    if "VNDL" in wh_list or "RIVNDL" in inb: return "VNDL"
                    if "VNDB" in wh_list or "RIVNDB" in inb: return "VNDB"
                    if wh_list: return str(wh_list[0]).upper()
                    return first_wh
            msg1 = str(r1.get("message", "")).lower()
            if "belongs to vndb" in msg1 or "vndb" in msg1:
                return "VNDB"
            if "belongs to vndl" in msg1 or "vndl" in msg1:
                return "VNDL"
        except Exception:
            pass

        # 3. Thử với kho thứ hai (alt_wh) nếu kho thứ nhất không có phần tử
        try:
            r2 = self.sess.post(url_arr, json={"sheet_id": tracking, "wh_code": alt_wh}, headers={"referer": URL_ARRIVING}, timeout=8).json()
            if self.is_ok(r2):
                lst2 = r2.get("data", {}).get("list", []) or []
                if lst2 and isinstance(lst2[0], dict):
                    wh_list2 = lst2[0].get("outbound_whs_id_list") or []
                    inb2 = str(lst2[0].get("inbound_id") or "").upper()
                    if "VNDB" in wh_list2 or "RIVNDB" in inb2: return "VNDB"
                    if "VNDL" in wh_list2 or "RIVNDL" in inb2: return "VNDL"
                    if wh_list2: return str(wh_list2[0]).upper()
                    return alt_wh
        except Exception:
            pass

        # 4. Dự phòng nếu đơn đã qua bước Arrive, kiểm tra riqc/scan_sheet_id
        try:
            url_qc = f"{WMS_BASE}/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id={tracking}&pageno=1&count=10"
            rq = self.sess.get(url_qc, timeout=8).json()
            if self.is_ok(rq):
                dq = rq.get("data", {})
                inb_q = str(dq.get("inbound_id") or dq.get("asn") or "").upper()
                if "RIVNDL" in inb_q: return "VNDL"
                if "RIVNDB" in inb_q: return "VNDB"
                lq = dq.get("list", [])
                if lq and isinstance(lq[0], dict):
                    inb_q2 = str(lq[0].get("inbound_id") or lq[0].get("asn") or "").upper()
                    if "RIVNDL" in inb_q2: return "VNDL"
                    if "RIVNDB" in inb_q2: return "VNDB"
        except Exception:
            pass

        return first_wh

    def detect_order_warehouse_arriving(self, tracking: str) -> tuple:
        """Kiểm tra kho cho Arriving và trả về (kho, scan_resp) để tận dụng kết quả scan."""
        t_up = str(tracking or "").upper().strip()
        first_wh = "VNDL"
        if "RIVNDB" in t_up:
            first_wh = "VNDB"
        elif "RIVNDL" in t_up:
            first_wh = "VNDL"
        else:
            first_wh = self.active_wh or self.wh_code or "VNDL"

        alt_wh = "VNDB" if first_wh == "VNDL" else "VNDL"
        url = f"{WMS_BASE}/api/apps/process/returninbound/arrival/scan_sheet_id"

        # Thử với kho first_wh
        resp1 = None
        try:
            resp1 = self.sess.post(url, json={"sheet_id": tracking, "wh_code": first_wh}, headers={"referer": URL_ARRIVING}, timeout=10).json()
            if self.is_ok(resp1):
                lst = resp1.get("data", {}).get("list", []) or []
                if lst and isinstance(lst[0], dict):
                    wh_list = lst[0].get("outbound_whs_id_list") or []
                    inb = str(lst[0].get("inbound_id") or "").upper()
                    if "VNDB" in wh_list or "RIVNDB" in inb: return "VNDB", resp1
                    if "VNDL" in wh_list or "RIVNDL" in inb: return "VNDL", resp1
                    if wh_list: return str(wh_list[0]).upper(), resp1
                    return first_wh, resp1
            msg = str(resp1.get("message", "")).lower()
            if "belongs to vndb" in msg:
                try:
                    r_b = self.sess.post(url, json={"sheet_id": tracking, "wh_code": "VNDB"}, headers={"referer": URL_ARRIVING}, timeout=10).json()
                    return "VNDB", r_b
                except Exception:
                    return "VNDB", resp1
            elif "belongs to vndl" in msg:
                try:
                    r_l = self.sess.post(url, json={"sheet_id": tracking, "wh_code": "VNDL"}, headers={"referer": URL_ARRIVING}, timeout=10).json()
                    return "VNDL", r_l
                except Exception:
                    return "VNDL", resp1
        except Exception:
            pass

        # Nếu kho đầu tiên rỗng hoặc lỗi, thử với kho còn lại (alt_wh)
        try:
            resp2 = self.sess.post(url, json={"sheet_id": tracking, "wh_code": alt_wh}, headers={"referer": URL_ARRIVING}, timeout=10).json()
            if self.is_ok(resp2):
                lst2 = resp2.get("data", {}).get("list", []) or []
                if lst2 and isinstance(lst2[0], dict):
                    wh_list2 = lst2[0].get("outbound_whs_id_list") or []
                    inb2 = str(lst2[0].get("inbound_id") or "").upper()
                    if "VNDB" in wh_list2 or "RIVNDB" in inb2: return "VNDB", resp2
                    if "VNDL" in wh_list2 or "RIVNDL" in inb2: return "VNDL", resp2
                    if wh_list2: return str(wh_list2[0]).upper(), resp2
                    return alt_wh, resp2
        except Exception:
            pass

        return first_wh, resp1

    def is_ok(self, resp: dict) -> bool:
        return isinstance(resp, dict) and resp.get("retcode", -1) == 0

    def _call(self, pattern_name: str, overrides: dict, default_url: str = "", default_method: str = "POST", referer: str = "", timeout: int = 15) -> dict:
        pat = self.patterns.get(pattern_name) if self.patterns else None
        if pat:
            url = pat.get("url") or default_url
            method = pat.get("method") or default_method
            payload = {**pat.get("sample_payload", {}), **overrides}
        else:
            url = default_url
            method = default_method
            payload = overrides

        payload = {k: v for k, v in payload.items() if v is not None}
        headers = {}
        if referer:
            headers["referer"] = referer
        elif pat and pat.get("referer"):
            headers["referer"] = pat.get("referer")

        req_timeout = (3.05, float(timeout) if timeout > 3 else 6.0) if isinstance(timeout, (int, float)) else timeout
        try:
            if method == "GET":
                r = self.sess.get(url, params=payload, headers=headers, timeout=req_timeout)
            else:
                r = self.sess.post(url, json=payload, headers=headers, timeout=req_timeout)
            return self._parse_http_response(r)
        except Exception as e:
            msg = "Quá thời gian chờ mạng (Timeout)" if "timeout" in str(e).lower() else str(e)
            return {"retcode": -1, "message": msg}

    def _fetch_task_ids_inner(self, tracking: str, log_func=None, out_meta: dict = None):
        asn = ""
        qc_task_id = ""
        qc_sku_list = []
        rcv_sku_list = []

        # Nếu mã nhập vào là ASN / Inbound ID (bắt đầu bằng RI...)
        if tracking.upper().startswith("RI"):
            asn = tracking
            qc_task_id = self.fetch_qc_task_id(asn, log_func)
            return asn, qc_task_id

        # 1. Thử riqc/scan_sheet_id (ưu tiên lấy cả asn và task_id trực tiếp nếu có)
        try:
            url1 = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id={tracking}&pageno=1&count=9999"
            resp1 = self._parse_http_response(self.sess.get(url1, timeout=12))
            if out_meta is not None:
                out_meta["last_resp"] = resp1
            if self.is_ok(resp1):
                data = resp1.get("data", {})
                if isinstance(data, dict):
                    asn = data.get("asn") or data.get("inbound_id") or data.get("asn_id") or ""
                    qc_task_id = data.get("task_id") or data.get("qc_task_id") or ""
                    lst = data.get("list", [])
                    if lst and isinstance(lst[0], dict):
                        if not asn:
                            asn = lst[0].get("asn") or lst[0].get("inbound_id") or lst[0].get("asn_id") or ""
                        if not qc_task_id:
                            qc_task_id = lst[0].get("task_id") or lst[0].get("qc_task_id") or ""
                        if isinstance(lst[0].get("sku_list"), list):
                            qc_sku_list = lst[0]["sku_list"]
        except Exception as e:
            if log_func: log_func(f"  [LỖI] riqc/scan_sheet_id: {e}")

        # 2. Thử scan qua receiving/scan_sheet_id
        if not asn:
            try:
                url_rcv = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/receiving/scan_sheet_id"
                resp_rcv = self._parse_http_response(self.sess.post(url_rcv, json={"sheet_id": tracking, "pageno": 1, "count": 1000}, timeout=12))
                if out_meta is not None:
                    out_meta["last_resp"] = resp_rcv
                if self.is_ok(resp_rcv):
                    d = resp_rcv.get("data") or {}
                    if isinstance(d, dict):
                        asn = d.get("inbound_id") or d.get("asn") or d.get("asn_id") or ""
                        if isinstance(d.get("list"), list) and d["list"]:
                            first_rcv = d["list"][0]
                            if not asn:
                                asn = first_rcv.get("inbound_id") or first_rcv.get("asn") or first_rcv.get("asn_id") or ""
                            if isinstance(first_rcv.get("asn_sku_list"), list):
                                rcv_sku_list = first_rcv["asn_sku_list"]
                    elif isinstance(d, list) and d:
                        asn = d[0].get("inbound_id") or d[0].get("asn") or d[0].get("asn_id") or ""
                        if isinstance(d[0].get("asn_sku_list"), list):
                            rcv_sku_list = d[0]["asn_sku_list"]
            except Exception:
                pass

        # 3. Thử judge/scan_sheet_id
        if not asn:
            try:
                url2 = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/judge/scan_sheet_id"
                resp2 = self._parse_http_response(self.sess.post(url2, json={"sheet_id": tracking, "pageno": 1, "count": 1000}, timeout=12))
                if out_meta is not None:
                    out_meta["last_resp"] = resp2
                if self.is_ok(resp2):
                    lst2 = resp2.get("data", {}).get("list", [])
                    if lst2:
                        asn = lst2[0].get("inbound_id") or lst2[0].get("asn") or lst2[0].get("asn_id") or ""
            except Exception:
                pass

        if out_meta is not None:
            out_meta["qc_sku_list"] = qc_sku_list
            out_meta["rcv_sku_list"] = rcv_sku_list

        if not asn:
            return "", ""

        if not qc_task_id:
            qc_task_id = self.fetch_qc_task_id(asn, log_func)
        return asn, qc_task_id

    def fetch_task_ids(self, tracking: str, log_func=None, out_meta: dict = None):
        if self.is_fake:
            time.sleep(0.05)
            asn = f"RIVNDL26{abs(hash(tracking)) % 899999 + 100000}"
            qc_task_id = f"QCVNDL26{abs(hash(tracking)) % 899999 + 100000}"
            return asn, qc_task_id

        asn, qc_task_id = self._fetch_task_ids_inner(tracking, log_func, out_meta=out_meta)
        # Chỉ tự đổi kho khi được phép (allow_wh_switch=True — bị CẤM ở các worker đa luồng)
        if not asn and not self.is_fake and self.allow_wh_switch:
            alt_wh = "VNDL" if self.active_wh == "VNDB" else "VNDB"
            cur_wh = self.active_wh
            if self.switch_warehouse(alt_wh):
                asn_alt, qc_task_alt = self._fetch_task_ids_inner(tracking, log_func, out_meta=out_meta)
                if asn_alt:
                    if log_func: log_func(f"  [WH SYNC] Đơn {tracking} thuộc kho {alt_wh} (tự động nhận diện)")
                    return asn_alt, qc_task_alt
                self.switch_warehouse(cur_wh)
        return asn, qc_task_id

    def fetch_qc_task_id(self, asn: str, log_func=None) -> str:
        if self.is_fake:
            time.sleep(0.1)
            return f"QCVNDL26{abs(hash(asn)) % 899999 + 100000}"

        if not asn:
            return ""

        asn_clean = str(asn).strip()
        # Nếu truyền vào là mã vận đơn (SPX, VN, LM...) thay vì ASN (RI...)
        if not asn_clean.upper().startswith("RI"):
            asn_found, task_found = self.fetch_task_ids(asn_clean, log_func)
            if task_found:
                return task_found
            if asn_found:
                asn_clean = asn_found

        try:
            url = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/riqc/search_asn?asn={asn_clean}"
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
        except Exception as e:
            if log_func: log_func(f"  [LỖI] search_asn: {e}")
        return ""

    def resolve_sku_by_barcode(self, task_id: str, scanned_code: str, expected_skus: list = None) -> str:
        """Tra cứu mã vạch phụ / mã vạch kết nối nhiều SKU (như 8934868175223 hoặc No045-X) qua API riqc/scan_sku_id.
        Ưu tiên chọn SKU có is_abnormal == 0 (N) và nằm trong danh sách SKU của đơn hàng."""
        if not task_id or not scanned_code:
            return ""

        scanned_code_str = str(scanned_code).strip()
        # Giả lập phản hồi khi chạy chế độ Demo / Fake Mode
        if self.is_fake:
            if scanned_code_str == "8934868175223":
                return "41719877008_253916948277"
            if scanned_code_str.lower() in ("no045-x", "no045x"):
                return "27628682371_119421936373"
            if expected_skus:
                return str(expected_skus[0]).strip()
            return ""

        # Chuẩn hóa task_id nếu người dùng truyền vào mã ASN hoặc mã vận đơn
        t_up = str(task_id).strip().upper()
        if not t_up.startswith("QC"):
            if t_up.startswith("RI"):
                real_tid = self.fetch_qc_task_id(task_id)
                if real_tid:
                    task_id = real_tid
            else:
                asn_f, tid_f = self.fetch_task_ids(task_id)
                if tid_f:
                    task_id = tid_f
                elif asn_f:
                    real_tid = self.fetch_qc_task_id(asn_f)
                    if real_tid:
                        task_id = real_tid

        exp_set = {str(s).strip() for s in (expected_skus or []) if s}

        def _matches_expected(s_code: str) -> bool:
            if not exp_set:
                return False
            if s_code in exp_set:
                return True
            for exp in exp_set:
                if exp in s_code or s_code in exp:
                    return True
                if "_" in exp and "_" in s_code:
                    exp_parts = set(exp.split("_"))
                    s_parts = set(s_code.split("_"))
                    if exp_parts & s_parts:
                        return True
            return False

        def _pick_best_sku(item_list: list) -> str:
            if not item_list:
                return ""
            candidates = []
            for it in item_list:
                if not isinstance(it, dict):
                    continue
                s_id = ""
                if it.get("item_id") and it.get("model_id"):
                    s_id = f"{it['item_id']}_{it['model_id']}".strip()
                if not s_id:
                    s_id = str(it.get("sku_id") or it.get("sku_code") or "").strip()
                if not s_id:
                    continue
                is_abn = it.get("is_abnormal")
                # is_abnormal == 0 nghĩa là bình thường (Abnormal = 'N'), 1 nghĩa là bất thường (Abnormal = 'Y')
                is_normal = (is_abn in (0, "0", False, "N", "n", None) and str(is_abn).upper() != "Y")
                candidates.append((s_id, is_normal, it))

            if not candidates:
                return ""

            # Ưu tiên 1: SKU vừa có is_abnormal == 0 VỪA nằm trong danh sách đơn hàng đang kiểm
            if exp_set:
                for s_id, is_norm, _ in candidates:
                    if is_norm and _matches_expected(s_id):
                        return s_id
                # Ưu tiên 2: Bất kỳ SKU nào nằm trong danh sách đơn hàng đang kiểm
                for s_id, _, _ in candidates:
                    if _matches_expected(s_id):
                        return s_id

            # Ưu tiên 3: Chọn SKU có is_abnormal == 0 (Abnormal = 'N')
            for s_id, is_norm, _ in candidates:
                if is_norm:
                    return s_id

            # Fallback: lấy SKU đầu tiên nếu không có cái nào is_abnormal == 0
            return candidates[0][0]

        import urllib.parse
        encoded_sku = urllib.parse.quote(scanned_code_str)
        headers = {
            "referer": URL_QC,
            "x-csrftoken": self.csrf,
            "x-cctv-tenant-id": "WMS"
        }

        # 1. Thử GET riqc/scan_sku_id
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/riqc/scan_sku_id?task_id={task_id}&sku_id={encoded_sku}"
            resp = self.sess.get(url, headers=headers, timeout=8).json()
            if self.is_ok(resp):
                lst = resp.get("data", {}).get("list", []) or []
                best = _pick_best_sku(lst)
                if best:
                    return best
        except Exception:
            pass

        # 2. Thử POST riqc/scan_sku_id nếu GET không trả về
        try:
            url_post = f"{WMS_BASE}/api/apps/process/returninbound/riqc/scan_sku_id"
            resp_p = self.sess.post(url_post, json={"task_id": task_id, "sku_id": scanned_code_str}, headers=headers, timeout=8).json()
            if self.is_ok(resp_p):
                lst_p = resp_p.get("data", {}).get("list", []) or []
                best = _pick_best_sku(lst_p)
                if best:
                    return best
        except Exception:
            pass

        return ""

    @staticmethod
    def _parse_sku_list(lst: list) -> list:
        """Phân tích và cộng dồn số lượng theo SKU từ danh sách item trả về của Shopee WMS API."""
        agg = {}
        for it in lst:
            if not isinstance(it, dict):
                continue
            sku_id = ""
            if it.get("item_id") and it.get("model_id"):
                sku_id = f"{it['item_id']}_{it['model_id']}".strip()
            if not sku_id:
                sku_id = str(it.get("sku_id") or it.get("sku_code") or it.get("item_sku") or it.get("variation_sku") or it.get("sku") or "").strip()
            if not sku_id or sku_id.lower() in ("none", "nan", ""):
                continue

            qty = APILearner._extract_qty_from_item(it)
            imgs = it.get("sku_images")
            first_img = imgs[0] if isinstance(imgs, list) and imgs else ""
            img = str(it.get("image_url") or it.get("sku_image") or first_img or "").strip()
            name = str(it.get("sku_name") or it.get("item_name") or it.get("name") or "").strip()
            barcodes = APILearner._extract_barcodes_from_item(it)

            if sku_id not in agg:
                agg[sku_id] = {
                    "sku": sku_id,
                    "return_qty": qty,
                    "receive_qty": 0,
                    "name": name,
                    "item_name": name,
                    "image": img,
                    "barcodes": barcodes,
                }
            else:
                agg[sku_id]["return_qty"] += qty
                if not agg[sku_id]["item_name"] and name:
                    agg[sku_id]["item_name"] = name
                    agg[sku_id]["name"] = name
                for bc in barcodes:
                    if bc not in agg[sku_id]["barcodes"]:
                        agg[sku_id]["barcodes"].append(bc)
        return list(agg.values())

    def fetch_qc_sku_info(self, task_id: str, sku_id: str, log_func=None) -> dict:
        """Lấy chi tiết SKU từ riqc/get_qc_sku_info (chứa receivable_qty, sku_name, upc_barcode3...)."""
        if not task_id or not sku_id:
            return {}
        try:
            url = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/riqc/get_qc_sku_info?task_id={task_id}&sku_id={sku_id}"
            resp = self.sess.get(url, timeout=10).json()
            if self.is_ok(resp):
                data = resp.get("data")
                if isinstance(data, dict):
                    return data
        except Exception as e:
            if log_func:
                log_func(f"  [LỖI] get_qc_sku_info ({sku_id}): {e}")
        return {}

    def _fetch_order_skus_inner(self, tracking: str, log_func=None):
        meta = {}
        asn, task_id = self.fetch_task_ids(tracking, log_func, out_meta=meta)
        items = []

        # 1. Thử lấy danh sách món qua riqc/get_qc_work_list
        if task_id:
            try:
                url = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/riqc/get_qc_work_list?task_id={task_id}&pageno=1&count=100"
                resp = self.sess.get(url, timeout=12).json()
                if self.is_ok(resp):
                    lst = resp.get("data", {}).get("list", [])
                    items = self._parse_sku_list(lst)
            except Exception as e:
                if log_func: log_func(f"  [LỖI] get_qc_work_list: {e}")

        # 1b. Dự phòng riqc/get_working_list_summary nếu get_qc_work_list trống
        if not items and task_id:
            try:
                url_s = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/riqc/get_working_list_summary?task_id={task_id}"
                resp_s = self.sess.get(url_s, timeout=12).json()
                if self.is_ok(resp_s):
                    data_s = resp_s.get("data", {})
                    lst_s = data_s.get("list") or data_s.get("sku_list") or data_s.get("item_list") or []
                    items = self._parse_sku_list(lst_s)
            except Exception:
                pass

        # 2. Nếu chưa có items, thử judge/get_working_list
        if not items and asn:
            try:
                url_j = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/judge/get_working_list?inbound_id={asn}&pageno=1&count=100"
                resp_j = self.sess.get(url_j, timeout=12).json()
                if self.is_ok(resp_j):
                    lst = resp_j.get("data", {}).get("list", [])
                    items = self._parse_sku_list(lst)
            except Exception as e:
                if log_func: log_func(f"  [LỖI] judge/get_working_list: {e}")

        # 3. Nếu vẫn chưa có items, thử receiving/get_to_receive_item_list hoặc asn_sku_list từ receiving/scan_sheet_id
        if not items and asn:
            try:
                url_r = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id={asn}&sku_id=&qc_item_no="
                resp_r = self.sess.get(url_r, timeout=12).json()
                if self.is_ok(resp_r):
                    lst = resp_r.get("data", {}).get("list", [])
                    items = self._parse_sku_list(lst)
            except Exception:
                pass
        if not items and meta.get("qc_sku_list"):
            items = self._parse_sku_list(meta["qc_sku_list"])
        if not items and meta.get("rcv_sku_list"):
            items = self._parse_sku_list(meta["rcv_sku_list"])

        # 4. Bổ sung chi tiết từng SKU qua riqc/get_qc_sku_info để lấy chính xác receivable_qty, sku_name và upc_barcode
        if task_id and items:
            for it in items:
                sku_code = it.get("sku", "")
                if not sku_code:
                    continue
                detail = self.fetch_qc_sku_info(task_id, sku_code, log_func)
                if detail:
                    if detail.get("receivable_qty") is not None:
                        it["return_qty"] = APILearner._extract_qty_from_item(detail)
                    d_name = str(detail.get("sku_name") or detail.get("item_name") or "").strip()
                    if d_name and not it.get("item_name"):
                        it["item_name"] = d_name
                        it["name"] = d_name
                    d_imgs = detail.get("sku_images")
                    if isinstance(d_imgs, list) and d_imgs and not it.get("image"):
                        it["image"] = str(d_imgs[0]).strip()
                    for bc in APILearner._extract_barcodes_from_item(detail):
                        if bc not in it["barcodes"]:
                            it["barcodes"].append(bc)

        return asn, task_id, items

    def fetch_order_skus(self, tracking: str, log_func=None):
        if self.is_fake:
            asn, task_id = self.fetch_task_ids(tracking, log_func)
            time.sleep(0.3)
            # Giả lập đơn Combo số lượng lớn với định dạng chuẩn SKU Shopee WMS (item_id_model_id): 5741970598_260197106846
            if any(k in tracking.upper() for k in ["B", "D", "K", "COMBO", "GA", "SOT", "20"]):
                return asn, task_id, [
                    {"sku": "5741970598_260197106846", "return_qty": 20, "receive_qty": 0, "name": "Chân gà cay Tứ Xuyên (20 món)", "item_name": "Chân gà cay Tứ Xuyên (20 món)", "image": "", "barcodes": ["893123456010", "5741970598", "260197106846"]},
                    {"sku": "17153847214_38680357392", "return_qty": 20, "receive_qty": 0, "name": "Nước sốt chấm đặc biệt (20 món)", "item_name": "Nước sốt chấm đặc biệt (20 món)", "image": "", "barcodes": ["893123456011", "17153847214", "38680357392"]}
                ]
            else:
                return asn, task_id, [
                    {"sku": "25741970598_260197106846", "return_qty": 1, "receive_qty": 0, "name": "Áo Thun Unisex Trắng M", "item_name": "Áo Thun Unisex Trắng M", "image": "", "barcodes": ["893123456001", "25741970598", "260197106846"]}
                ]

        asn, task_id, items = self._fetch_order_skus_inner(tracking, log_func)
        # Chỉ tự đổi kho khi allow_wh_switch=True (tránh đổi kho phiên chung khi chạy đa luồng)
        if not items and not self.is_fake and self.allow_wh_switch:
            alt_wh = "VNDL" if self.active_wh == "VNDB" else "VNDB"
            cur_wh = self.active_wh
            if self.switch_warehouse(alt_wh):
                asn_alt, task_alt, items_alt = self._fetch_order_skus_inner(tracking, log_func)
                if items_alt:
                    if log_func: log_func(f"  [WH SYNC] Đơn {tracking} thuộc kho {alt_wh} (tự động nhận diện)")
                    return asn_alt, task_alt, items_alt
                self.switch_warehouse(cur_wh)

        return asn, task_id, items

    REAL_ONHAND_ZONES = {
        "VNDL": {"A1", "XS", "B", "C"},
        "VNDB": {"A", "B", "C", "D"},
    }

    @staticmethod
    def format_onhand_summary(locations: list, wh_code: str = "") -> str:
        """
        Định dạng ngắn gọn Khu vực (Zone) từ API On-Hand Inventory Map:
        - VNDL chỉ nhận khu thực: A1, XS, B, C
        - VNDB chỉ nhận khu thực: A, B, C, D
        - Khác các khu trên -> 'Đang ở location ảo'
        - Không có dữ liệu -> 'Chưa có vị trí'
        """
        if not locations:
            return "Chưa có vị trí"
        wh = str(wh_code or locations[0].get("whs_id") or "VNDL").strip().upper()
        valid_zones = WMSApiClient.REAL_ONHAND_ZONES.get(wh, set())

        real_zones = []
        seen_real = set()
        for loc in locations:
            zone = str(loc.get("zone_id") or "").strip().upper()
            if not zone:
                continue
            if zone in valid_zones and zone not in seen_real:
                seen_real.add(zone)
                real_zones.append(zone)

        if real_zones:
            return f"Khu {', '.join(real_zones)}"
        return "Đang ở location ảo"

    @staticmethod
    def format_onhand_path_summary(locations: list, wh_code: str = "") -> str:
        """Trích xuất danh sách Lối (Path) ngắn gọn từ API On-Hand Inventory Map."""
        if not locations:
            return "—"
        wh = str(wh_code or locations[0].get("whs_id") or "VNDL").strip().upper()
        valid_zones = WMSApiClient.REAL_ONHAND_ZONES.get(wh, set())

        real_paths = []
        all_paths = []
        seen_real = set()
        seen_all = set()
        for loc in locations:
            zone = str(loc.get("zone_id") or "").strip().upper()
            path = str(loc.get("pathway_id") or "").strip()
            if not path:
                loc_id = str(loc.get("location_id") or "").strip()
                parts = loc_id.split("-")
                if len(parts) >= 3 and parts[2]:
                    path = parts[2]
            if not path:
                continue
            if path not in seen_all:
                seen_all.add(path)
                all_paths.append(path)
            if (not valid_zones or zone in valid_zones) and path not in seen_real:
                seen_real.add(path)
                real_paths.append(path)

        chosen = real_paths if real_paths else all_paths
        return ", ".join(chosen) if chosen else "—"

    def fetch_sku_onhand_locations(self, sku_id: str, wh_code: str = "") -> list:
        """
        Gọi API On-Hand Inventory Map (/api/v2/apps/process/inventory/inventorymap/search_onhand_map)
        để lấy danh sách Khu (zone_id), Vị trí (location_id) và tồn kho (on_hand_quantity) của SKU.
        """
        sku_clean = str(sku_id or "").strip()
        self.last_onhand_error = ""
        self.last_onhand_error_kind = ""
        if not sku_clean:
            return []

        wh = str(wh_code or self.active_wh or "VNDL").strip().upper()
        if self.is_fake:
            return [
                {
                    "zone_id": "B",
                    "location_id": f"{wh}-B-01-22-1-01",
                    "pathway_id": "01",
                    "on_hand_quantity": 5,
                    "available_quantity": 5,
                    "locked_quantity": 0,
                    "whs_id": wh,
                    "sku_id": sku_clean,
                }
            ]

        if wh and self.active_wh != wh:
            self.switch_warehouse(wh)

        url = f"{WMS_BASE}/api/v2/apps/process/inventory/inventorymap/search_onhand_map"
        params = {
            "count": 20,
            "pageno": 1,
            "sku_upc_code": sku_clean,
            "include_batch": "N",
        }
        for attempt in range(2):
            try:
                r = self.sess.get(
                    url,
                    params=params,
                    headers={"referer": f"{WMS_BASE}/v2/inventorymap/onhand"},
                    timeout=8,
                )
                if r.status_code in (401, 403):
                    self.last_onhand_error = f"HTTP {r.status_code}"
                    self.last_onhand_error_kind = "AUTH"
                    return None
                if r.status_code != 200:
                    self.last_onhand_error = f"HTTP {r.status_code}"
                    self.last_onhand_error_kind = "NETWORK" if r.status_code >= 500 else "API"
                    if r.status_code >= 500 and attempt == 0:
                        time.sleep(0.3)
                        continue
                    return None
                resp = r.json()
                if not self.is_ok(resp):
                    msg = str(resp.get("message") or "")
                    self.last_onhand_error = f"retcode={resp.get('retcode')} ({msg})"
                    msg_l = msg.lower()
                    self.last_onhand_error_kind = "AUTH" if any(k in msg_l for k in ("login", "csrf", "token", "auth", "expired")) else "API"
                    return None
                lst = (resp.get("data") or {}).get("list") or []
                locs = []
                for item in lst:
                    if not isinstance(item, dict):
                        continue
                    locs.append({
                        "zone_id": str(item.get("zone_id") or "").strip(),
                        "location_id": str(item.get("location_id") or "").strip(),
                        "pathway_id": str(item.get("pathway_id") or "").strip(),
                        "on_hand_quantity": int(item.get("on_hand_quantity") or 0),
                        "available_quantity": int(item.get("available_quantity") or 0),
                        "locked_quantity": int(item.get("locked_quantity") or 0),
                        "whs_id": str(item.get("whs_id") or wh).strip().upper(),
                        "sku_id": str(item.get("sku_id") or sku_clean).strip(),
                    })
                locs.sort(key=lambda x: x["on_hand_quantity"], reverse=True)
                return locs
            except (requests.Timeout, requests.ConnectionError) as exc:
                self.last_onhand_error = str(exc)
                self.last_onhand_error_kind = "NETWORK"
                if attempt == 0:
                    time.sleep(0.3)
                    continue
                return None
            except Exception as exc:
                self.last_onhand_error = str(exc)
                self.last_onhand_error_kind = "AUTH" if "json" in str(exc).lower() else "NETWORK"
                return None
        return None

    def ping_keep_alive(self) -> bool:
        """Gửi request GET siêu nhẹ để giữ phiên WMS không bị idle timeout."""
        if self.is_fake:
            return True
        if not self.cookies:
            return False
        try:
            r = self.sess.get(
                f"{WMS_BASE}/api/apps/process/returninbound/riqc/scan_sheet_id",
                params={"sheet_id": "__KEEPALIVE__", "pageno": 1, "count": 1},
                headers={"referer": URL_QC},
                timeout=6,
            )
            if r.status_code in (401, 403):
                return False
            ct = (r.headers.get("content-type") or "").lower()
            if "html" in ct:
                return False
            data = r.json()
            msg_l = str(data.get("message") or "").lower()
            if any(k in msg_l for k in ("not login", "please login", "unauthorized", "csrf", "token expired")):
                return False
            return r.status_code == 200
        except Exception:
            return True  # Lỗi mạng tạm thời không kết luận là hết phiên

    def arriving(self, tracking: str, cond: str = "Good") -> dict:
        if self.is_fake:
            time.sleep(0.25)
            return {"retcode": 0, "message": "success", "detected_wh": self.active_wh}

        # 1. Tự động kiểm tra xem đơn thuộc kho VNDL hay VNDB qua API arrival/scan_sheet_id
        detected_wh, scan_resp = self.detect_order_warehouse_arriving(tracking)
        if detected_wh and self.active_wh != detected_wh:
            self.switch_warehouse(detected_wh)

        resp = scan_resp
        default_url = f"{WMS_BASE}/api/apps/process/returninbound/arrival/scan_sheet_id"

        if not resp or not self.is_ok(resp):
            try:
                resp = self.sess.post(
                    default_url,
                    json={"sheet_id": tracking, "wh_code": self.active_wh},
                    headers={"referer": URL_ARRIVING},
                    timeout=12
                ).json()
            except Exception as e:
                resp = {"retcode": -1, "message": str(e)}

        if self.is_ok(resp):
            data = resp.get("data", {}) or {}
            lst = data.get("list", []) or []
            if lst:
                n = lst[0]
                asn_id = n.get("asn_id", "")
                return_channel_id = n.get("return_channel_id") or "50021"
                if asn_id:
                    submit_url = f"{WMS_BASE}/api/apps/process/returninbound/arrival/create_accept_reject_arrival"
                    payload = {
                        "dock_no_list": [],
                        "arrival_remark": "",
                        "license_plate_num_list": [],
                        "transporter_name_list": [],
                        "is_group": 0,
                        "asn_list": [
                            {
                                "asn_id": asn_id,
                                "arrival_action": 1,
                                "suggest_follow_up": None,
                                "follow_up": None,
                                "parcel_quality": 0,
                                "is_support_fast_process": 0,
                                "qc_decision_type": None
                            }
                        ],
                        "arriving_handover_form": 0,
                        "return_channel_id": return_channel_id
                    }
                    try:
                        res_sub = self.sess.post(submit_url, json=payload, headers={"referer": URL_ARRIVING}, timeout=12).json()
                        if isinstance(res_sub, dict):
                            res_sub["detected_wh"] = detected_wh or self.active_wh
                        return res_sub
                    except Exception as e:
                        return {"retcode": -1, "message": str(e), "detected_wh": detected_wh or self.active_wh}

        if isinstance(resp, dict):
            resp["detected_wh"] = detected_wh or self.active_wh
        return resp

    def save_qc_batch(
        self,
        task_id: str,
        sku: str,
        qty: int,
        sku_quality: int = 0,
        damage_type: int = 0,
        damage_degree: int = 0,
        remark: str = "",
    ) -> dict:
        if self.is_fake:
            time.sleep(0.05)
            return {
                "retcode": 0,
                "message": "success",
                "data": {
                    "sku_quality": int(sku_quality or 0),
                    "damage_type": int(damage_type or 0),
                    "damage_degree": int(damage_degree or 0),
                    "remark": str(remark or ""),
                },
            }

        qual = 1 if int(sku_quality or 0) == 1 else 0
        d_type = int(damage_type or 6) if qual == 1 else 0
        d_deg = max(1, min(10, int(damage_degree or 1))) if qual == 1 else 0
        rem_str = str(remark or "").strip() if qual == 1 else str(remark or "").strip()

        default_url = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/riqc/save_qc_batch"
        payload = {
            "task_id":              task_id,
            "sku_id":               sku,
            "batch_qty":            qty,
            "sku_quality":          qual,
            "damage_type":          d_type,
            "damage_degree":        d_deg,
            "production_date":      None,
            "expiration_date":      None,
            "lifecycle":            0,
            "remark":               rem_str,
            "return_qc_images":     [],
            "return_qc_videos":     [],
            "return_qc_check_list": [],
            "return_reason":        0,
            "uid":                  "",
        }
        return self._call("qc_scan", payload, default_url=default_url, default_method="POST", referer=URL_QC, timeout=12)

    def qc_complete(self, task_id: str, return_reason: int = 0) -> dict:
        if self.is_fake:
            time.sleep(0.2)
            return {"retcode": 0, "message": "success", "data": {}}

        default_url = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/riqc/complete_qc_task"
        payload = {"task_id": task_id, "return_reason": return_reason}
        return self._call("qc_complete", payload, default_url=default_url, default_method="POST", referer=URL_QC, timeout=12)

    def qc_confirm_auto_judge(self, inbound_id: str, qc_judge_item_list: list) -> dict:
        if self.is_fake:
            time.sleep(0.2)
            return {"retcode": 0, "message": "success"}

        default_url = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/riqc/confirm_auto_judge"
        auto_items = []
        for it in (qc_judge_item_list or []):
            auto_items.append({
                "item_no": it.get("item_no"),
                "judge_result": it.get("judge_result"),
                "follow_up_action": it.get("follow_up_action"),
                "quality": it.get("quality"),
                "is_shortage": it.get("is_shortage"),
                "suggest_follow_up": it.get("suggest_follow_up"),
            })
        payload = {"inbound_id": inbound_id, "auto_judge_item_list": auto_items}
        return self._call("qc_confirm_auto_judge", payload, default_url=default_url, default_method="POST", referer=URL_QC, timeout=12)

    def fetch_judge_working_list(self, asn: str) -> list:
        """Lấy danh sách item trong bước Judge (chứa qc_item_no, is_judged, actual_sku_id_and_qty_list)."""
        if not asn or self.is_fake:
            return []
        try:
            url = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/judge/get_working_list?inbound_id={asn}&pageno=1&count=100"
            resp = self.sess.get(url, headers={"referer": f"{URL_JUDGE}?id={asn}"}, timeout=12).json()
            if self.is_ok(resp):
                return resp.get("data", {}).get("list", []) or []
        except Exception:
            pass
        return []

    def fetch_qc_item_no(self, asn: str, sku: str) -> str:
        if self.is_fake:
            return f"QC_{sku[:8]}"

        # 1. Thử lấy từ judge/search_sku_checked_list
        try:
            url = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/judge/search_sku_checked_list?inbound_id={asn}&sku_id={sku}&qc_item_no=&pageno=1&count=1000"
            resp = self.sess.get(url, headers={"referer": f"{URL_JUDGE}?id={asn}"}, timeout=12).json()
            if self.is_ok(resp):
                lst = resp.get("data", {}).get("list", [])
                if lst:
                    for it in lst:
                        if str(it.get("sku_id")) == str(sku):
                            no = it.get("qc_item_no") or it.get("item_no") or ""
                            if no:
                                return no
                    no = lst[0].get("qc_item_no") or lst[0].get("item_no") or ""
                    if no:
                        return no
        except Exception:
            pass

        # 2. Dự phòng: Lấy từ judge/get_working_list (vẫn trả về qc_item_no ngay cả khi SKU đã judged xong)
        j_list = self.fetch_judge_working_list(asn)
        if j_list:
            for it in j_list:
                out_skus = [str(x) for x in (it.get("outbound_sku_id_list") or [])]
                if str(it.get("sku_id")) == str(sku) or str(sku) in out_skus:
                    no = it.get("qc_item_no") or it.get("item_no") or ""
                    if no:
                        return no
            no = j_list[0].get("qc_item_no") or j_list[0].get("item_no") or ""
            if no:
                return no
        return ""

    def judging_submit(self, asn: str, sku: str, qc_item_no: str, follow_up_remark: str = "") -> dict:
        if self.is_fake:
            time.sleep(0.05)
            return {"retcode": 0, "message": "success"}

        default_url = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/judge/next_item_judge"
        payload = {
            "pageno":               1,
            "count":                1000,
            "inbound_id":           asn,
            "sku_id":               sku,
            "qc_item_no":           qc_item_no,
            "is_skip_judge_result": True,
            "claim_images":         [],
            "dispute_reason_code":  None,
            "need_3pl_claim":       0,
            "suggest_follow_up":    4,
            "follow_up":            4,
            "follow_up_remark":     str(follow_up_remark or ""),
            "judge_result":         0,
            "is_fast_flow":         0
        }
        return self._call("judging_submit", payload, default_url=default_url, default_method="POST", referer=f"{URL_JUDGE}?id={asn}", timeout=12)

    def judging_confirm(self, asn: str) -> dict:
        if self.is_fake:
            time.sleep(0.3)
            return {"retcode": 0, "message": "success"}

        try:
            self.sess.get(f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/judge/check_is_all_judged?inbound_id={asn}", timeout=8)
        except Exception:
            pass

        default_url = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/judge/confirm_judge"
        payload = {"inbound_id": asn}
        return self._call("judging_confirm", payload, default_url=default_url, default_method="POST", referer=f"{URL_JUDGE}?id={asn}", timeout=12)

    def select_receiving_asn(self, asn: str) -> dict:
        if self.is_fake:
            time.sleep(0.2)
            return {"retcode": 0, "message": "success"}
        try:
            url = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/receiving/select_receiving_asn"
            return self.sess.post(url, json={"inbound_id": asn}, headers={"referer": URL_RECEIVE}, timeout=15).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def get_receive_item_no(self, asn: str, sku: str) -> str:
        if self.is_fake:
            return f"JS{asn[-6:]}_{sku[:6]}"
        try:
            url = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id={asn}&sku_id={sku}&pageno=1&count=100"
            resp = self.sess.get(url, headers={"referer": URL_RECEIVE}, timeout=12).json()
            if self.is_ok(resp):
                lst = resp.get("data", {}).get("list", [])
                if lst:
                    return lst[0].get("item_no", "")
        except Exception:
            pass
        return ""

    def receive_scan_sheet(self, sheet_id: str) -> dict:
        if self.is_fake:
            time.sleep(0.2)
            return {"retcode": 0, "message": "success"}

        url = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/receiving/scan_sheet_id"
        payload = {"sheet_id": sheet_id, "pageno": 1, "count": 1000}
        try:
            return self.sess.post(url, json=payload, headers={"referer": URL_RECEIVE}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def receive_get_to_receive_item(self, asn: str, sku: str) -> str:
        if self.is_fake:
            return f"JS{asn[-6:]}_{sku[:6]}"

        # 1. Lấy từ receiving/get_to_receive_item_list (kiểm tra cả item_no lẫn qc_item_no)
        try:
            url = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id={asn}&sku_id={sku}&pageno=1&count=1000"
            resp = self.sess.get(url, headers={"referer": URL_RECEIVE}, timeout=12).json()
            if self.is_ok(resp):
                lst = resp.get("data", {}).get("list", [])
                if lst:
                    for it in lst:
                        if str(it.get("sku_id")) == str(sku):
                            no = it.get("item_no") or it.get("qc_item_no") or ""
                            if no:
                                return no
                    no = lst[0].get("item_no") or lst[0].get("qc_item_no") or ""
                    if no:
                        return no
        except Exception:
            pass

        # 2. Thử gọi receiving/scan_sku_id để kích hoạt/lấy qc_item_no
        try:
            url_scan = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/receiving/scan_sku_id"
            resp_s = self.sess.post(url_scan, json={"inbound_id": asn, "sku_id": sku}, headers={"referer": URL_RECEIVE}, timeout=10).json()
            if self.is_ok(resp_s):
                lst_s = resp_s.get("data", {}).get("list", [])
                if lst_s:
                    for it in lst_s:
                        no = it.get("item_no") or it.get("qc_item_no") or ""
                        if no:
                            return no
        except Exception:
            pass

        # 3. Dự phòng chắc chắn nhất: lấy qc_item_no từ bước Judge (judge/get_working_list)
        return self.fetch_qc_item_no(asn, sku)

    def is_item_already_received(self, box_id: str, asn: str = "", sku: str = "") -> bool:
        """Kiểm tra chính xác xem ASN (và đúng SKU nếu chỉ định) đã nằm trong Box hay chưa."""
        if not box_id or self.is_fake or not asn:
            return False
        try:
            dev = box_id.strip().upper()
            self.sess.cookies.set("wms_device_id", dev)
            url = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/receiving/get_working_list?device_id={dev}&pageno=1&count=1000"
            resp = self._parse_http_response(self.sess.get(url, headers={"referer": URL_RECEIVE}, timeout=12))
            if self.is_ok(resp):
                lst = resp.get("data", {}).get("list", []) or []
                asn_str = str(asn).strip().upper()
                sku_str = str(sku or "").strip().upper()
                for it in lst:
                    if str(it.get("inbound_id") or "").strip().upper() == asn_str:
                        if not sku_str:
                            return True
                        if str(it.get("sku_id") or "").strip().upper() == sku_str:
                            return True
        except Exception:
            pass
        return False

    def are_all_items_received(self, box_id: str, asn: str, items: list) -> bool:
        """Chỉ xác nhận hoàn tất khi TOÀN BỘ SKU của đơn (đặc biệt đơn Combo) đều đã nằm trong Box."""
        if not box_id or not asn or not items or self.is_fake:
            return False
        try:
            dev = box_id.strip().upper()
            self.sess.cookies.set("wms_device_id", dev)
            url = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/receiving/get_working_list?device_id={dev}&pageno=1&count=1000"
            resp = self._parse_http_response(self.sess.get(url, headers={"referer": URL_RECEIVE}, timeout=12))
            if not self.is_ok(resp):
                return False
            lst = resp.get("data", {}).get("list", []) or []
            asn_str = str(asn).strip().upper()
            received_skus = {
                str(it.get("sku_id") or "").strip().upper()
                for it in lst
                if str(it.get("inbound_id") or "").strip().upper() == asn_str
            }
            if not received_skus:
                return False
            req_skus = {str(it.get("sku") or "").strip().upper() for it in items if it.get("sku")}
            return bool(req_skus) and req_skus.issubset(received_skus)
        except Exception:
            return False

    def receive_save_item(self, box_id: str, asn: str, sku: str, item_no: str, qty: int) -> dict:
        if self.is_fake:
            time.sleep(0.3)
            return {"retcode": 0, "message": "success"}

        dev_id = (box_id or "").strip().upper()
        if dev_id:
            self.sess.cookies.set("wms_device_id", dev_id)

        default_url = "https://wms.ssc.shopee.vn/api/apps/process/returninbound/receiving/save_received_item"
        payload = {
            "device_id":  dev_id,
            "inbound_id": asn,
            "item_no":    item_no,
            "sku_id":     sku,
            "qty":        qty,
            "uid_list":   []
        }
        return self._call("receive", payload, default_url=default_url, default_method="POST", referer=URL_RECEIVE, timeout=12)

    def auto_process_order(self, tracking: str, items: list, box_id: str, log_func=None, known_asn: str = "") -> tuple:
        if log_func: log_func(f"--- Đang xử lý: {tracking} ({len(items)} SKU) ---")

        # Tự động nhận diện kho (VNDL hoặc VNDB) trước khi thực hiện quy trình
        target_wh = self.detect_order_warehouse(tracking, known_asn=known_asn)
        if target_wh and self.active_wh != target_wh:
            if not self.allow_wh_switch:
                return False, f"Đơn {tracking} thuộc kho {target_wh} (khác kho {self.active_wh})"
            if log_func: log_func(f"  [ĐỔI KHO] Đơn {tracking} thuộc kho {target_wh} -> Tự động chuyển phiên WMS sang {target_wh}")
            self.switch_warehouse(target_wh)

        box_id = (box_id or "").strip().upper()
        if box_id and not self.is_fake:
            self.sess.cookies.set("wms_device_id", box_id)

        asn, qc_task_id = self.fetch_task_ids(tracking, log_func)
        if not asn and known_asn:
            asn = known_asn

        # Nếu ASN trả về có tiền tố RIVNDB/RIVNDL khác kho hiện tại
        if asn:
            if "RIVNDB" in asn.upper() and self.active_wh != "VNDB":
                if not self.allow_wh_switch:
                    return False, f"ASN {asn} thuộc kho VNDB (khác kho {self.active_wh})"
                if log_func: log_func(f"  [ĐỔI KHO] ASN {asn} thuộc kho VNDB -> Chuyển phiên sang VNDB")
                self.switch_warehouse("VNDB")
            elif "RIVNDL" in asn.upper() and self.active_wh != "VNDL":
                if not self.allow_wh_switch:
                    return False, f"ASN {asn} thuộc kho VNDL (khác kho {self.active_wh})"
                if log_func: log_func(f"  [ĐỔI KHO] ASN {asn} thuộc kho VNDL -> Chuyển phiên sang VNDL")
                self.switch_warehouse("VNDL")

        if not asn:
            return False, "Không lấy được ASN từ Shopee WMS"

        # Chỉ xác nhận Hoàn tất sớm khi TOÀN BỘ SKU của đơn đều đã nằm trong Box
        if self.are_all_items_received(box_id, asn, items):
            if log_func: log_func(f"  [RECEIVE OK] Đơn {asn} ({tracking}) đã hoàn tất đủ SKU trong Box {box_id}")
            return True, "Hoàn tất WMS (100% OK)"

        # 1. Bước QC Scan
        if not qc_task_id:
            for attempt in range(2):
                qc_task_id = self.fetch_qc_task_id(asn, log_func)
                if qc_task_id:
                    break
                time.sleep(0.5)

        if qc_task_id:
            for item in items:
                sku = item["sku"]
                qty = int(item.get("qty", item.get("return_qty", 1)))
                res_qc = self.save_qc_batch(qc_task_id, sku, qty)
                if not self.is_ok(res_qc):
                    msg = res_qc.get("message", "")
                    if "already" not in msg.lower() and "finished" not in msg.lower() and "completed" not in msg.lower():
                        if log_func: log_func(f"  [LỖI] QC SKU {sku}: {msg}")
                else:
                    if log_func: log_func(f"  [QC OK] SKU: {sku} (x{qty})")
                time.sleep(0.2)
            time.sleep(0.3)

            # Hoàn tất QC task trên Shopee WMS để chuyển trạng thái từ Checking (9) sang Checked (10)
            res_comp = self.qc_complete(qc_task_id)
            if not self.is_ok(res_comp) and res_comp.get("retcode") == -3042000:
                time.sleep(1.0)
                res_comp = self.qc_complete(qc_task_id)

            if self.is_ok(res_comp):
                if log_func: log_func(f"  [QC OK] Hoàn tất kiểm hàng QC -> Checked")
                data_comp = res_comp.get("data") or {}
                judge_items = data_comp.get("qc_judge_item_list")
                if judge_items:
                    res_aj = self.qc_confirm_auto_judge(asn, judge_items)
                    if self.is_ok(res_aj):
                        if log_func: log_func("  [JUDGE OK] Tự động xác nhận Judge (Auto Judge)")
            else:
                msg = res_comp.get("message", "")
                if log_func: log_func(f"  [QC NOTE] Hoàn tất QC: {msg}")
            time.sleep(0.5)

        # 2. Bước Judging (Hỗ trợ toàn diện đơn Combo nhiều SKU / số lượng lớn & SKU Mapping)
        # Kích hoạt đơn trên trang Judge qua scan_sheet_id
        try:
            self.sess.post(
                "https://wms.ssc.shopee.vn/api/apps/process/returninbound/judge/scan_sheet_id",
                json={"sheet_id": tracking, "pageno": 1, "count": 1000},
                headers={"referer": f"{URL_JUDGE}?id={asn}"},
                timeout=10
            )
        except Exception:
            pass

        # Kiểm tra xem đơn đã được Judge xong hết chưa (qua Auto Judge hoặc trước đó)
        is_all_judged = False
        try:
            r_chk = self.sess.get(f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/judge/check_is_all_judged?inbound_id={asn}", timeout=8).json()
            if self.is_ok(r_chk) and r_chk.get("data", {}).get("is_all_judged"):
                is_all_judged = True
        except Exception:
            pass

        judge_list = []
        if not is_all_judged:
            for _ in range(3):
                judge_list = self.fetch_judge_working_list(asn)
                if judge_list:
                    break
                time.sleep(1)

        judge_map = {}
        for jit in judge_list:
            j_sku = str(jit.get("sku_id") or "")
            if j_sku:
                judge_map[j_sku] = jit
            for out_s in (jit.get("outbound_sku_id_list") or []):
                judge_map[str(out_s)] = jit

        if not is_all_judged and judge_list:
            for itm in items:
                sku = itm["sku"]
                jit_info = judge_map.get(sku, {})
                qc_item_no = jit_info.get("qc_item_no") or self.fetch_qc_item_no(asn, sku)
                if not qc_item_no:
                    try:
                        self.sess.post(
                            "https://wms.ssc.shopee.vn/api/apps/process/returninbound/judge/scan_sku_id",
                            json={"inbound_id": asn, "sku_id": sku},
                            headers={"referer": f"{URL_JUDGE}?id={asn}"},
                            timeout=10
                        )
                        time.sleep(0.3)
                        qc_item_no = self.fetch_qc_item_no(asn, sku)
                    except Exception:
                        pass

                if jit_info.get("is_judged") == 1:
                    if log_func: log_func(f"  [JUDGE OK] SKU {sku} đã được Đánh giá (Judge) trước đó")
                    continue

                judge_sku = str(jit_info.get("sku_id") or sku)
                rem_j = str(itm.get("remark", order_ctx.get("remark", "")) or "")
                res_judge = self.judging_submit(asn, judge_sku, qc_item_no, follow_up_remark=rem_j)
                if not self.is_ok(res_judge):
                    msg = res_judge.get("message", "")
                    if not any(w in msg.lower() for w in ["already", "done", "all judged", "not ongoing"]):
                        if log_func: log_func(f"  [LỖI] Judging submit SKU {sku}: {msg}")
                else:
                    if log_func: log_func(f"  [JUDGE OK] Đánh giá SKU: {sku} (item_no: {qc_item_no})")
                time.sleep(0.2)

            res_conf = self.judging_confirm(asn)
            if self.is_ok(res_conf):
                if log_func: log_func("  [CONFIRM OK] Xác nhận Judge thành công (chuyển sang Judged)")
            time.sleep(0.3)
        elif is_all_judged:
            if log_func: log_func("  [JUDGE OK] Đơn đã hoàn tất Đánh giá (Judge) -> Bỏ qua, sang Nhập kho")

        # Cập nhật lại judge_list nếu lúc đầu chưa có qc_item_no
        if not judge_map:
            for jit in self.fetch_judge_working_list(asn):
                j_sku = str(jit.get("sku_id") or "")
                if j_sku:
                    judge_map[j_sku] = jit
                for out_s in (jit.get("outbound_sku_id_list") or []):
                    judge_map[str(out_s)] = jit

        # 3. Bước Receiving (Nhập kho vào Box) – Quy trình chuẩn v3
        target_id = asn if asn else tracking
        sel_ok = False
        for attempt in range(4):
            sel_resp = self.select_receiving_asn(target_id)
            if self.is_ok(sel_resp):
                if log_func: log_func("  select_receiving_asn: ✅")
                sel_ok = True
                break
            else:
                msg = sel_resp.get("message", "")
                if "not found receiveTask" in msg:
                    if log_func: log_func(f"  ⏳ Chờ WMS tạo Receive task ({attempt+1}/4, chờ 3s)...")
                    time.sleep(3)
                else:
                    if log_func: log_func(f"  select_receiving_asn: ⚠️ {msg}")
                    break
        time.sleep(0.2)

        if not sel_ok:
            res_rcv_scan = self.receive_scan_sheet(tracking)
            if not self.is_ok(res_rcv_scan) and asn != tracking:
                self.receive_scan_sheet(asn)
            time.sleep(0.2)

        for item in items:
            sku = item["sku"]
            qty = int(item.get("qty", item.get("return_qty", 1)))
            jit_info = judge_map.get(sku, {})
            # Ưu tiên lấy receive item_no theo chuẩn v3
            item_no = (
                self.get_receive_item_no(target_id, sku)
                or jit_info.get("qc_item_no")
                or self.receive_get_to_receive_item(asn, sku)
            )
            if not item_no and self.is_fake:
                item_no = f"JS{asn[-6:]}_{sku[:8]}_1"

            if item_no:
                if log_func: log_func(f"  → receive item_no: {item_no}")

            res_rcv = self.receive_save_item(box_id, asn, sku, item_no, qty)

            # Nếu đơn là SKU Mapping (Combo quy đổi sang outbound_sku_id_list / actual_sku_id_and_qty_list),
            # tự động thử Receive theo mã SKU kho thực tế trong actual_sku_id_and_qty_list
            if not self.is_ok(res_rcv) and jit_info.get("actual_sku_id_and_qty_list"):
                all_mapped_ok = True
                last_fail_resp = res_rcv
                for act_entry in jit_info.get("actual_sku_id_and_qty_list", []):
                    s_ent = str(act_entry).strip()
                    act_sku = s_ent.rsplit("(", 1)[0].strip() if "(" in s_ent else s_ent
                    act_qty = qty
                    if "(" in s_ent and s_ent.endswith(")"):
                        try:
                            act_qty = int(float(s_ent.rsplit("(", 1)[-1][:-1]))
                        except Exception:
                            pass
                    if act_sku:
                        res_try = self.receive_save_item(box_id, asn, act_sku, item_no, act_qty)
                        if not self.is_ok(res_try):
                            all_mapped_ok = False
                            last_fail_resp = res_try
                if all_mapped_ok:
                    res_rcv = {"retcode": 0, "message": "success"}
                else:
                    res_rcv = last_fail_resp

            if not self.is_ok(res_rcv):
                msg = str(res_rcv.get("message", ""))
                msg_low = msg.lower()
                # Chỉ coi là thành công nếu thực sự đã nằm trong Box hoặc hệ thống báo đã nhận đủ
                if (
                    any(w in msg_low for w in ["already", "over receivable qty"])
                    or self.is_item_already_received(box_id, asn, sku)
                ):
                    if log_func: log_func(f"  [RECEIVE OK] SKU {sku} đã nằm trong Box {box_id} (Đã nhận đủ)")
                else:
                    if log_func: log_func(f"  [LỖI] Receive SKU {sku}: {msg}")
                    return False, f"Lỗi Receive {sku}: {msg}"
            else:
                if log_func: log_func(f"  [RECEIVE OK] Đã nhập kho SKU: {sku} (x{qty}) vào Box {box_id}")
            time.sleep(0.2)

        return True, "Hoàn tất WMS (100% OK)"

    # =========================================================================
    # COMPOSABLE 3-WAVE PHASE METHODS (Dùng bởi core/wave_pipeline.py)
    # Tận dụng sẵn asn/qc_task_id từ lúc quét mã, cô lập worker, phân loại lỗi 3 tầng
    # =========================================================================

    def _sleep_cancelable(self, seconds: float, cancel_event=None) -> bool:
        """Ngủ an toàn có thể ngắt tức thì khi người dùng bấm Dừng."""
        if seconds <= 0:
            return bool(cancel_event and cancel_event.is_set())
        if cancel_event is not None:
            return bool(cancel_event.wait(seconds))
        time.sleep(seconds)
        return False

    def _check_auth_resp(self, resp: dict, phase: str):
        if not isinstance(resp, dict):
            return None
        status = resp.get("_http_status")
        raw_body = resp.get("_raw_body", "")
        msg = str(resp.get("message", ""))
        if status in (401, 403) or "<!doctype html" in raw_body.lower() or "<html" in raw_body.lower():
            return classify_wms_error(phase, retcode=resp.get("retcode"), http_status=status, message=msg, raw_body=raw_body)
        return None

    def run_phase1_qc(self, order_ctx: dict, log_func=None, cancel_event=None):
        """
        Pha 1 (Wave 1): Tra cứu ASN/QC Task (tận dụng cache từ lúc quét) -> save_qc_batch -> complete_qc_task -> confirm_auto_judge.
        Trả về: (ok: bool, err: Optional[ClassifiedError], detail: str)
        """
        tracking = order_ctx["tracking"]
        items = order_ctx.get("items", [])
        box_id = (order_ctx.get("box_id") or "").strip().upper()
        expected_wh = (order_ctx.get("wh_code") or self.active_wh or "VNDL").strip().upper()

        if cancel_event and cancel_event.is_set():
            return False, None, "Đã dừng"

        # ── Chế độ giả lập (Demo / Automated Local Test) ──
        if self.is_fake:
            self._sleep_cancelable(0.03, cancel_event)
            t_up = tracking.upper()
            if "NOASN" in t_up or "HARDERR" in t_up:
                err = classify_wms_error("QC", explicit_code="NO_ASN", message=f"Không tìm thấy ASN cho đơn {tracking}")
                return False, err, err.user_summary
            if "WRONGWH" in t_up or ("VNDB" in t_up and expected_wh == "VNDL") or ("VNDL" in t_up and expected_wh == "VNDB"):
                other = "VNDB" if expected_wh == "VNDL" else "VNDL"
                err = classify_wms_error("QC", explicit_code="WRONG_WAREHOUSE", message=f"Đơn {tracking} thuộc kho {other} (đang chạy kho {expected_wh})")
                return False, err, err.user_summary
            if "AUTH401" in t_up:
                err = classify_wms_error("QC", http_status=401, message="Session expired")
                return False, err, err.user_summary
            if not order_ctx.get("asn"):
                order_ctx["asn"] = f"RI{expected_wh}26{abs(hash(tracking)) % 899999 + 100000}"
            if not order_ctx.get("qc_task_id"):
                order_ctx["qc_task_id"] = f"QC{expected_wh}26{abs(hash(tracking)) % 899999 + 100000}"
            qc_meta_list = []
            for item in items:
                qual = int(item.get("sku_quality", order_ctx.get("sku_quality", 0)) or 0)
                d_type = int(item.get("damage_type", order_ctx.get("damage_type", 6 if qual == 1 else 0)) or (6 if qual == 1 else 0)) if qual == 1 else 0
                d_deg = int(item.get("damage_degree", order_ctx.get("damage_degree", 1 if qual == 1 else 0)) or (1 if qual == 1 else 0)) if qual == 1 else 0
                rem = str(item.get("remark", order_ctx.get("remark", "")) or "")
                qc_meta_list.append({
                    "sku": item.get("sku", ""),
                    "sku_quality": qual,
                    "damage_type": d_type,
                    "damage_degree": d_deg,
                    "remark": rem,
                })
            order_ctx["qc_meta"] = qc_meta_list
            order_ctx["qc_done"] = True
            return True, None, "QC Hoàn tất (Demo)"

        # 1. Resolve ASN & QC Task (tận dụng tối đa dữ liệu đã lấy lúc quét mã!)
        asn = (order_ctx.get("asn") or "").strip()
        qc_task_id = (order_ctx.get("qc_task_id") or "").strip()

        # Kiểm tra nhanh sai kho theo tiền tố ASN/tracking trước khi gọi API
        if asn:
            if "RIVNDB" in asn.upper() and expected_wh == "VNDL":
                err = classify_wms_error("QC", explicit_code="WRONG_WAREHOUSE", message=f"ASN {asn} thuộc kho VNDB (khác kho {expected_wh})")
                return False, err, err.user_summary
            if "RIVNDL" in asn.upper() and expected_wh == "VNDB":
                err = classify_wms_error("QC", explicit_code="WRONG_WAREHOUSE", message=f"ASN {asn} thuộc kho VNDL (khác kho {expected_wh})")
                return False, err, err.user_summary

        meta = {}
        if not asn:
            asn, fetched_task = self.fetch_task_ids(tracking, log_func=log_func, out_meta=meta)
            if fetched_task and not qc_task_id:
                qc_task_id = fetched_task
            auth_err = self._check_auth_resp(meta.get("last_resp"), "QC")
            if auth_err:
                return False, auth_err, auth_err.user_summary

        if not asn:
            # Kiểm tra nhẹ xem đơn thuộc kho kia không (read-only arrival/scan_sheet_id không đổi phiên!)
            det_wh = self.detect_order_warehouse(tracking, known_asn="")
            if det_wh and det_wh != expected_wh:
                err = classify_wms_error("QC", explicit_code="WRONG_WAREHOUSE", message=f"Đơn {tracking} thuộc kho {det_wh} (đang chạy kho {expected_wh})")
                return False, err, err.user_summary
            last_resp = meta.get("last_resp") or {}
            if last_resp.get("_http_status") in (429, 500, 502, 503, 504) or "timeout" in str(last_resp.get("message", "")).lower():
                err = classify_wms_error("QC", retcode=last_resp.get("retcode"), http_status=last_resp.get("_http_status"), message=last_resp.get("message", ""))
                return False, err, err.user_summary
            err = classify_wms_error("QC", explicit_code="NO_ASN", message="Không tìm thấy ASN trên Shopee WMS (chưa Arrive hoặc sai kho)")
            return False, err, err.user_summary

        if "RIVNDB" in asn.upper() and expected_wh == "VNDL":
            err = classify_wms_error("QC", explicit_code="WRONG_WAREHOUSE", message=f"ASN {asn} thuộc kho VNDB (khác kho {expected_wh})")
            return False, err, err.user_summary
        if "RIVNDL" in asn.upper() and expected_wh == "VNDB":
            err = classify_wms_error("QC", explicit_code="WRONG_WAREHOUSE", message=f"ASN {asn} thuộc kho VNDL (khác kho {expected_wh})")
            return False, err, err.user_summary

        order_ctx["asn"] = asn

        # Kiểm tra đã nằm đủ 100% SKU trong Box chưa (tránh xử lý lại)
        if box_id and self.are_all_items_received(box_id, asn, items):
            order_ctx["qc_done"] = True
            order_ctx["judge_done"] = True
            order_ctx["receive_done"] = True
            order_ctx["actual_box_id"] = box_id
            if log_func:
                log_func(f"  [SKIP OK] Đơn {tracking} ({asn}) đã có đủ SKU trong Box {box_id}")
            return True, None, f"Đã nằm trong Box {box_id}"

        if not qc_task_id:
            qc_task_id = self.fetch_qc_task_id(asn, log_func=log_func)
            if qc_task_id:
                order_ctx["qc_task_id"] = qc_task_id

        # 2. Thực hiện QC Scan + QC Complete nếu còn QC task
        if qc_task_id:
            qc_meta_list = []
            for item in items:
                if cancel_event and cancel_event.is_set():
                    return False, None, "Đã dừng"
                sku = item["sku"]
                qty = int(item.get("qty", item.get("return_qty", 1)))
                qual = int(item.get("sku_quality", order_ctx.get("sku_quality", 0)) or 0)
                d_type = int(item.get("damage_type", order_ctx.get("damage_type", 6 if qual == 1 else 0)) or (6 if qual == 1 else 0)) if qual == 1 else 0
                d_deg = int(item.get("damage_degree", order_ctx.get("damage_degree", 1 if qual == 1 else 0)) or (1 if qual == 1 else 0)) if qual == 1 else 0
                rem = str(item.get("remark", order_ctx.get("remark", "")) or "")
                qc_meta_list.append({
                    "sku": sku,
                    "sku_quality": qual,
                    "damage_type": d_type,
                    "damage_degree": d_deg,
                    "remark": rem,
                })
                res_qc = self.save_qc_batch(
                    qc_task_id,
                    sku,
                    qty,
                    sku_quality=qual,
                    damage_type=d_type,
                    damage_degree=d_deg,
                    remark=rem,
                )
                auth_err = self._check_auth_resp(res_qc, "QC")
                if auth_err:
                    return False, auth_err, auth_err.user_summary
                if not self.is_ok(res_qc):
                    msg = str(res_qc.get("message", ""))
                    m_low = msg.lower()
                    if not any(w in m_low for w in ("already", "finished", "completed", "checked")):
                        err = classify_wms_error("QC", retcode=res_qc.get("retcode"), http_status=res_qc.get("_http_status"), message=f"QC SKU {sku}: {msg}")
                        if err.tier in (ErrorTier.AUTH_EXPIRED, ErrorTier.TIER1_TRANSIENT):
                            return False, err, err.user_summary
                        if log_func:
                            log_func(f"  [QC NOTE] {tracking} SKU {sku}: {msg}")
                else:
                    if log_func:
                        q_tag = f"DAMAGE(type={d_type},deg={d_deg})" if qual == 1 else "GOOD"
                        log_func(f"  [QC OK] {tracking} SKU {sku} (x{qty}) [{q_tag}]")
                self._sleep_cancelable(0.04, cancel_event)
            order_ctx["qc_meta"] = qc_meta_list

            res_comp = self.qc_complete(qc_task_id)
            auth_err = self._check_auth_resp(res_comp, "QC")
            if auth_err:
                return False, auth_err, auth_err.user_summary

            if not self.is_ok(res_comp):
                retc = res_comp.get("retcode")
                msg = str(res_comp.get("message", ""))
                m_low = msg.lower()
                if retc == -3042000 or res_comp.get("_http_status") in (429, 500, 502, 503, 504):
                    err = classify_wms_error("QC", retcode=retc, http_status=res_comp.get("_http_status"), message=msg)
                    return False, err, err.user_summary
                if not any(w in m_low for w in ("already", "finished", "completed", "checked", "not ongoing")):
                    if log_func:
                        log_func(f"  [QC NOTE] {tracking} complete: {msg}")
            else:
                data_comp = res_comp.get("data") or {}
                judge_items = data_comp.get("qc_judge_item_list")
                if judge_items:
                    res_aj = self.qc_confirm_auto_judge(asn, judge_items)
                    if self.is_ok(res_aj):
                        order_ctx["auto_judged"] = True
                        if log_func:
                            log_func(f"  [AUTO JUDGE] {tracking} xác nhận Auto Judge OK")

        order_ctx["qc_done"] = True
        return True, None, "QC OK"

    def run_phase2_judge(self, order_ctx: dict, log_func=None, cancel_event=None):
        """
        Pha 2 (Wave 2): judge/scan_sheet_id -> check_is_all_judged -> get_working_list (lưu judge_map cho Pha 3) -> next_item_judge -> confirm_judge.
        """
        tracking = order_ctx["tracking"]
        asn = order_ctx.get("asn") or tracking
        items = order_ctx.get("items", [])

        if cancel_event and cancel_event.is_set():
            return False, None, "Đã dừng"
        if order_ctx.get("receive_done"):
            order_ctx["judge_done"] = True
            return True, None, "Đã xong trước đó"
        if order_ctx.get("auto_judged"):
            order_ctx["judge_done"] = True
            return True, None, "Auto Judge OK"

        if self.is_fake:
            self._sleep_cancelable(0.03, cancel_event)
            order_ctx["judge_map"] = {
                it["sku"]: {"sku_id": it["sku"], "qc_item_no": f"JS{asn[-6:]}_{idx+1}", "is_judged": 1}
                for idx, it in enumerate(items)
            }
            order_ctx["judge_done"] = True
            return True, None, "Judge OK (Demo)"

        # 1. Kích hoạt đơn trên trang Judge
        try:
            r_scan = self._parse_http_response(
                self.sess.post(
                    f"{WMS_BASE}/api/apps/process/returninbound/judge/scan_sheet_id",
                    json={"sheet_id": tracking, "pageno": 1, "count": 1000},
                    headers={"referer": f"{URL_JUDGE}?id={asn}"},
                    timeout=10,
                )
            )
            auth_err = self._check_auth_resp(r_scan, "JUDGE")
            if auth_err:
                return False, auth_err, auth_err.user_summary
        except Exception:
            pass

        # 2. Kiểm tra đơn đã được Judge xong hết chưa
        is_all_judged = False
        try:
            r_chk = self._parse_http_response(
                self.sess.get(
                    f"{WMS_BASE}/api/apps/process/returninbound/judge/check_is_all_judged?inbound_id={asn}",
                    timeout=8,
                )
            )
            auth_err = self._check_auth_resp(r_chk, "JUDGE")
            if auth_err:
                return False, auth_err, auth_err.user_summary
            if self.is_ok(r_chk) and r_chk.get("data", {}).get("is_all_judged"):
                is_all_judged = True
        except Exception:
            pass

        # 3. Nạp judge_working_list để giữ judge_map (qc_item_no + actual_sku_id_and_qty_list) cho Pha 3
        judge_list = self.fetch_judge_working_list(asn)
        if not is_all_judged and not judge_list:
            if asn and asn != tracking:
                try:
                    self._parse_http_response(
                        self.sess.post(
                            f"{WMS_BASE}/api/apps/process/returninbound/judge/scan_sheet_id",
                            json={"sheet_id": asn, "pageno": 1, "count": 1000},
                            headers={"referer": f"{URL_JUDGE}?id={asn}"},
                            timeout=10,
                        )
                    )
                except Exception:
                    pass
            self._sleep_cancelable(0.6, cancel_event)
            judge_list = self.fetch_judge_working_list(asn)
            if not judge_list:
                try:
                    r_chk2 = self._parse_http_response(
                        self.sess.get(
                            f"{WMS_BASE}/api/apps/process/returninbound/judge/check_is_all_judged?inbound_id={asn}",
                            timeout=8,
                        )
                    )
                    if self.is_ok(r_chk2) and r_chk2.get("data", {}).get("is_all_judged"):
                        is_all_judged = True
                except Exception:
                    pass

        if not is_all_judged and not judge_list:
            # Kiểm tra nhanh xem đơn đã sang sẵn bước Receiving (đã Judge trước đó) hoặc phiên đã hết hạn chưa
            try:
                sel_probe = self.select_receiving_asn(asn)
                auth_err = self._check_auth_resp(sel_probe, "JUDGE")
                if auth_err:
                    return False, auth_err, auth_err.user_summary
                if self.is_ok(sel_probe):
                    order_ctx["judge_done"] = True
                    return True, None, "Đã qua Judge -> sang Receive"
            except Exception:
                pass

        judge_map = dict(order_ctx.get("judge_map") or {})
        for jit in judge_list:
            j_sku = str(jit.get("sku_id") or "")
            if j_sku:
                judge_map[j_sku] = jit
                judge_map[j_sku.upper()] = jit
            for out_s in (jit.get("outbound_sku_id_list") or []):
                judge_map[str(out_s)] = jit
                judge_map[str(out_s).upper()] = jit
        order_ctx["judge_map"] = judge_map

        # 4. Submit Judge cho từng SKU chưa judge (giống 100% 06_wms_pipeline.js: không bỏ qua khi judge_list rỗng!)
        if not is_all_judged:
            for itm in items:
                if cancel_event and cancel_event.is_set():
                    return False, None, "Đã dừng"
                sku = itm["sku"]
                jit_info = judge_map.get(sku) or judge_map.get(sku.upper()) or {}
                if jit_info.get("is_judged") == 1:
                    continue
                qc_item_no = jit_info.get("qc_item_no") or self.fetch_qc_item_no(asn, sku)
                if not qc_item_no:
                    try:
                        self.sess.post(
                            f"{WMS_BASE}/api/apps/process/returninbound/judge/scan_sku_id",
                            json={"inbound_id": asn, "sku_id": sku},
                            headers={"referer": f"{URL_JUDGE}?id={asn}"},
                            timeout=10,
                        )
                        self._sleep_cancelable(0.2, cancel_event)
                        qc_item_no = self.fetch_qc_item_no(asn, sku)
                    except Exception:
                        pass

                judge_sku = str(jit_info.get("sku_id") or sku)
                rem_j = str(itm.get("remark", order_ctx.get("remark", "")) or "")
                res_judge = self.judging_submit(asn, judge_sku, qc_item_no, follow_up_remark=rem_j)
                auth_err = self._check_auth_resp(res_judge, "JUDGE")
                if auth_err:
                    return False, auth_err, auth_err.user_summary

                if not self.is_ok(res_judge):
                    msg = str(res_judge.get("message", ""))
                    m_low = msg.lower()
                    # Tự retry ShortageReturn theo chuẩn Bookmarklet
                    if "shortagereturn" in m_low:
                        res_judge = self._call(
                            "judging_submit",
                            {
                                "inbound_id": asn,
                                "sku_id": judge_sku,
                                "qc_item_no": qc_item_no,
                                "suggest_follow_up": 1,
                                "follow_up": 1,
                                "is_shortage": 1,
                                "is_skip_judge_result": True,
                            },
                            default_url=f"{WMS_BASE}/api/apps/process/returninbound/judge/next_item_judge",
                            default_method="POST",
                            referer=f"{URL_JUDGE}?id={asn}",
                            timeout=12,
                        )
                    if not self.is_ok(res_judge):
                        msg2 = str(res_judge.get("message", ""))
                        m2_low = msg2.lower()
                        if "judge task" in m2_low or "judgetask" in m2_low:
                            try:
                                sel_probe = self.select_receiving_asn(asn)
                                if self.is_ok(sel_probe):
                                    order_ctx["judge_done"] = True
                                    return True, None, "Đã qua Judge -> sang Receive"
                            except Exception:
                                pass
                            if int(order_ctx.get("retry_count", 0)) >= 1:
                                order_ctx["qc_done"] = False
                        if not any(w in m2_low for w in ("already", "done", "all judged", "not ongoing")):
                            err = classify_wms_error("JUDGE", retcode=res_judge.get("retcode"), http_status=res_judge.get("_http_status"), message=f"Judge SKU {sku}: {msg2}")
                            return False, err, err.user_summary
                self._sleep_cancelable(0.04, cancel_event)

            res_conf = self.judging_confirm(asn)
            auth_err = self._check_auth_resp(res_conf, "JUDGE")
            if auth_err:
                return False, auth_err, auth_err.user_summary
            if not self.is_ok(res_conf):
                msg_c = str(res_conf.get("message", ""))
                mc_low = msg_c.lower()
                if not any(w in mc_low for w in ("already", "done", "all judged", "not ongoing", "confirm")):
                    err = classify_wms_error("JUDGE", retcode=res_conf.get("retcode"), http_status=res_conf.get("_http_status"), message=f"Confirm Judge: {msg_c}")
                    if err.tier in (ErrorTier.AUTH_EXPIRED, ErrorTier.TIER1_TRANSIENT):
                        return False, err, err.user_summary

        order_ctx["judge_done"] = True
        return True, None, "Judge OK"

    def run_phase3_receive(self, order_ctx: dict, box_id: str, log_func=None, cancel_event=None):
        """
        Pha 3 (Wave 3a / 3b): select_receiving_asn (không sleep 3s x 4 chặn luồng) -> item_no -> save_received_item.
        Nếu gặp `not found receiveTask` hoặc `-3042000`, trả ngay TIER1_TRANSIENT để Pass 2 Auto-Retry xử lý!
        Nếu gặp `Similar SKU Cannot Mix` / Box Full, trả ngay TIER2_BOX_CONSTRAINT để chuyển Box phụ hoặc gom cuối lô!
        """
        tracking = order_ctx["tracking"]
        asn = order_ctx.get("asn") or tracking
        items = order_ctx.get("items", [])
        judge_map = order_ctx.get("judge_map") or {}
        received_skus = order_ctx.setdefault("received_skus", set())
        dev_id = (box_id or "").strip().upper()

        if cancel_event and cancel_event.is_set():
            return False, None, "Đã dừng"
        if order_ctx.get("receive_done"):
            return True, None, f"Đã vào Box {order_ctx.get('actual_box_id') or dev_id}"

        # ── Chế độ giả lập (Demo / Automated Local Test) ──
        if self.is_fake:
            self._sleep_cancelable(0.03, cancel_event)
            t_up = tracking.upper()
            if "RETRY" in t_up and int(order_ctx.get("retry_count", 0)) == 0:
                err = classify_wms_error("RECEIVE", retcode=-3071009, message="not found receiveTask")
                return False, err, err.user_summary
            if "SIMILAR" in t_up and dev_id == (order_ctx.get("primary_box_id") or dev_id):
                err = classify_wms_error("RECEIVE", explicit_code="SIMILAR_SKU", message="Similar Sku Can not mix in same box")
                return False, err, err.user_summary
            if "BOXFULL" in t_up and dev_id == (order_ctx.get("primary_box_id") or dev_id):
                err = classify_wms_error("RECEIVE", explicit_code="BOX_FULL", message="Box full / exceed max capacity")
                return False, err, err.user_summary
            for it in items:
                received_skus.add(str(it["sku"]).upper())
            order_ctx["receive_done"] = True
            order_ctx["actual_box_id"] = dev_id
            return True, None, f"Đã vào Box {dev_id}"

        if dev_id:
            self.sess.cookies.set("wms_device_id", dev_id)

        # 1. Kích hoạt Receive ASN (1 lượt nhanh — nếu WMS chưa kịp tạo receiveTask sẽ trả Tier 1 để Pass 2 retry!)
        sel_resp = self.select_receiving_asn(asn)
        auth_err = self._check_auth_resp(sel_resp, "RECEIVE")
        if auth_err:
            return False, auth_err, auth_err.user_summary

        if not self.is_ok(sel_resp):
            msg_sel = str(sel_resp.get("message", ""))
            ms_low = msg_sel.lower()
            if self.are_all_items_received(dev_id, asn, items):
                order_ctx["receive_done"] = True
                order_ctx["actual_box_id"] = dev_id
                return True, None, f"Đã vào Box {dev_id}"
            # Thử làm mới ASN nếu thiếu, kích hoạt scan_sheet_id rồi chờ nhẹ 0.8s trước khi select lại
            if "receivetask" in ms_low and (not asn or asn == tracking):
                try:
                    fetched_asn, fetched_tid = self.fetch_task_ids(tracking)
                    if fetched_asn:
                        asn = fetched_asn
                        order_ctx["asn"] = fetched_asn
                    if fetched_tid:
                        order_ctx["task_id"] = fetched_tid
                except Exception:
                    pass
            self.receive_scan_sheet(tracking)
            if asn != tracking:
                self.receive_scan_sheet(asn)
            if "receivetask" in ms_low:
                self._sleep_cancelable(0.8, cancel_event)
            sel_resp2 = self.select_receiving_asn(asn)
            if not self.is_ok(sel_resp2):
                msg2 = str(sel_resp2.get("message", msg_sel))
                if "receivetask" in msg2.lower() and not judge_map:
                    order_ctx["judge_done"] = False
                err = classify_wms_error(
                    "RECEIVE",
                    retcode=sel_resp2.get("retcode", sel_resp.get("retcode")),
                    http_status=sel_resp2.get("_http_status"),
                    message=msg2,
                )
                return False, err, err.user_summary

        # 2. Receive từng SKU chưa nhận vào dev_id
        for item in items:
            if cancel_event and cancel_event.is_set():
                return False, None, "Đã dừng"
            sku = item["sku"]
            sku_up = str(sku).strip().upper()
            if sku_up in received_skus:
                continue
            qty = int(item.get("qty", item.get("return_qty", 1)))
            jit_info = judge_map.get(sku) or judge_map.get(sku_up) or {}

            item_no = (
                self.get_receive_item_no(asn, sku)
                or jit_info.get("qc_item_no")
                or self.receive_get_to_receive_item(asn, sku)
            )

            res_rcv = self.receive_save_item(dev_id, asn, sku, item_no, qty)
            auth_err = self._check_auth_resp(res_rcv, "RECEIVE")
            if auth_err:
                return False, auth_err, auth_err.user_summary

            # Dự phòng SKU Mapping (Combo quy đổi) — đã sửa bug giữ lại lỗi nếu map thứ 2 fail
            if not self.is_ok(res_rcv) and jit_info.get("actual_sku_id_and_qty_list"):
                all_mapped_ok = True
                last_fail_resp = res_rcv
                for act_entry in jit_info.get("actual_sku_id_and_qty_list", []):
                    s_ent = str(act_entry).strip()
                    act_sku = s_ent.rsplit("(", 1)[0].strip() if "(" in s_ent else s_ent
                    act_qty = qty
                    if "(" in s_ent and s_ent.endswith(")"):
                        try:
                            act_qty = int(float(s_ent.rsplit("(", 1)[-1][:-1]))
                        except Exception:
                            pass
                    if act_sku:
                        res_try = self.receive_save_item(dev_id, asn, act_sku, item_no, act_qty)
                        if not self.is_ok(res_try):
                            all_mapped_ok = False
                            last_fail_resp = res_try
                if all_mapped_ok:
                    res_rcv = {"retcode": 0, "message": "success"}
                else:
                    res_rcv = last_fail_resp

            if not self.is_ok(res_rcv):
                msg = str(res_rcv.get("message", ""))
                m_low = msg.lower()
                if any(w in m_low for w in ("already", "over receivable qty", "has been received")) or self.is_item_already_received(dev_id, asn, sku):
                    received_skus.add(sku_up)
                else:
                    err = classify_wms_error(
                        "RECEIVE",
                        retcode=res_rcv.get("retcode"),
                        http_status=res_rcv.get("_http_status"),
                        message=f"SKU {sku}: {msg}",
                    )
                    return False, err, err.user_summary
            else:
                received_skus.add(sku_up)
            self._sleep_cancelable(0.03, cancel_event)

        order_ctx["receive_done"] = True
        order_ctx["actual_box_id"] = dev_id
        return True, None, f"Đã vào Box {dev_id}"
