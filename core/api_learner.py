# =============================================================================
# API PATTERN LEARNER – Shopee WMS Smart RPA v4
# =============================================================================

import time
import json
import platform
import subprocess
import threading
import requests

from config.settings import PLAYWRIGHT_OK, sync_playwright, URL_QC, WMS_BASE


class APILearner:
    _MATCHERS = {
        "arriving":        lambda u, p: "process/returninbound" in u.lower() and ("arrv" in p.lower() or "arrv" in u.lower() or "arrival" in u.lower()) and "scan_sheet_id" in u.lower(),
        "qc_scan":         lambda u, p: "process/returninbound" in u.lower() and ("/qc" in p.lower() or "/qc" in u.lower() or "riqc" in u.lower() or "save_qc_batch" in u.lower()) and
                                        not any(k in u.lower() for k in ["complete", "finish", "submit_task"]),
        "qc_complete":     lambda u, p: "process/returninbound" in u.lower() and ("/qc" in p.lower() or "/qc" in u.lower() or "riqc" in u.lower()) and
                                        any(k in u.lower() for k in ["complete", "finish", "submit_task"]),
        "judging_submit":  lambda u, p: "process/returninbound" in u.lower() and ("judg" in u.lower() or "judg" in p.lower()) and
                                        any(k in u.lower() for k in ["next_item_judge", "submit", "confirm_sku", "input"]),
        "judging_confirm": lambda u, p: "process/returninbound" in u.lower() and ("judg" in u.lower() or "judg" in p.lower()) and
                                        any(k in u.lower() for k in ["complete", "confirm", "finish"]),
        "receive":         lambda u, p: "process/returninbound" in u.lower() and
                                        ("receive" in u.lower() or "receive" in p.lower() or "rimassreceive" in p.lower() or "massreceive" in p.lower()) and
                                        "save_received_item" in u.lower(),
    }

    def __init__(self, profile_path: str):
        self.profile_path  = profile_path
        self.captured: dict = {}
        self.cookies: dict  = {}
        self.csrf: str      = ""
        self._stop_flag     = threading.Event()
        self._last_tracking = ""
        self._last_asn      = ""
        self._task_to_trk: dict = {}

    def start_capture_thread(self, wh_code: str, on_progress, on_done, on_log, on_order_captured=None):
        t = threading.Thread(
            target=self._capture_worker,
            args=(wh_code, on_progress, on_done, on_log, on_order_captured),
            daemon=True)
        t.start()

    def stop(self):
        self._stop_flag.set()

    @staticmethod
    def _extract_qty_from_item(it: dict) -> int:
        """Trích xuất chính xác số lượng cần kiểm (Return/Expected Qty) của SKU từ dict API Shopee WMS."""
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
            "expected_qty", "return_qty", "total_qty", "to_qc_qty", "un_qc_qty",
            "order_qty", "apply_qty", "asn_qty", "plan_qty", "planned_qty",
            "to_receive_qty", "remain_qty", "sku_qty", "item_qty", "batch_qty",
            "qty", "quantity", "count"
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
    def _extract_barcodes_from_item(it: dict) -> list:
        """Trích xuất tất cả mã vạch / UPC phụ của SKU từ API Shopee WMS."""
        codes = []
        for k in (
            "barcode", "upc", "upc_code", "upc_barcode", "upc_barcode1", "upc_barcode2",
            "upc_barcode3", "upc_barcode4", "upc_barcode5", "barcode_list", "pms_barcode_list",
            "wms_upc", "wms_upc1", "wms_upc2", "item_code", "variation_sku",
            "seller_sku", "reference_sku", "model_sku", "outbound_sku_id_list",
            "ext_sku", "product_code", "vendor_sku", "shop_sku", "external_sku",
            "barcode_no", "outer_id", "custom_sku"
        ):
            v = it.get(k)
            if not v:
                continue
            if isinstance(v, list):
                for elem in v:
                    s = str(elem).strip()
                    if s and s.lower() not in ("none", "nan", "null"):
                        codes.append(s)
            else:
                for part in str(v).replace(";", ",").split(","):
                    s = part.strip()
                    if s and s.lower() not in ("none", "nan", "null"):
                        codes.append(s)
        # Trích xuất thêm mã SKU kho thực tế từ actual_sku_id_and_qty_list (VD: "44373010956_296869604010(5)")
        act_lst = it.get("actual_sku_id_and_qty_list")
        if isinstance(act_lst, list):
            for entry in act_lst:
                s = str(entry).strip()
                if "(" in s:
                    base_sku = s.rsplit("(", 1)[0].strip()
                    if base_sku and base_sku not in codes:
                        codes.append(base_sku)
        return codes

    def _extract_order_data(self, url: str, resp_json: dict):
        if not isinstance(resp_json, dict) or resp_json.get("retcode", 0) != 0:
            return None
        data = resp_json.get("data") or {}
        tracking = ""
        inbound_id = ""
        task_id = ""
        wh_code = ""

        if isinstance(data, dict):
            tracking = str(data.get("return_tn") or data.get("sheet_id") or data.get("tracking_no") or data.get("tracking") or data.get("lm_tracking_no") or "").strip()
            inbound_id = str(data.get("inbound_id") or data.get("asn") or data.get("asn_id") or "").strip()
            task_id = str(data.get("task_id") or data.get("qc_task_id") or "").strip()
            wh_list = data.get("outbound_whs_id_list") or []
            if isinstance(wh_list, list) and wh_list:
                wh_code = str(wh_list[0]).strip().upper()
            lst = data.get("list") or data.get("sku_list") or data.get("item_list") or data.get("items") or []
            # Trường hợp API trả về trực tiếp 1 object SKU trong data (VD: riqc/get_qc_sku_info hoặc riqc/scan_sku_id)
            if not lst and (data.get("sku_id") or data.get("item_id") or data.get("receivable_qty") is not None):
                lst = [data]
        elif isinstance(data, list):
            lst = data
        else:
            lst = []

        if not inbound_id and "inbound_id=" in url:
            inbound_id = url.split("inbound_id=")[-1].split("&")[0].strip()
        if not inbound_id and "asn=" in url:
            inbound_id = url.split("asn=")[-1].split("&")[0].strip()
        if not tracking and "sheet_id=" in url:
            tracking = url.split("sheet_id=")[-1].split("&")[0].strip()
        if not task_id and "task_id=" in url:
            task_id = url.split("task_id=")[-1].split("&")[0].strip()
        url_sku_id = ""
        if "sku_id=" in url:
            url_sku_id = url.split("sku_id=")[-1].split("&")[0].strip()

        # Nếu danh sách trả về chứa cả SKU bất thường (is_abnormal == 1) và bình thường (is_abnormal == 0),
        # ưu tiên lọc giữ lại SKU bình thường (is_abnormal == 0)
        has_normal = any(x.get("is_abnormal") in (0, "0", False, "N", "n") for x in lst if isinstance(x, dict))
        if has_normal:
            lst = [x for x in lst if isinstance(x, dict) and x.get("is_abnormal") not in (1, "1", True, "Y", "y")]

        # Phẳng hóa danh sách nếu phần tử trong lst là ASN chứa sku_list / item_list bên trong
        sku_entries = []
        for it in lst:
            if not isinstance(it, dict):
                continue
            if not tracking:
                tracking = str(it.get("return_tn") or it.get("sheet_id") or it.get("tracking_no") or it.get("tracking") or it.get("lm_tracking_no") or "").strip()
            if not inbound_id:
                inbound_id = str(it.get("inbound_id") or it.get("asn") or it.get("asn_id") or "").strip()
            if not task_id:
                task_id = str(it.get("task_id") or it.get("qc_task_id") or "").strip()
            if not wh_code:
                wh_list = it.get("outbound_whs_id_list") or []
                if isinstance(wh_list, list) and wh_list:
                    wh_code = str(wh_list[0]).strip().upper()

            nested = it.get("sku_list") or it.get("item_list") or it.get("items") or it.get("sub_item_list")
            if isinstance(nested, list) and nested:
                sku_entries.extend([x for x in nested if isinstance(x, dict)])
            else:
                sku_entries.append(it)

        # Lưu liên kết giữa task_id / inbound_id và tracking để khi get_qc_work_list trả về sau vẫn biết thuộc đơn nào
        if not tracking:
            if inbound_id and inbound_id in self._task_to_trk:
                tracking = self._task_to_trk[inbound_id]
            elif task_id and task_id in self._task_to_trk:
                tracking = self._task_to_trk[task_id]
            elif self._last_tracking:
                tracking = self._last_tracking

        if tracking:
            self._last_tracking = tracking
            if inbound_id:
                self._task_to_trk[inbound_id] = tracking
            if task_id:
                self._task_to_trk[task_id] = tracking
        if inbound_id:
            self._last_asn = inbound_id
            if task_id and inbound_id in self._task_to_trk:
                self._task_to_trk[task_id] = self._task_to_trk[inbound_id]

        # Gộp nhóm theo SKU ID để nếu API trả về nhiều dòng cho cùng 1 SKU thì cộng dồn đúng số lượng
        agg_items = {}
        for it in sku_entries:
            s_id = ""
            if it.get("item_id") and it.get("model_id"):
                s_id = f"{it['item_id']}_{it['model_id']}".strip()
            if not s_id:
                s_id = str(it.get("sku_id") or it.get("sku_code") or it.get("item_sku") or it.get("variation_sku") or it.get("sku") or "").strip()
            if not s_id and url_sku_id:
                s_id = url_sku_id
            if not s_id or s_id.lower() in ("none", "nan", ""):
                continue

            q = self._extract_qty_from_item(it)
            name = str(it.get("sku_name") or it.get("item_name") or it.get("name") or "").strip()
            imgs = it.get("sku_images") or []
            first_img = imgs[0] if isinstance(imgs, list) and imgs else ""
            img_url = str(it.get("image_url") or it.get("sku_image") or it.get("image") or first_img or "").strip()
            bcs = self._extract_barcodes_from_item(it)
            if url_sku_id and url_sku_id != s_id and url_sku_id not in bcs:
                bcs.append(url_sku_id)

            if s_id not in agg_items:
                agg_items[s_id] = {
                    "sku": s_id,
                    "return_qty": q,
                    "item_name": name,
                    "image": img_url,
                    "barcodes": bcs,
                }
            else:
                agg_items[s_id]["return_qty"] += q
                if not agg_items[s_id]["item_name"] and name:
                    agg_items[s_id]["item_name"] = name
                if not agg_items[s_id].get("image") and img_url:
                    agg_items[s_id]["image"] = img_url
                for bc in bcs:
                    if bc not in agg_items[s_id]["barcodes"]:
                        agg_items[s_id]["barcodes"].append(bc)

        items = list(agg_items.values())
        final_tracking = tracking or inbound_id
        if not final_tracking or not items:
            return None

        is_sku_detail = any(k in url.lower() for k in ["get_qc_sku_info", "scan_sku_id"])

        # Nếu đây là gói danh sách (VD: get_qc_work_list) chưa có receivable_qty chi tiết cho từng SKU,
        # tự động gọi tiếp riqc/get_qc_sku_info cho từng SKU để lấy chính xác receivable_qty (VD: 10)
        if not is_sku_detail and task_id and self.cookies:
            for it in items:
                detail = self._fetch_sku_detail(task_id, it["sku"])
                if detail:
                    if detail.get("receivable_qty") is not None:
                        it["return_qty"] = self._extract_qty_from_item(detail)
                    d_name = str(detail.get("sku_name") or detail.get("item_name") or "").strip()
                    if d_name and not it.get("item_name"):
                        it["item_name"] = d_name
                    d_imgs = detail.get("sku_images") or []
                    if isinstance(d_imgs, list) and d_imgs and not it.get("image"):
                        it["image"] = str(d_imgs[0]).strip()
                    for bc in self._extract_barcodes_from_item(detail):
                        if bc not in it["barcodes"]:
                            it["barcodes"].append(bc)

        if not wh_code:
            chk_code = (inbound_id or final_tracking or self._last_asn or "").upper()
            if "RIVNDL" in chk_code or "VNDL" in chk_code:
                wh_code = "VNDL"
            elif "RIVNDB" in chk_code or "VNDB" in chk_code:
                wh_code = "VNDB"

        return {
            "tracking": final_tracking,
            "inbound_id": inbound_id or self._last_asn,
            "task_id": task_id,
            "wh_code": wh_code,
            "items": items,
            "is_sku_detail": is_sku_detail,
        }

    def _fetch_sku_detail(self, task_id: str, sku_id: str) -> dict:
        """Gọi riqc/get_qc_sku_info để lấy chính xác receivable_qty của SKU trong đơn."""
        if not task_id or not sku_id or not self.cookies:
            return {}
        try:
            url = f"https://wms.ssc.shopee.vn/api/apps/process/returninbound/riqc/get_qc_sku_info?task_id={task_id}&sku_id={sku_id}"
            headers = {
                "accept": "application/json, text/plain, */*",
                "x-cctv-tenant-id": "WMS",
                "x-csrftoken": self.csrf,
                "origin": WMS_BASE,
                "referer": URL_QC,
                "user-agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
                ),
            }
            r = requests.get(url, cookies=self.cookies, headers=headers, timeout=8)
            resp = r.json()
            if isinstance(resp, dict) and resp.get("retcode", -1) == 0:
                data = resp.get("data")
                if isinstance(data, dict):
                    return data
        except Exception:
            pass
        return {}

    def _kill_profile_chrome(self):
        try:
            if platform.system() == "Windows":
                cmd = (
                    "Get-CimInstance Win32_Process -Filter \"name='chrome.exe'\" | "
                    "Where-Object { $_.CommandLine -like '*wms_chrome_profile*' } | "
                    "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
                )
                cf = getattr(subprocess, "CREATE_NO_WINDOW", 0)
                subprocess.run(["powershell", "-NonInteractive", "-NoProfile", "-Command", cmd],
                               capture_output=True, timeout=5, creationflags=cf)
            elif platform.system() == "Darwin":
                subprocess.run(["pkill", "-f", "wms_chrome_profile"],
                               capture_output=True, timeout=5)
        except Exception:
            pass

    def _capture_worker(self, wh_code, on_progress, on_done, on_log, on_order_captured=None):
        if not PLAYWRIGHT_OK:
            on_log("[LỖI] Playwright chưa được cài đặt!")
            on_done(False)
            return

        on_log("🌐 Đang mở Chrome WMS Live... Bạn có thể quét trực tiếp trên web hoặc để tool tự động bắt đơn.")

        try:
            with sync_playwright() as pw:
                self._kill_profile_chrome()
                time.sleep(1)

                ctx = None
                launch_errors = []
                for channel_opt in ["chrome", "msedge", None]:
                    try:
                        kwargs = {
                            "user_data_dir": str(self.profile_path),
                            "headless": False,
                            "args": [
                                "--disable-blink-features=AutomationControlled",
                                "--no-sandbox",
                                "--start-maximized",
                            ],
                        }
                        if channel_opt:
                            kwargs["channel"] = channel_opt
                        ctx = pw.chromium.launch_persistent_context(**kwargs)
                        if ctx:
                            break
                    except Exception as err:
                        launch_errors.append(f"{channel_opt or 'chromium'}: {err}")

                if not ctx:
                    on_log(f"❌ Không thể mở trình duyệt: {'; '.join(launch_errors)}")
                    on_done(False)
                    return

                page = ctx.pages[0] if ctx.pages else ctx.new_page()
                page.set_default_timeout(60_000)

                def _on_request(request):
                    if self._stop_flag.is_set():
                        return
                    url = request.url
                    if "/api/" not in url or "ssc.shopee" not in url:
                        return
                    if any(x in url for x in ["/metrics", "/log", "/track"]):
                        return
                    try:
                        referer = request.headers.get("referer", "") or ""
                    except Exception:
                        referer = ""

                    short_url = url.split("/api/")[-1][:70]
                    on_log(f"🔍 {request.method} [{short_url}]  (page: {referer.split('/')[-1][:30]})")

                    for name, matcher in self._MATCHERS.items():
                        if name in self.captured:
                            continue
                        try:
                            matched = matcher(url, referer)
                        except Exception:
                            matched = False

                        if matched:
                            body = {}
                            if request.method == "POST":
                                try:
                                    body = request.post_data_json or {}
                                except Exception:
                                    raw = request.post_data or ""
                                    try:
                                        body = json.loads(raw)
                                    except Exception:
                                        body = {"_raw": raw}
                            elif request.method == "GET":
                                try:
                                    from urllib.parse import urlparse, parse_qs
                                    qs = parse_qs(urlparse(url).query)
                                    body = {k: v[0] if len(v) == 1 else v for k, v in qs.items()}
                                except Exception:
                                    body = {}

                            self.captured[name] = {
                                "url":          url,
                                "method":       request.method,
                                "sample_payload": body,
                                "payload_keys": list(body.keys()) if isinstance(body, dict) else [],
                                "referer":      referer,
                            }
                            on_log(f"✅ ĐÃ HỌC: [{name}] → {short_url}")
                            on_progress(name)
                            break

                def _on_response(response):
                    if self._stop_flag.is_set():
                        return
                    url = response.url
                    if "/api/" not in url or "ssc.shopee" not in url:
                        return
                    if any(x in url for x in ["/metrics", "/log", "/track"]):
                        return

                    # Nhận diện các API trả về danh sách đơn & chi tiết SKU (receivable_qty) từ trang web Shopee WMS
                    is_order_endpoint = any(k in url.lower() for k in [
                        "get_qc_work_list",
                        "get_working_list_summary",
                        "get_working_list",
                        "get_qc_sku_info",
                        "scan_sku_id",
                        "scan_sheet_id",
                        "search_asn",
                        "search_sku_checked_list",
                        "get_to_receive_item_list"
                    ])

                    if is_order_endpoint and response.status == 200:
                        try:
                            resp_json = response.json()
                            order_info = self._extract_order_data(url, resp_json)
                            if order_info and order_info.get("items") and on_order_captured:
                                on_order_captured(order_info)
                        except Exception:
                            pass

                ctx.on("request", _on_request)
                ctx.on("response", _on_response)

                page.goto(URL_QC)
                if "login" in page.url.lower():
                    on_log("🔐 Phát hiện trang Login. Vui lòng đăng nhập...")
                    page.wait_for_function(
                        "() => !window.location.href.includes('login')",
                        timeout=180_000)
                    on_log("✅ Đăng nhập thành công! Đang chuyển hướng vào trang QC...")
                    time.sleep(1)
                    page.goto(URL_QC)
                elif "/qc" not in page.url.lower():
                    time.sleep(0.5)
                    page.goto(URL_QC)

                all_cookies = ctx.cookies()
                self.cookies = {c["name"]: c["value"] for c in all_cookies}
                self.csrf    = self.cookies.get("csrftoken", "")
                on_log(f"🍪 Đã lấy session cookies. CSRF: {self.csrf[:10]}...")
                on_progress("__cookies__")

                on_log("⚡ ĐANG LẮNG NGHE ĐƠN TRÊN WEB: Quét mã trên web WMS -> Tự động nhảy vào bảng 3-in-1!\n"
                       "   Tool đang chạy ngầm... Bấm '✓ HOÀN TẤT' khi xong phiên quét.")

                for _ in range(3600):
                    if self._stop_flag.is_set():
                        break
                    try:
                        if not ctx.pages:
                            break
                        fresh = ctx.cookies()
                        self.cookies = {c["name"]: c["value"] for c in fresh}
                        self.csrf    = self.cookies.get("csrftoken", self.csrf)
                    except Exception:
                        break
                    time.sleep(1)

                try:
                    ctx.close()
                except Exception:
                    pass

        except Exception as exc:
            on_log(f"❌ Lỗi Capture: {exc}")
            on_done(False)
            return

        success = len(self.captured) >= 3 or bool(self.cookies)
        on_done(success)

    @staticmethod
    def refresh_cookies_silently(profile_path: str, timeout_sec: int = 18) -> tuple:
        """
        Mở trình duyệt ẩn (headless) bằng profile Chrome đã lưu để tự động làm mới cookie WMS
        mà không làm gián đoạn thao tác của người dùng. Trả về (cookies_dict, csrf_str).
        """
        if not PLAYWRIGHT_OK or not profile_path or not os.path.exists(profile_path):
            return {}, ""
        lock = getattr(APILearner, "_silent_refresh_lock", None)
        if lock is None:
            lock = threading.Lock()
            APILearner._silent_refresh_lock = lock
        if not lock.acquire(blocking=False):
            return {}, ""
        try:
            with sync_playwright() as pw:
                ctx = None
                for channel_opt in ["chrome", "msedge", None]:
                    try:
                        kwargs = {
                            "user_data_dir": str(profile_path),
                            "headless": True,
                            "args": ["--disable-blink-features=AutomationControlled", "--no-sandbox"],
                        }
                        if channel_opt:
                            kwargs["channel"] = channel_opt
                        ctx = pw.chromium.launch_persistent_context(**kwargs)
                        if ctx:
                            break
                    except Exception:
                        continue
                if not ctx:
                    return {}, ""
                try:
                    page = ctx.pages[0] if ctx.pages else ctx.new_page()
                    page.set_default_timeout(max(5000, timeout_sec * 1000))
                    page.goto(URL_QC, wait_until="domcontentloaded")
                    for _ in range(8):
                        time.sleep(0.5)
                        cur_url = (page.url or "").lower()
                        if "login" in cur_url or "sso" in cur_url or "account" in cur_url:
                            return {}, ""
                        all_c = ctx.cookies()
                        cmap = {c["name"]: c["value"] for c in all_c}
                        if cmap.get("csrftoken") and cmap.get("wms_user_skey"):
                            return cmap, cmap.get("csrftoken", "")
                    all_c = ctx.cookies()
                    cmap = {c["name"]: c["value"] for c in all_c}
                    return cmap, cmap.get("csrftoken", "")
                finally:
                    try:
                        ctx.close()
                    except Exception:
                        pass
        except Exception:
            return {}, ""
        finally:
            lock.release()
