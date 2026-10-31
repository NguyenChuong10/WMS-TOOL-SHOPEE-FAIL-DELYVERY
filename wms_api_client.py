import time
import requests
from typing import Optional
from config_utils import (
    WMS_BASE,
    URL_ARRIVING,
    URL_QC,
    URL_JUDGE,
    URL_RECEIVE,
    load_config,
    load_patterns,
    parse_cookie_str,
)


class WMSApiClient:
    """Client gọi trực tiếp API Shopee WMS cho Arriving, QC, Judging, Mass Receive (Chuẩn FDv2)."""

    def __init__(self, cookies: dict, csrf: str, patterns: dict, wh_code: str):
        self.cookies = dict(cookies) if cookies else {}
        self.csrf = csrf or self.cookies.get("csrftoken", "")
        self.patterns = dict(patterns) if patterns else {}
        self.wh_code = (wh_code or "VNDL").strip().upper()
        cookie_wh = self.cookies.get("setting_whs_v2") or self.cookies.get("setting_whs") or self.wh_code
        self.active_wh = cookie_wh

        self.cookies["setting_whs"] = self.wh_code
        self.cookies["setting_whs_v2"] = self.wh_code
        self.cookies["wms_setting_whs_v2"] = self.wh_code

        self.sess = requests.Session()
        if self.cookies:
            self.sess.cookies.update(self.cookies)
        self.sess.headers.update({
            "accept": "application/json, text/plain, */*",
            "accept-language": "en-US,en;q=0.9,vi;q=0.8",
            "content-type": "application/json;charset=UTF-8",
            "x-cctv-tenant-id": "WMS",
            "x-csrftoken": self.csrf,
            "origin": WMS_BASE,
            "referer": URL_QC,
            "user-agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            ),
            "sec-fetch-dest": "empty",
            "sec-fetch-mode": "cors",
            "sec-fetch-site": "same-origin",
        })

        if self.cookies and self.wh_code and cookie_wh != self.wh_code:
            self.switch_warehouse(self.wh_code)

    @staticmethod
    def extract_qty_from_item(it: dict) -> int:
        """Trích xuất chính xác số lượng cần kiểm (Return/Expected Qty) của SKU từ dict API Shopee WMS (Chuẩn FDv2)."""
        if not isinstance(it, dict):
            return 1
        # 1. Ưu tiên cao nhất: receivable_qty (từ riqc/get_qc_sku_info)
        if it.get("receivable_qty") is not None and str(it.get("receivable_qty")).strip() != "":
            try:
                iv = int(float(it.get("receivable_qty")))
                if iv > 0:
                    return iv
            except Exception:
                pass

        # 2. Kiểm tra actual_sku_id_and_qty_list cho đơn Combo Mapping (VD: ["44373010956_296869604010(5)"])
        act_lst = it.get("actual_sku_id_and_qty_list")
        if isinstance(act_lst, list) and act_lst:
            total_act = 0
            for entry in act_lst:
                s = str(entry).strip()
                if "(" in s and s.endswith(")"):
                    try:
                        q_str = s.rsplit("(", 1)[-1][:-1]
                        total_act += int(float(q_str))
                    except Exception:
                        pass
            if total_act > 0:
                return total_act

        # 3. Các trường số lượng khác
        for k in (
            "expected_qty", "expect_qty", "return_qty", "returnQty", "total_qty",
            "to_qc_qty", "un_qc_qty", "order_qty", "apply_qty", "asn_qty",
            "plan_qty", "planned_qty", "to_receive_qty", "remain_qty",
            "sku_qty", "item_qty", "batch_qty", "qty", "quantity", "count"
        ):
            val = it.get(k)
            if val is not None and str(val).strip() != "":
                try:
                    iv = int(float(val))
                    if iv > 0:
                        return iv
                except Exception:
                    pass
        return 1

    @staticmethod
    def extract_barcodes_from_item(it: dict) -> list:
        """Trích xuất tất cả mã vạch / UPC phụ của SKU từ API Shopee WMS (Chuẩn FDv2)."""
        if not isinstance(it, dict):
            return []
        codes = []
        for k in (
            "barcode", "upc", "upc_code", "upc_barcode", "upc_barcode1", "upc_barcode2",
            "upc_barcode3", "upc_barcode4", "upc_barcode5", "barcode_list", "pms_barcode_list",
            "wms_upc", "wms_upc1", "wms_upc2", "item_code", "variation_sku",
            "seller_sku", "reference_sku", "model_sku", "outbound_sku_id_list",
            "ext_sku", "product_code", "vendor_sku", "shop_sku", "external_sku",
            "barcode_no", "outer_id", "custom_sku", "upc_list"
        ):
            v = it.get(k)
            if not v:
                continue
            if isinstance(v, list):
                for elem in v:
                    s = str(elem).strip()
                    if s and s.lower() not in ("none", "nan", "null") and s not in codes:
                        codes.append(s)
            else:
                for part in str(v).replace(";", ",").split(","):
                    s = part.strip()
                    if s and s.lower() not in ("none", "nan", "null") and s not in codes:
                        codes.append(s)

        act_lst = it.get("actual_sku_id_and_qty_list")
        if isinstance(act_lst, list):
            for entry in act_lst:
                s = str(entry).strip()
                if "(" in s:
                    base_sku = s.rsplit("(", 1)[0].strip()
                    if base_sku and base_sku not in codes:
                        codes.append(base_sku)
        return codes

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

        try:
            if method == "GET":
                r = self.sess.get(url, params=payload, headers=headers, timeout=timeout)
            else:
                r = self.sess.post(url, json=payload, headers=headers, timeout=timeout)
            return r.json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def switch_warehouse(self, target_wh: str) -> bool:
        if not target_wh:
            return False
        target_wh = str(target_wh).strip().upper()
        if self.active_wh == target_wh:
            return True

        self.cookies["setting_whs"] = target_wh
        self.cookies["setting_whs_v2"] = target_wh
        self.cookies["wms_setting_whs_v2"] = target_wh
        self.sess.cookies.set("setting_whs", target_wh)
        self.sess.cookies.set("setting_whs_v2", target_wh)
        self.sess.cookies.set("wms_setting_whs_v2", target_wh)
        self.active_wh = target_wh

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
        return True

    def detect_order_warehouse(self, tracking: str, known_asn: str = "") -> str:
        """Tự động kiểm tra xem đơn thuộc kho VNDL hay VNDB theo đúng dữ liệu API WMS Shopee."""
        for code in [known_asn, tracking]:
            c_up = str(code or "").upper().strip()
            if "RIVNDL" in c_up:
                return "VNDL"
            if "RIVNDB" in c_up:
                return "VNDB"

        first_wh = self.active_wh or self.wh_code or "VNDL"
        alt_wh = "VNDB" if first_wh == "VNDL" else "VNDL"
        url_arr = f"{WMS_BASE}/api/apps/process/returninbound/arrival/scan_sheet_id"

        try:
            r1 = self.sess.post(url_arr, json={"sheet_id": tracking, "wh_code": first_wh}, headers={"referer": URL_ARRIVING}, timeout=8).json()
            if self.is_ok(r1):
                lst1 = r1.get("data", {}).get("list", []) or []
                if lst1 and isinstance(lst1[0], dict):
                    wh_list = lst1[0].get("outbound_whs_id_list") or []
                    inb = str(lst1[0].get("inbound_id") or "").upper()
                    if "VNDL" in wh_list or "RIVNDL" in inb:
                        return "VNDL"
                    if "VNDB" in wh_list or "RIVNDB" in inb:
                        return "VNDB"
                    if wh_list:
                        return str(wh_list[0]).upper()
                    return first_wh
            msg1 = str(r1.get("message", "")).lower()
            if "belongs to vndb" in msg1 or "vndb" in msg1:
                return "VNDB"
            if "belongs to vndl" in msg1 or "vndl" in msg1:
                return "VNDL"
        except Exception:
            pass

        try:
            r2 = self.sess.post(url_arr, json={"sheet_id": tracking, "wh_code": alt_wh}, headers={"referer": URL_ARRIVING}, timeout=8).json()
            if self.is_ok(r2):
                lst2 = r2.get("data", {}).get("list", []) or []
                if lst2 and isinstance(lst2[0], dict):
                    wh_list2 = lst2[0].get("outbound_whs_id_list") or []
                    inb2 = str(lst2[0].get("inbound_id") or "").upper()
                    if "VNDB" in wh_list2 or "RIVNDB" in inb2:
                        return "VNDB"
                    if "VNDL" in wh_list2 or "RIVNDL" in inb2:
                        return "VNDL"
                    if wh_list2:
                        return str(wh_list2[0]).upper()
                    return alt_wh
        except Exception:
            pass

        try:
            url_qc = f"{WMS_BASE}/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id={tracking}&pageno=1&count=10"
            rq = self.sess.get(url_qc, timeout=8).json()
            if self.is_ok(rq):
                dq = rq.get("data", {})
                inb_q = str(dq.get("inbound_id") or dq.get("asn") or "").upper()
                if "RIVNDL" in inb_q:
                    return "VNDL"
                if "RIVNDB" in inb_q:
                    return "VNDB"
                lq = dq.get("list", [])
                if lq and isinstance(lq[0], dict):
                    inb_q2 = str(lq[0].get("inbound_id") or lq[0].get("asn") or "").upper()
                    if "RIVNDL" in inb_q2:
                        return "VNDL"
                    if "RIVNDB" in inb_q2:
                        return "VNDB"
        except Exception:
            pass

        return first_wh

    def detect_order_warehouse_arriving(self, tracking: str) -> tuple:
        """Kiểm tra kho cho Arriving và trả về (kho, scan_resp) để tận dụng kết quả scan."""
        t_up = str(tracking or "").upper().strip()
        if "RIVNDB" in t_up:
            first_wh = "VNDB"
        elif "RIVNDL" in t_up:
            first_wh = "VNDL"
        else:
            first_wh = self.active_wh or self.wh_code or "VNDL"

        alt_wh = "VNDB" if first_wh == "VNDL" else "VNDL"
        url = f"{WMS_BASE}/api/apps/process/returninbound/arrival/scan_sheet_id"

        resp1 = None
        try:
            resp1 = self.sess.post(url, json={"sheet_id": tracking, "wh_code": first_wh}, headers={"referer": URL_ARRIVING}, timeout=10).json()
            if self.is_ok(resp1):
                lst = resp1.get("data", {}).get("list", []) or []
                if lst and isinstance(lst[0], dict):
                    wh_list = lst[0].get("outbound_whs_id_list") or []
                    inb = str(lst[0].get("inbound_id") or "").upper()
                    if "VNDB" in wh_list or "RIVNDB" in inb:
                        return "VNDB", resp1
                    if "VNDL" in wh_list or "RIVNDL" in inb:
                        return "VNDL", resp1
                    if wh_list:
                        return str(wh_list[0]).upper(), resp1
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

        try:
            resp2 = self.sess.post(url, json={"sheet_id": tracking, "wh_code": alt_wh}, headers={"referer": URL_ARRIVING}, timeout=10).json()
            if self.is_ok(resp2):
                lst2 = resp2.get("data", {}).get("list", []) or []
                if lst2 and isinstance(lst2[0], dict):
                    wh_list2 = lst2[0].get("outbound_whs_id_list") or []
                    inb2 = str(lst2[0].get("inbound_id") or "").upper()
                    if "VNDB" in wh_list2 or "RIVNDB" in inb2:
                        return "VNDB", resp2
                    if "VNDL" in wh_list2 or "RIVNDL" in inb2:
                        return "VNDL", resp2
                    if wh_list2:
                        return str(wh_list2[0]).upper(), resp2
                    return alt_wh, resp2
        except Exception:
            pass

        return first_wh, resp1

    def arriving(self, tracking: str, status_type: str = "Good") -> dict:
        """Thực hiện chuỗi Arrive WMS chuẩn FDv2: tự động nhận diện kho -> scan_sheet_id -> create_accept_reject_arrival."""
        try:
            detected_wh, scan_resp = self.detect_order_warehouse_arriving(tracking)
            if detected_wh and self.active_wh != detected_wh:
                self.switch_warehouse(detected_wh)

            resp1 = scan_resp
            url_scan = f"{WMS_BASE}/api/apps/process/returninbound/arrival/scan_sheet_id"
            if not resp1 or not self.is_ok(resp1):
                r1 = self.sess.post(url_scan, json={"sheet_id": tracking, "wh_code": self.active_wh}, headers={"referer": URL_ARRIVING}, timeout=15)
                resp1 = r1.json()

            asn_id = ""
            return_channel_id = "50021"
            if self.is_ok(resp1):
                data = resp1.get("data", {}) or {}
                lst = data.get("list", []) or []
                if lst:
                    asn_id = lst[0].get("asn_id") or lst[0].get("inbound_id") or ""
                    return_channel_id = lst[0].get("return_channel_id") or "50021"
                if not asn_id:
                    asn_id = data.get("asn_id") or data.get("inbound_id") or ""

            if not asn_id:
                msg = str((resp1 or {}).get("message", ""))
                msg_low = msg.lower()
                if any(k in msg_low for k in ["already", "not in pending/in transit status", "exist"]):
                    return {"status": "ok", "message": "Đơn đã được Arrive trước đó trên WMS", "detected_wh": detected_wh or self.active_wh}
                return {"status": "error", "message": msg or "Không tìm thấy ASN ID từ WMS", "detected_wh": detected_wh or self.active_wh, "raw": resp1}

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
                return {"status": "ok", "message": "Arrive thành công", "asn_id": asn_id, "channel": return_channel_id, "detected_wh": detected_wh or self.active_wh}
            else:
                msg2 = str(resp2.get("message", "Lỗi tạo arrival"))
                if any(k in msg2.lower() for k in ["already", "not in pending/in transit status"]):
                    return {"status": "ok", "message": "Đơn đã được Arrive trước đó trên WMS", "asn_id": asn_id, "detected_wh": detected_wh or self.active_wh}
                return {"status": "error", "message": msg2, "detected_wh": detected_wh or self.active_wh, "raw": resp2}
        except Exception as e:
            return {"status": "error", "message": str(e)}

    def _fetch_task_ids_inner(self, tracking: str):
        asn = ""
        qc_task_id = ""
        self._last_qc_sku_list = []
        self._last_rcv_sku_list = []

        if tracking.upper().startswith("RI"):
            asn = tracking
            qc_task_id = self.fetch_qc_task_id(asn)
            return asn, qc_task_id

        try:
            url1 = f"{WMS_BASE}/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id={tracking}&pageno=1&count=9999"
            resp1 = self.sess.get(url1, timeout=12).json()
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
                            self._last_qc_sku_list = lst[0]["sku_list"]
        except Exception:
            pass

        if not asn:
            try:
                url_rcv = f"{WMS_BASE}/api/apps/process/returninbound/receiving/scan_sheet_id"
                resp_rcv = self.sess.post(url_rcv, json={"sheet_id": tracking, "pageno": 1, "count": 1000}, timeout=12).json()
                if self.is_ok(resp_rcv):
                    d = resp_rcv.get("data") or {}
                    if isinstance(d, dict):
                        asn = d.get("inbound_id") or d.get("asn") or d.get("asn_id") or ""
                        if isinstance(d.get("list"), list) and d["list"]:
                            first_rcv = d["list"][0]
                            if not asn:
                                asn = first_rcv.get("inbound_id") or first_rcv.get("asn") or first_rcv.get("asn_id") or ""
                            if isinstance(first_rcv.get("asn_sku_list"), list):
                                self._last_rcv_sku_list = first_rcv["asn_sku_list"]
                    elif isinstance(d, list) and d:
                        asn = d[0].get("inbound_id") or d[0].get("asn") or d[0].get("asn_id") or ""
                        if isinstance(d[0].get("asn_sku_list"), list):
                            self._last_rcv_sku_list = d[0]["asn_sku_list"]
            except Exception:
                pass

        if not asn:
            try:
                url2 = f"{WMS_BASE}/api/apps/process/returninbound/judge/scan_sheet_id"
                resp2 = self.sess.post(url2, json={"sheet_id": tracking, "pageno": 1, "count": 1000}, timeout=12).json()
                if self.is_ok(resp2):
                    lst2 = resp2.get("data", {}).get("list", [])
                    if lst2:
                        asn = lst2[0].get("inbound_id") or lst2[0].get("asn") or lst2[0].get("asn_id") or ""
            except Exception:
                pass

        if not asn:
            return "", ""

        if not qc_task_id:
            qc_task_id = self.fetch_qc_task_id(asn)
        return asn, qc_task_id

    def fetch_task_ids(self, tracking: str):
        asn, qc_task_id = self._fetch_task_ids_inner(tracking)
        if not asn:
            alt_wh = "VNDL" if self.active_wh == "VNDB" else "VNDB"
            cur_wh = self.active_wh
            if self.switch_warehouse(alt_wh):
                asn_alt, qc_task_alt = self._fetch_task_ids_inner(tracking)
                if asn_alt:
                    return asn_alt, qc_task_alt
                self.switch_warehouse(cur_wh)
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

    @classmethod
    def _parse_sku_list(cls, lst: list) -> list:
        """Phân tích và cộng dồn số lượng theo SKU từ danh sách item trả về của Shopee WMS API (Chuẩn FDv2)."""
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

            qty = cls.extract_qty_from_item(it)
            imgs = it.get("sku_images")
            first_img = imgs[0] if isinstance(imgs, list) and imgs else ""
            img = str(it.get("image_url") or it.get("sku_image") or first_img or "").strip()
            name = str(it.get("sku_name") or it.get("item_name") or it.get("name") or "").strip()
            barcodes = cls.extract_barcodes_from_item(it)
            if "_" in sku_id:
                for p in sku_id.split("_"):
                    if p.strip() and p.strip() not in barcodes:
                        barcodes.append(p.strip())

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

    def fetch_qc_sku_info(self, task_id: str, sku_id: str) -> dict:
        """Lấy chi tiết SKU từ riqc/get_qc_sku_info (chứa receivable_qty, sku_name, upc_barcode3...)."""
        if not task_id or not sku_id:
            return {}
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/riqc/get_qc_sku_info?task_id={task_id}&sku_id={sku_id}"
            resp = self.sess.get(url, timeout=10).json()
            if self.is_ok(resp):
                data = resp.get("data")
                if isinstance(data, dict):
                    return data
        except Exception:
            pass
        return {}

    def _fetch_order_skus_inner(self, tracking: str):
        asn, task_id = self.fetch_task_ids(tracking)
        items = []

        # 1. Thử lấy danh sách món qua riqc/get_qc_work_list
        if task_id:
            try:
                url = f"{WMS_BASE}/api/apps/process/returninbound/riqc/get_qc_work_list?task_id={task_id}&pageno=1&count=100"
                resp = self.sess.get(url, timeout=12).json()
                if self.is_ok(resp):
                    lst = resp.get("data", {}).get("list", [])
                    items = self._parse_sku_list(lst)
            except Exception:
                pass

        # 1b. Dự phòng riqc/get_working_list_summary nếu get_qc_work_list trống
        if not items and task_id:
            try:
                url_s = f"{WMS_BASE}/api/apps/process/returninbound/riqc/get_working_list_summary?task_id={task_id}"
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
                url_j = f"{WMS_BASE}/api/apps/process/returninbound/judge/get_working_list?inbound_id={asn}&pageno=1&count=100"
                resp_j = self.sess.get(url_j, timeout=12).json()
                if self.is_ok(resp_j):
                    lst = resp_j.get("data", {}).get("list", [])
                    items = self._parse_sku_list(lst)
            except Exception:
                pass

        # 3. Nếu vẫn chưa có items, thử receiving/get_to_receive_item_list hoặc asn_sku_list
        if not items and asn:
            try:
                url_r = f"{WMS_BASE}/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id={asn}&sku_id=&qc_item_no="
                resp_r = self.sess.get(url_r, timeout=12).json()
                if self.is_ok(resp_r):
                    lst = resp_r.get("data", {}).get("list", [])
                    items = self._parse_sku_list(lst)
            except Exception:
                pass
        if not items and getattr(self, "_last_qc_sku_list", None):
            items = self._parse_sku_list(self._last_qc_sku_list)
        if not items and getattr(self, "_last_rcv_sku_list", None):
            items = self._parse_sku_list(self._last_rcv_sku_list)

        # 4. Bổ sung chi tiết từng SKU qua riqc/get_qc_sku_info để lấy chính xác receivable_qty, sku_name và upc_barcode
        if task_id and items:
            for it in items:
                sku_code = it.get("sku", "")
                if not sku_code:
                    continue
                detail = self.fetch_qc_sku_info(task_id, sku_code)
                if detail:
                    if detail.get("receivable_qty") is not None:
                        it["return_qty"] = self.extract_qty_from_item(detail)
                    d_name = str(detail.get("sku_name") or detail.get("item_name") or "").strip()
                    if d_name and not it.get("item_name"):
                        it["item_name"] = d_name
                        it["name"] = d_name
                    d_imgs = detail.get("sku_images")
                    if isinstance(d_imgs, list) and d_imgs and not it.get("image"):
                        it["image"] = str(d_imgs[0]).strip()
                    for bc in self.extract_barcodes_from_item(detail):
                        if bc not in it["barcodes"]:
                            it["barcodes"].append(bc)

        return asn, task_id, items

    def fetch_order_skus(self, tracking: str):
        asn, task_id, items = self._fetch_order_skus_inner(tracking)
        if not items:
            alt_wh = "VNDL" if self.active_wh == "VNDB" else "VNDB"
            cur_wh = self.active_wh
            if self.switch_warehouse(alt_wh):
                asn_alt, task_alt, items_alt = self._fetch_order_skus_inner(tracking)
                if items_alt:
                    return asn_alt, task_alt, items_alt
                self.switch_warehouse(cur_wh)
        return asn, task_id, items

    def resolve_sku_by_barcode(self, task_id: str, scanned_code: str, expected_skus: list = None) -> str:
        """Tra cứu mã vạch phụ / mã vạch kết nối nhiều SKU qua API riqc/scan_sku_id (Chuẩn FDv2)."""
        if not task_id or not scanned_code:
            return ""
        exp_set = {str(s).strip() for s in (expected_skus or []) if s}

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
                is_normal = (is_abn in (0, "0", False, "N", "n"))
                candidates.append((s_id, is_normal, it))

            if not candidates:
                return ""
            if exp_set:
                for s_id, is_norm, _ in candidates:
                    if is_norm and s_id in exp_set:
                        return s_id
                for s_id, _, _ in candidates:
                    if s_id in exp_set:
                        return s_id
            for s_id, is_norm, _ in candidates:
                if is_norm:
                    return s_id
            return candidates[0][0]

        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/riqc/scan_sku_id?task_id={task_id}&sku_id={scanned_code}"
            resp = self.sess.get(url, headers={"referer": URL_QC}, timeout=8).json()
            if self.is_ok(resp):
                lst = resp.get("data", {}).get("list", []) or []
                best = _pick_best_sku(lst)
                if best:
                    return best
        except Exception:
            pass

        try:
            url_post = f"{WMS_BASE}/api/apps/process/returninbound/riqc/scan_sku_id"
            resp_p = self.sess.post(url_post, json={"task_id": task_id, "sku_id": scanned_code}, headers={"referer": URL_QC}, timeout=8).json()
            if self.is_ok(resp_p):
                lst_p = resp_p.get("data", {}).get("list", []) or []
                best = _pick_best_sku(lst_p)
                if best:
                    return best
        except Exception:
            pass
        return ""

    def save_qc_batch(self, task_id: str, sku: str, qty: int) -> dict:
        default_url = f"{WMS_BASE}/api/apps/process/returninbound/riqc/save_qc_batch"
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
        return self._call("qc_scan", payload, default_url=default_url, default_method="POST", referer=URL_QC, timeout=15)

    def qc_scan(self, target_id: str, sku: str, qty: int, task_id: str = "") -> dict:
        return self.save_qc_batch(task_id or target_id, sku, qty)

    def qc_complete(self, target_id: str = "", task_id: str = "", return_reason: int = 0) -> dict:
        tid = task_id or target_id
        default_url = f"{WMS_BASE}/api/apps/process/returninbound/riqc/complete_qc_task"
        payload = {"task_id": tid, "return_reason": return_reason}
        return self._call("qc_complete", payload, default_url=default_url, default_method="POST", referer=URL_QC, timeout=15)

    def qc_confirm_auto_judge(self, inbound_id: str, qc_judge_item_list: list) -> dict:
        default_url = f"{WMS_BASE}/api/apps/process/returninbound/riqc/confirm_auto_judge"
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
        if not asn:
            return []
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/judge/get_working_list?inbound_id={asn}&pageno=1&count=100"
            resp = self.sess.get(url, headers={"referer": f"{URL_JUDGE}?id={asn}"}, timeout=12).json()
            if self.is_ok(resp):
                return resp.get("data", {}).get("list", []) or []
        except Exception:
            pass
        return []

    def fetch_qc_item_no(self, asn: str, sku: str, qc_task_id: str = "") -> str:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/judge/search_sku_checked_list?inbound_id={asn}&sku_id={sku}&qc_item_no=&pageno=1&count=1000"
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

    def judging_init(self, sheet_id: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/judge/scan_sheet_id"
            return self.sess.post(url, json={"sheet_id": sheet_id, "pageno": 1, "count": 1000}, headers={"referer": URL_JUDGE}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def judging_scan_sku(self, asn: str, sku: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/judge/scan_sku_id"
            return self.sess.post(url, json={"inbound_id": asn, "sku_id": sku}, headers={"referer": f"{URL_JUDGE}?id={asn}"}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def judging_submit(self, target_id: str, sku: str, qc_item_no: str = "") -> dict:
        default_url = f"{WMS_BASE}/api/apps/process/returninbound/judge/next_item_judge"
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
            "follow_up_remark": "",
            "judge_result": 0,
            "is_fast_flow": 0
        }
        return self._call("judging_submit", payload, default_url=default_url, default_method="POST", referer=f"{URL_JUDGE}?id={target_id}", timeout=15)

    def judging_confirm(self, target_id: str) -> dict:
        try:
            self.sess.get(f"{WMS_BASE}/api/apps/process/returninbound/judge/check_is_all_judged?inbound_id={target_id}", timeout=8)
        except Exception:
            pass
        default_url = f"{WMS_BASE}/api/apps/process/returninbound/judge/confirm_judge"
        return self._call("judging_confirm", {"inbound_id": target_id}, default_url=default_url, default_method="POST", referer=f"{URL_JUDGE}?id={target_id}", timeout=15)

    def scan_device_id(self, box_id: str) -> dict:
        try:
            dev_id = (box_id or "").strip().upper()
            if dev_id:
                self.sess.cookies.set("wms_device_id", dev_id)
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/scan_device_id"
            return self.sess.post(url, json={"device_id": dev_id}, headers={"referer": URL_RECEIVE}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def scan_receiving_sheet_id(self, sheet_id: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/scan_sheet_id"
            return self.sess.post(url, json={"sheet_id": sheet_id, "pageno": 1, "count": 1000}, headers={"referer": URL_RECEIVE}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def receiving_scan_sku(self, asn: str, sku: str, box_id: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/scan_sku_id"
            return self.sess.post(url, json={"device_id": box_id, "inbound_id": asn, "sku_id": sku}, headers={"referer": URL_RECEIVE}, timeout=12).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def select_receiving_asn(self, asn: str) -> dict:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/select_receiving_asn"
            return self.sess.post(url, json={"inbound_id": asn}, headers={"referer": URL_RECEIVE}, timeout=15).json()
        except Exception as e:
            return {"retcode": -1, "message": str(e)}

    def get_receive_item_no(self, asn: str, sku: str) -> str:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id={asn}&sku_id={sku}&pageno=1&count=100"
            resp = self.sess.get(url, headers={"referer": URL_RECEIVE}, timeout=12).json()
            if self.is_ok(resp):
                lst = resp.get("data", {}).get("list", [])
                if lst:
                    return lst[0].get("item_no", "")
        except Exception:
            pass
        return ""

    def receive_get_to_receive_item(self, asn: str, sku: str) -> str:
        try:
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id={asn}&sku_id={sku}&pageno=1&count=1000"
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

        try:
            url_scan = f"{WMS_BASE}/api/apps/process/returninbound/receiving/scan_sku_id"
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

        return self.fetch_qc_item_no(asn, sku)

    def is_item_already_received(self, box_id: str, asn: str = "", sku: str = "") -> bool:
        """Kiểm tra xem ASN / SKU đã nằm trong danh sách đã nhận (receiving/get_working_list) của Box chưa."""
        if not box_id:
            return False
        try:
            dev = box_id.strip().upper()
            self.sess.cookies.set("wms_device_id", dev)
            url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/get_working_list?device_id={dev}&pageno=1&count=1000"
            resp = self.sess.get(url, headers={"referer": URL_RECEIVE}, timeout=12).json()
            if self.is_ok(resp):
                lst = resp.get("data", {}).get("list", []) or []
                for it in lst:
                    if asn and str(it.get("inbound_id")) == str(asn):
                        if not sku or str(it.get("sku_id")) == str(sku):
                            return True
                        return True
                    if not asn and sku and str(it.get("sku_id")) == str(sku):
                        return True
        except Exception:
            pass
        return False

    def receive(self, target_id: str, sku: str, qty: int, box_id: str, item_no: str = "") -> dict:
        dev_id = (box_id or "").strip().upper()
        if dev_id:
            self.sess.cookies.set("wms_device_id", dev_id)
        default_url = f"{WMS_BASE}/api/apps/process/returninbound/receiving/save_received_item"
        payload = {
            "device_id": dev_id,
            "inbound_id": target_id,
            "item_no": item_no,
            "sku_id": sku,
            "qty": qty,
            "uid_list": []
        }
        return self._call("receive", payload, default_url=default_url, default_method="POST", referer=URL_RECEIVE, timeout=15)

    def auto_process_order(self, tracking: str, items: list, box_id: str, known_asn: str = "") -> tuple:
        """Quy trình tự động hóa QC -> Judging -> Mass Receive chuẩn FDv2 (hỗ trợ Combo, SKU Mapping, Auto Judge)."""
        target_wh = self.detect_order_warehouse(tracking, known_asn=known_asn)
        if target_wh and self.active_wh != target_wh:
            self.switch_warehouse(target_wh)

        box_id = (box_id or "").strip().upper()
        if box_id:
            self.sess.cookies.set("wms_device_id", box_id)
            self.scan_device_id(box_id)

        asn, qc_task_id = self.fetch_task_ids(tracking)
        if not asn and known_asn:
            asn = known_asn

        if asn:
            if "RIVNDB" in asn.upper() and self.active_wh != "VNDB":
                self.switch_warehouse("VNDB")
            elif "RIVNDL" in asn.upper() and self.active_wh != "VNDL":
                self.switch_warehouse("VNDL")

        if not asn:
            first_sku = items[0].get("sku", "") if items else ""
            if first_sku and self.is_item_already_received(box_id, "", first_sku):
                return True, "Hoàn tất WMS (100% OK)"
            return False, "Không lấy được ASN từ Shopee WMS"

        if self.is_item_already_received(box_id, asn):
            return True, "Hoàn tất WMS (100% OK)"

        # 1. Bước QC Scan & Complete
        if not qc_task_id:
            for _ in range(2):
                qc_task_id = self.fetch_qc_task_id(asn)
                if qc_task_id:
                    break
                time.sleep(0.5)

        if qc_task_id:
            for item in items:
                sku = item["sku"]
                qty = int(item.get("qty", item.get("return_qty", 1)))
                if qty <= 0:
                    continue
                self.save_qc_batch(qc_task_id, sku, qty)
                time.sleep(0.2)
            time.sleep(0.3)

            res_comp = self.qc_complete(task_id=qc_task_id)
            if not self.is_ok(res_comp) and res_comp.get("retcode") == -3042000:
                time.sleep(1.0)
                res_comp = self.qc_complete(task_id=qc_task_id)

            if self.is_ok(res_comp):
                data_comp = res_comp.get("data") or {}
                judge_items = data_comp.get("qc_judge_item_list")
                if judge_items:
                    self.qc_confirm_auto_judge(asn, judge_items)
            time.sleep(0.5)

        # 2. Bước Judging
        self.judging_init(tracking)
        is_all_judged = False
        try:
            r_chk = self.sess.get(f"{WMS_BASE}/api/apps/process/returninbound/judge/check_is_all_judged?inbound_id={asn}", timeout=8).json()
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
                    self.judging_scan_sku(asn, sku)
                    time.sleep(0.3)
                    qc_item_no = self.fetch_qc_item_no(asn, sku)

                if jit_info.get("is_judged") == 1:
                    continue

                judge_sku = str(jit_info.get("sku_id") or sku)
                self.judging_submit(asn, judge_sku, qc_item_no)
                time.sleep(0.2)

            self.judging_confirm(asn)
            time.sleep(0.3)

        if not judge_map:
            for jit in self.fetch_judge_working_list(asn):
                j_sku = str(jit.get("sku_id") or "")
                if j_sku:
                    judge_map[j_sku] = jit
                for out_s in (jit.get("outbound_sku_id_list") or []):
                    judge_map[str(out_s)] = jit

        # 3. Bước Receiving (Nhập kho vào Box)
        target_id = asn if asn else tracking
        sel_ok = False
        for attempt in range(4):
            sel_resp = self.select_receiving_asn(target_id)
            if self.is_ok(sel_resp):
                sel_ok = True
                break
            else:
                msg = sel_resp.get("message", "")
                if "not found receiveTask" in msg:
                    time.sleep(2.5)
                else:
                    break
        time.sleep(0.2)

        if not sel_ok:
            res_rcv_scan = self.scan_receiving_sheet_id(tracking)
            if not self.is_ok(res_rcv_scan) and asn != tracking:
                self.scan_receiving_sheet_id(asn)
            time.sleep(0.2)
            self.select_receiving_asn(target_id)

        for item in items:
            sku = item["sku"]
            qty = int(item.get("qty", item.get("return_qty", 1)))
            if qty <= 0:
                continue
            jit_info = judge_map.get(sku, {})
            item_no = (
                self.get_receive_item_no(target_id, sku)
                or jit_info.get("qc_item_no")
                or self.receive_get_to_receive_item(asn, sku)
            )
            res_rcv = self.receive(asn, sku, qty, box_id, item_no=item_no)

            if not self.is_ok(res_rcv) and jit_info.get("actual_sku_id_and_qty_list"):
                all_mapped_ok = True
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
                        res_try = self.receive(asn, act_sku, act_qty, box_id, item_no=item_no)
                        if self.is_ok(res_try):
                            res_rcv = res_try
                        else:
                            all_mapped_ok = False
                if all_mapped_ok:
                    res_rcv = {"retcode": 0, "message": "success"}

            if not self.is_ok(res_rcv):
                msg = str(res_rcv.get("message", ""))
                msg_low = msg.lower()
                if any(w in msg_low for w in ["already", "over receivable qty"]) or self.is_item_already_received(box_id, asn, sku):
                    continue
                return False, f"Lỗi Receive {sku}: {msg}"
            time.sleep(0.2)

        return True, "Hoàn tất WMS (100% OK)"


def get_client(wh_code: str = "VNDL") -> Optional[WMSApiClient]:
    cfg = load_config()
    cookie_str = cfg.get("cookie", "")
    if not cookie_str:
        return None
    cookies = parse_cookie_str(cookie_str)
    csrf = cookies.get("csrftoken", "")
    patterns = load_patterns()
    return WMSApiClient(cookies, csrf, patterns, wh_code or cfg.get("warehouse", "VNDL"))

