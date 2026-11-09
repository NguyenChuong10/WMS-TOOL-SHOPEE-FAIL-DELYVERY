/**
 * Shopee WMS - Auto Fail Delivery Assistant (Floating HUD Bookmarklet Engine)
 * Author: Team Operations / Return Hub (NhanPT)
 * Host: https://ops-nhanpt.site/autofd/
 * 
 * Đầy đủ 2 phân hệ hoàn chỉnh tương thích 100% WMS Live API:
 *   - Tab 1: Arriving Auto:
 *       + Quét đơn nhận diện 3PL SPX/GHN/WH, Order Status Good/Damage, TTS giọng nói 'Có'
 *       + Hỗ trợ 2 chế độ: ⚡ Arrive tức thì khi scan (realtime) HOẶC 📦 Gom đợt bấm Run WMS
 *       + Tự động nhận diện đơn đã Arrive từ trước tránh báo lỗi ảo
 *       + Nút Run/Stop hàng loạt, Export Excel, Xóa dòng
 *   - Tab 2: QC → Judging → Mass Receive:
 *       + Nạp File In-Transit / Dán Data vào BỘ NHỚ ĐỐI CHIẾU (Reference Data)
 *       + Tự động lưu giữ Return ASN (RIVNDL...) từ Cột 0 của báo cáo WMS In-Transit
 *       + Bảng làm việc hiển thị theo thực tế nhân viên scan (bắn mã đơn ➔ nạp SKU cần nhận ➔ bắn SKU ➔ kiểm tra khớp số lượng)
 *       + Luôn gọi scan_sheet_id trên RIQC để mở/tạo QC task trước khi scan
 *       + Xử lý thông minh lỗi ShortageReturn trong Judging để không bị kẹt đơn
 *       + Duyệt toàn bộ danh sách Checked list trong Judging đảm bảo Confirm thành công
 *       + Kích hoạt Select Receiving ASN (có retry chờ WMS tạo task) ➔ Mass Receive vào Box thiết bị
 *       + Bôi đen copy dữ liệu trên bảng hoàn toàn tự nhiên (user-select: text)
 *   - Giao diện HUD linh hoạt:
 *       + Phóng to toàn màn hình (Maximize 🗖/🗗) hoặc co giãn 2 chiều (resize: both)
 *       + Header kéo thả (draggable), thu nhỏ (minimize −/+), đóng (×)
 *       + Nút 🗑️ Xóa log console chuyên dụng
 */

(function () {
    // ── 0. KHỞI TẠO & LÀM MỚI PANEL HUD (LUÔN XÓA BẢN CŨ NẾU CÓ) ─────────────
    try {
        const oldPanel = document.getElementById('autofd-hud-panel');
        if (oldPanel) oldPanel.remove();
    } catch (e) {}
    window.__AUTO_FD_LOADED__ = true;

    const OPS_HOST = 'https://ops-nhanpt.site';

    // Trích xuất dữ liệu đơn và SKU tự động từ các API WMS trả về (chuẩn Playwright APILearner)
    function extractOrderDataFromWmsResponse(url, resJson) {
        if (!resJson || typeof resJson !== 'object') return null;
        if (resJson.retcode !== 0 && resJson.code !== 0) return null;
        const lowerUrl = (url || '').toLowerCase();

        const isOrderEndpoint = [
            'get_qc_work_list',
            'get_working_list_summary',
            'get_working_list',
            'get_qc_sku_info',
            'scan_sku_id',
            'scan_sheet_id',
            'search_asn',
            'search_asn_detail',
            'search_sku_checked_list',
            'get_to_receive_item_list'
        ].some(k => lowerUrl.includes(k));

        if (!isOrderEndpoint) return null;

        const data = resJson.data;
        if (!data) return null;

        let list = [];
        let inboundId = '';
        let tracking = '';
        let taskId = '';
        let whCode = '';

        if (Array.isArray(data)) {
            list = data;
        } else if (typeof data === 'object') {
            inboundId = data.inbound_id || data.asn || data.asn_id || '';
            tracking = data.return_tn || data.sheet_id || data.tracking_no || data.tracking || data.lm_tracking_no || '';
            taskId = data.task_id || data.qc_task_id || '';
            if (Array.isArray(data.outbound_whs_id_list) && data.outbound_whs_id_list.length > 0) {
                whCode = String(data.outbound_whs_id_list[0]).trim().toUpperCase();
            }
            if (Array.isArray(data.list)) list = data.list;
            else if (Array.isArray(data.sku_list)) list = data.sku_list;
            else if (Array.isArray(data.item_list)) list = data.item_list;
            else if (Array.isArray(data.items)) list = data.items;
            else list = [data];
        }

        if (!inboundId && url.includes('inbound_id=')) {
            inboundId = (url.split('inbound_id=')[1] || '').split('&')[0].trim();
        }
        if (!inboundId && url.includes('asn=')) {
            inboundId = (url.split('asn=')[1] || '').split('&')[0].trim();
        }
        if (!tracking && url.includes('sheet_id=')) {
            tracking = (url.split('sheet_id=')[1] || '').split('&')[0].trim();
        }
        if (!taskId && url.includes('task_id=')) {
            taskId = (url.split('task_id=')[1] || '').split('&')[0].trim();
        }

        // Lọc SKU bình thường nếu có lẫn abnormal
        const hasNormal = list.some(x => x && (x.is_abnormal === 0 || x.is_abnormal === '0' || x.is_abnormal === false));
        if (hasNormal) {
            list = list.filter(x => x && !(x.is_abnormal === 1 || x.is_abnormal === '1' || x.is_abnormal === true));
        }

        const skuEntries = [];
        for (const it of list) {
            if (!it || typeof it !== 'object') continue;
            if (!tracking) {
                tracking = it.return_tn || it.sheet_id || it.tracking_no || it.tracking || it.lm_tracking_no || '';
            }
            if (!inboundId) {
                inboundId = it.inbound_id || it.asn || it.asn_id || '';
            }
            if (!taskId) {
                taskId = it.task_id || it.qc_task_id || '';
            }
            if (!whCode && Array.isArray(it.outbound_whs_id_list) && it.outbound_whs_id_list.length > 0) {
                whCode = String(it.outbound_whs_id_list[0]).trim().toUpperCase();
            }
            const nested = it.sku_list || it.item_list || it.items || it.sub_item_list;
            if (Array.isArray(nested) && nested.length > 0) {
                skuEntries.push(...nested.filter(x => x && typeof x === 'object'));
            } else {
                skuEntries.push(it);
            }
        }

        const aggItems = {};
        for (const it of skuEntries) {
            let sId = '';
            if (it.item_id && it.model_id) {
                sId = `${it.item_id}_${it.model_id}`.trim();
            }
            if (!sId) {
                sId = String(it.sku_id || it.sku_code || it.item_sku || it.variation_sku || it.sku || '').trim();
            }
            if (!sId || ['none', 'nan', 'null', ''].includes(sId.toLowerCase())) continue;

            let q = Number(it.receivable_qty ?? it.return_qty ?? it.expected_qty ?? it.expect_qty ?? it.order_qty ?? it.qty ?? 1);
            if (isNaN(q) || q <= 0) q = 1;
            const name = String(it.sku_name || it.item_name || it.name || '').trim();
            const imgs = Array.isArray(it.sku_images) ? it.sku_images : [];
            const imgUrl = String(it.image_url || it.sku_image || it.image || imgs[0] || '').trim();

            const bcs = [sId];
            const bcFields = [it.upc_barcode, it.barcode, it.ean, it.upc, it.sku_code, it.item_id, it.model_id];
            bcFields.forEach(b => {
                if (b && String(b).trim() && !bcs.includes(String(b).trim())) bcs.push(String(b).trim());
            });
            if (Array.isArray(it.barcodes)) {
                it.barcodes.forEach(b => {
                    if (b && String(b).trim() && !bcs.includes(String(b).trim())) bcs.push(String(b).trim());
                });
            }

            if (!aggItems[sId]) {
                aggItems[sId] = {
                    sku: sId,
                    return_qty: q,
                    returnQty: q,
                    item_name: name,
                    sku_name: name,
                    image: imgUrl,
                    barcodes: bcs,
                    upcs: bcs
                };
            } else {
                aggItems[sId].return_qty += q;
                aggItems[sId].returnQty += q;
                if (!aggItems[sId].item_name && name) {
                    aggItems[sId].item_name = name;
                    aggItems[sId].sku_name = name;
                }
                if (!aggItems[sId].image && imgUrl) aggItems[sId].image = imgUrl;
                bcs.forEach(b => {
                    if (!aggItems[sId].barcodes.includes(b)) aggItems[sId].barcodes.push(b);
                });
            }
        }

        const items = Object.values(aggItems);
        const finalTracking = tracking || inboundId;
        if (!finalTracking || items.length === 0) return null;

        if (!whCode) {
            const chk = (inboundId || finalTracking || '').toUpperCase();
            if (chk.includes('RIVNDL') || chk.includes('VNDL')) whCode = 'VNDL';
            else if (chk.includes('RIVNDB') || chk.includes('VNDB')) whCode = 'VNDB';
        }

        return {
            tracking: finalTracking,
            inbound_id: inboundId,
            asn: inboundId,
            task_id: taskId,
            wh_code: whCode,
            items: items
        };
    }
    window.__afdExtractOrderData = extractOrderDataFromWmsResponse;


    // ── 0.1 TỰ ĐỘNG BẮT VÀ HỌC API WMS THỰC TẾ (API SNIFFER / RECORDER) ──────
    if (!window.CAPTURED_WMS_APIS) {
        window.CAPTURED_WMS_APIS = [];
    }

    if (!window._wmsSnifferInstalled) {
        window._wmsSnifferInstalled = true;

        // Bắt fetch
        const origFetch = window.fetch;
        window.fetch = async function (...args) {
            const url = String(args[0] || '');
            const options = args[1] || {};
            const method = (options.method || 'GET').toUpperCase();

            let reqBody = options.body;
            try {
                if (typeof reqBody === 'string' && (reqBody.startsWith('{') || reqBody.startsWith('['))) {
                    reqBody = JSON.parse(reqBody);
                }
            } catch (e) {}

            let targetUrl = url;
            if (window.location.pathname.includes('/autofd') && targetUrl.startsWith('/api/')) {
                targetUrl = '/autofd' + targetUrl;
                args[0] = targetUrl;
            }

            try {
                const fakeChk = document.getElementById('afd-top-fake-api');
                if (fakeChk && fakeChk.checked && targetUrl.includes('/api/')) {
                    args[1] = args[1] || {};
                    args[1].headers = Object.assign({}, args[1].headers || {}, { 'x-afd-fake-api': '1' });
                }
            } catch (eFake) {}

            const response = await origFetch.apply(this, args);

            if (url.includes('/api/apps/process/returninbound/')) {
                // Nếu tiến trình WMS tự động đang chạy, hoặc đang ở Hub (Desktop Web Mode), hoặc đang quét đơn -> Không bắt đơn ngầm
                const skipSnifferDispatch = Boolean(window.__afdWmsRunning || window.__AFD_DESKTOP_WEB_MODE__ || window.__afdScanningTracking);
                try {
                    const clone = response.clone();
                    const resJson = await clone.json();
                    const record = {
                        time: new Date().toLocaleTimeString(),
                        method,
                        url: url.replace(/^https?:\/\/[^\/]+/, ''),
                        request: reqBody,
                        response: resJson
                    };
                    window.CAPTURED_WMS_APIS.push(record);
                    if (typeof logMsg === 'function') {
                        logMsg(`📡 [WMS API BẮT ĐƯỢC] ${method} ${record.url} (retcode: ${resJson.retcode ?? resJson.code})`, 'info');
                    }
                    const badge = document.getElementById('afd-captured-count');
                    if (badge) badge.textContent = window.CAPTURED_WMS_APIS.length;
                    console.log('📡 [CAPTURED WMS API]:', record);

                    // Tự động phân tích và bắn sự kiện đơn hàng bắt được trực tiếp từ Web WMS (CHỈ KHI không bị skip)
                    if (!skipSnifferDispatch) {
                        try {
                            const orderData = extractOrderDataFromWmsResponse(url, resJson);
                            if (orderData && orderData.items && orderData.items.length > 0) {
                                const trk = (orderData.tracking || orderData.inbound_id || '').trim().toUpperCase();
                                if (!window.__afdScanningTracking || window.__afdScanningTracking !== trk) {
                                    window.dispatchEvent(new CustomEvent('afd:web-order-captured', { detail: orderData }));
                                }
                            }
                        } catch (eEvt) {}
                    }
                } catch (e) {}
            }
            return response;
        };

        // Bắt XMLHttpRequest (nếu giao diện WMS dùng axios/XHR)
        const origOpen = XMLHttpRequest.prototype.open;
        const origSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (method, url) {
            this._snifferMethod = method;
            this._snifferUrl = url;
            return origOpen.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function (body) {
            this.addEventListener('load', function () {
                const url = String(this._snifferUrl || '');
                if (url.includes('/api/apps/process/returninbound/')) {
                    try {
                        let reqBody = body;
                        if (typeof reqBody === 'string' && (reqBody.startsWith('{') || reqBody.startsWith('['))) {
                            reqBody = JSON.parse(reqBody);
                        }
                        const resJson = JSON.parse(this.responseText);
                        const record = {
                            time: new Date().toLocaleTimeString(),
                            method: (this._snifferMethod || 'GET').toUpperCase(),
                            url: url.replace(/^https?:\/\/[^\/]+/, ''),
                            request: reqBody,
                            response: resJson
                        };
                        window.CAPTURED_WMS_APIS.push(record);
                        if (typeof logMsg === 'function') {
                            logMsg(`📡 [WMS API BẮT ĐƯỢC] ${record.method} ${record.url} (retcode: ${resJson.retcode ?? resJson.code})`, 'info');
                        }
                        const badge = document.getElementById('afd-captured-count');
                        if (badge) badge.textContent = window.CAPTURED_WMS_APIS.length;
                        console.log('📡 [CAPTURED WMS API]:', record);
                    } catch (e) {}
                }
            });
            return origSend.apply(this, arguments);
        };
    }

    // ── 1. HELPERS: CSRF, COOKIE, WAREHOUSE ───────────────────────────────────
    function getCsrfToken() {
        try {
            const match = document.cookie.match(/csrftoken=([^;]+)/);
            return match ? match[1] : '';
        } catch (e) {
            return '';
        }
    }

    function getWarehouseCode() {
        try {
            const match = document.cookie.match(/setting_whs=([^;]+)/) ||
                          document.cookie.match(/setting_whs_v2=([^;]+)/) ||
                          document.cookie.match(/wms_setting_whs_v2=([^;]+)/);
            return match ? match[1] : 'VNDL';
        } catch (e) {
            return 'VNDL';
        }
    }

    // ── 2. HELPERS: 3PL CARRIER DETECTION ─────────────────────────────────────
    const CARRIER_PREFIXES = {
        'SPX': ['SPX', 'SP', 'SIN', 'VN', 'SI', 'SPL', 'SPCR', 'SHP'],
        'GHN': ['GHN', 'G', 'S-G', 'SOC', 'NL'],
        'WH':  ['RI', 'WH', 'RV', 'GYR']
    };

    function detectCarrier(tracking) {
        if (!tracking) return 'WH';
        const clean = tracking.trim().toUpperCase();
        for (const [carrier, prefixes] of Object.entries(CARRIER_PREFIXES)) {
            for (const p of prefixes) {
                if (clean.startsWith(p)) return carrier;
            }
        }
        return 'WH';
    }

    function cleanCodeStr(val) {
        if (val === undefined || val === null) return '';
        const s = String(val).trim();
        if (['nan', 'none', 'null', '-', 'undefined', ''].includes(s.toLowerCase())) return '';
        return s.replace(/\.0$/, '');
    }

    function isTrackingCode(val) {
        if (!val) return false;
        const clean = cleanCodeStr(val).toUpperCase();
        // Tuyệt đối KHÔNG dùng clean.length >= 10 để tránh nhận nhầm mã vạch EAN-13 (893...) hoặc SKU (item_id_model_id) thành vận đơn (Chuẩn FDv2)
        if (clean.includes('_')) return false;
        const TRACKING_PREFIXES = [
            'SPX', 'VN', 'LM', 'SHP', 'LEX', 'JT', 'GHN',
            'RIVN', 'RI', 'GYY', 'GYR', 'GY', 'S-G', 'SIN', 'SPL', 'SPCR', 'TRACK'
        ];
        return TRACKING_PREFIXES.some(p => clean.startsWith(p));
    }

    // Tự động chuyển kho trên Shopee WMS (VNDL <-> VNDB) - Chuẩn FDv2
    async function switchWarehouse(targetWh) {
        if (!targetWh) return false;
        const wh = String(targetWh).trim().toUpperCase();
        try {
            document.cookie = `setting_whs=${wh}; path=/`;
            document.cookie = `setting_whs_v2=${wh}; path=/`;
            document.cookie = `wms_setting_whs_v2=${wh}; path=/`;
        } catch (e) {}

        const csrf = getCsrfToken();
        for (const ep of [
            '/api/v2/apps/system/user/set_user_setting',
            '/api/apps/system/user/set_user_setting'
        ]) {
            try {
                const r = await fetch(ep, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                    body: JSON.stringify({ name: 'whs', value: wh })
                });
                const res = await r.json();
                if (res && res.retcode === 0) break;
            } catch (e) {}
        }
        return true;
    }

    // Nhận diện kho của đơn cho Arriving và trả về { wh, scanResp, asnId, channelId, alreadyArrived } (Chuẩn FDv2)
    function _buildArriveDetectResult(wh, resp) {
        let asnId = '';
        let channelId = '50021';
        let alreadyArrived = false;
        if (resp && resp.retcode === 0 && resp.data) {
            const lst = resp.data.list || [];
            if (lst.length > 0 && lst[0]) {
                asnId = lst[0].asn_id || lst[0].inbound_id || '';
                channelId = lst[0].return_channel_id || '50021';
            }
            if (!asnId) {
                asnId = resp.data.asn_id || resp.data.inbound_id || '';
            }
        } else if (resp && resp.message) {
            const msgLow = String(resp.message).toLowerCase();
            if (
                msgLow.includes('not in pending/in transit status') ||
                msgLow.includes('already arrived') ||
                msgLow.includes('has arrived') ||
                msgLow.includes('already')
            ) {
                alreadyArrived = true;
            }
        }
        return { wh, scanResp: resp, asnId, channelId, alreadyArrived };
    }

    async function detectOrderWarehouseArriving(tracking, preferredWh) {
        const tUp = String(tracking || '').trim().toUpperCase();
        let firstWh = preferredWh || getWarehouseCode() || 'VNDL';
        if (tUp.includes('RIVNDB')) firstWh = 'VNDB';
        else if (tUp.includes('RIVNDL')) firstWh = 'VNDL';

        const altWh = firstWh === 'VNDL' ? 'VNDB' : 'VNDL';
        const url = '/api/apps/process/returninbound/arrival/scan_sheet_id';
        const csrf = getCsrfToken();

        let resp1 = null;
        try {
            const r1 = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                body: JSON.stringify({ sheet_id: tracking, wh_code: firstWh })
            });
            resp1 = await r1.json();
            if (resp1 && resp1.retcode === 0) {
                const lst = resp1.data?.list || [];
                if (lst.length > 0 && lst[0]) {
                    const whList = lst[0].outbound_whs_id_list || [];
                    const inb = String(lst[0].inbound_id || lst[0].asn_id || '').toUpperCase();
                    if (whList.includes('VNDB') || inb.includes('RIVNDB')) return _buildArriveDetectResult('VNDB', resp1);
                    if (whList.includes('VNDL') || inb.includes('RIVNDL')) return _buildArriveDetectResult('VNDL', resp1);
                    if (whList.length > 0) return _buildArriveDetectResult(String(whList[0]).toUpperCase(), resp1);
                    return _buildArriveDetectResult(firstWh, resp1);
                }
            }
            const msg = String(resp1?.message || '').toLowerCase();
            if (msg.includes('belongs to vndb')) {
                await switchWarehouse('VNDB');
                try {
                    const rb = await fetch(url, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-csrftoken': getCsrfToken() },
                        body: JSON.stringify({ sheet_id: tracking, wh_code: 'VNDB' })
                    });
                    return _buildArriveDetectResult('VNDB', await rb.json());
                } catch (e) {
                    return _buildArriveDetectResult('VNDB', resp1);
                }
            } else if (msg.includes('belongs to vndl')) {
                await switchWarehouse('VNDL');
                try {
                    const rl = await fetch(url, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-csrftoken': getCsrfToken() },
                        body: JSON.stringify({ sheet_id: tracking, wh_code: 'VNDL' })
                    });
                    return _buildArriveDetectResult('VNDL', await rl.json());
                } catch (e) {
                    return _buildArriveDetectResult('VNDL', resp1);
                }
            }
        } catch (e) {}

        try {
            const r2 = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                body: JSON.stringify({ sheet_id: tracking, wh_code: altWh })
            });
            const resp2 = await r2.json();
            if (resp2 && resp2.retcode === 0) {
                const lst2 = resp2.data?.list || [];
                if (lst2.length > 0 && lst2[0]) {
                    const whList2 = lst2[0].outbound_whs_id_list || [];
                    const inb2 = String(lst2[0].inbound_id || lst2[0].asn_id || '').toUpperCase();
                    if (whList2.includes('VNDB') || inb2.includes('RIVNDB')) return _buildArriveDetectResult('VNDB', resp2);
                    if (whList2.includes('VNDL') || inb2.includes('RIVNDL')) return _buildArriveDetectResult('VNDL', resp2);
                    if (whList2.length > 0) return _buildArriveDetectResult(String(whList2[0]).toUpperCase(), resp2);
                    return _buildArriveDetectResult(altWh, resp2);
                }
            }
        } catch (e) {}

        return _buildArriveDetectResult(firstWh, resp1);
    }

    // Nhận diện kho của đơn cho QC / Receiving (Chuẩn FDv2)
    async function detectOrderWarehouse(tracking, knownAsn = '', preferredWh = '') {
        if (knownAsn === 'VNDL' || knownAsn === 'VNDB') {
            preferredWh = knownAsn;
            knownAsn = '';
        }
        for (const code of [knownAsn, tracking]) {
            const cUp = String(code || '').toUpperCase().trim();
            if (cUp.includes('RIVNDL')) return 'VNDL';
            if (cUp.includes('RIVNDB')) return 'VNDB';
        }
        const firstWh = preferredWh || getWarehouseCode() || 'VNDL';
        try {
            const rq = await fetch(`/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id=${encodeURIComponent(tracking)}&pageno=1&count=10`);
            const dqRes = await rq.json();
            if (dqRes && dqRes.retcode === 0 && dqRes.data) {
                const dq = dqRes.data;
                const inbQ = String(dq.inbound_id || dq.asn || '').toUpperCase();
                if (inbQ.includes('RIVNDL')) return 'VNDL';
                if (inbQ.includes('RIVNDB')) return 'VNDB';
                const lq = dq.list || [];
                if (lq.length > 0 && lq[0]) {
                    const inbQ2 = String(lq[0].inbound_id || lq[0].asn || '').toUpperCase();
                    if (inbQ2.includes('RIVNDL')) return 'VNDL';
                    if (inbQ2.includes('RIVNDB')) return 'VNDB';
                }
            }
        } catch (e) {}

        const detArr = await detectOrderWarehouseArriving(tracking, firstWh);
        return detArr.wh || firstWh;
    }

    // ── 3. HELPERS: TTS SPEECH SYNTHESIS & SOUND ──────────────────────────────
    let soundEnabled = true;

    function playSuccessDing() {
        if (!soundEnabled) return;
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = new AudioCtx();
            if (ctx.state === 'suspended') {
                ctx.resume();
            }

            const now = ctx.currentTime;

            // Master Gain at MAX volume
            const masterGain = ctx.createGain();
            masterGain.gain.setValueAtTime(1.0, now);
            masterGain.connect(ctx.destination);

            // Primary Bell Chime (C6 1046.5Hz -> E6 1318.5Hz - bright crisp ting)
            const osc1 = ctx.createOscillator();
            const gain1 = ctx.createGain();
            osc1.type = 'sine';
            osc1.frequency.setValueAtTime(1046.5, now);
            osc1.frequency.setValueAtTime(1318.5, now + 0.06);
            gain1.gain.setValueAtTime(1.0, now);
            gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
            osc1.connect(gain1);
            gain1.connect(masterGain);
            osc1.start(now);
            osc1.stop(now + 0.38);

            // Harmonic Overtone Chime (E7 2637Hz - crystalline presence)
            const osc2 = ctx.createOscillator();
            const gain2 = ctx.createGain();
            osc2.type = 'triangle';
            osc2.frequency.setValueAtTime(2637.0, now + 0.05);
            gain2.gain.setValueAtTime(0.7, now + 0.05);
            gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
            osc2.connect(gain2);
            gain2.connect(masterGain);
            osc2.start(now + 0.05);
            osc2.stop(now + 0.30);
        } catch (e) {
            console.warn('[AutoFD] Sound error:', e);
        }
    }

    function speakVoice(text = 'Có') {
        if (!soundEnabled) return;
        playSuccessDing();
        try {
            if (window.speechSynthesis && text) {
                window.speechSynthesis.cancel();
                const utter = new SpeechSynthesisUtterance(text);
                utter.lang = 'vi-VN';
                utter.rate = 1.25;
                window.speechSynthesis.speak(utter);
            }
        } catch (e) {}
    }

    function playBeepWarning() {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(800, ctx.currentTime);
            osc.frequency.setValueAtTime(400, ctx.currentTime + 0.15);
            gain.gain.setValueAtTime(0.3, ctx.currentTime);
            gain.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 0.35);
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.35);
        } catch (e) {}
    }

    // ── 4. LOAD SHEETJS (XLSX) ────────────────────────────────────────────────
    function ensureXLSX() {
        return new Promise((resolve) => {
            if (window.XLSX) return resolve();
            const script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
            script.onload = () => resolve();
            script.onerror = () => {
                console.warn('[AutoFD] Không tải được SheetJS từ CDN, chuyển sang CSV dự phòng.');
                resolve();
            };
            document.head.appendChild(script);
        });
    }

    // ── 5. LOCAL STORAGE FOR SKU BLOCKLIST ────────────────────────────────────
    function loadSavedSkuBlock() {
        try {
            const raw = localStorage.getItem('autofd_sku_block');
            if (raw) return JSON.parse(raw);
        } catch (e) {}
        return [];
    }

    function saveSkuBlock(list) {
        try {
            localStorage.setItem('autofd_sku_block', JSON.stringify(list));
        } catch (e) {}
    }

    let skuBlockSet = new Set(loadSavedSkuBlock());

    function escapeHtml(val) {
        if (val === null || val === undefined) return '';
        return String(val)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // ── 6. TẠO GIAO DIỆN FLOATING HUD PANEL (SHOPEE WMS SMART RPA v4 - DESKTOP 2026 EDITION) ──
    const hud = document.createElement('div');
    hud.id = 'autofd-hud-panel';
    hud.className = 'afd-theme-light';
    hud.innerHTML = `
        <style>
            @import url('https://fonts.googleapis.com/css2?family=Segoe+UI:wght@400;600;700;800&family=Consolas&family=JetBrains+Mono:wght@500;600;700&display=swap');

            #autofd-hud-panel {
                --sh-bg: #f8fafc;
                --sh-card: #ffffff;
                --sh-popover: #ffffff;
                --sh-muted: #f1f5f9;
                --sh-accent: #e2e8f0;
                --sh-border: #e2e8f0;
                --sh-border-subtle: #cbd5e1;
                --sh-input: #ffffff;
                --sh-fg: #0f172a;
                --sh-muted-fg: #64748b;
                --sh-primary: #2563eb;
                --sh-primary-hover: #1d4ed8;
                --sh-ring: rgba(37, 99, 235, 0.25);

                position: fixed;
                top: 15px;
                right: 15px;
                width: 1080px;
                min-width: 800px;
                max-width: 98vw;
                height: 740px;
                min-height: 520px;
                max-height: 98vh;
                resize: both;
                overflow: hidden;
                background: var(--sh-bg);
                color: var(--sh-fg);
                border: 1px solid #cbd5e1;
                border-radius: 12px;
                box-shadow: 0 20px 50px -10px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(0, 0, 0, 0.05);
                font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
                font-size: 12px;
                z-index: 99999999;
                display: flex;
                flex-direction: column;
                transition: border-radius 0.15s ease, box-shadow 0.15s ease;
            }
            #autofd-hud-panel * { box-sizing: border-box; }

            /* BẬT CHO PHÉP BÔI ĐEN COPY TEXT TRÊN BẢNG & LOG & INPUT */
            #autofd-hud-panel .afd-header,
            #autofd-hud-panel .afd-tabs,
            #autofd-hud-panel .afd-btn,
            #autofd-hud-panel .afd-stat-bar,
            #autofd-hud-panel .afd-batch-nav {
                user-select: none;
                -webkit-user-select: none;
            }
            #autofd-hud-panel table,
            #autofd-hud-panel td,
            #autofd-hud-panel th,
            #autofd-hud-panel .afd-table-wrap,
            #autofd-hud-panel .afd-input,
            #autofd-hud-panel .afd-log-box {
                user-select: text !important;
                -webkit-user-select: text !important;
                cursor: text;
            }

            /* Maximize Mode */
            #autofd-hud-panel.afd-maximized {
                top: 6px !important;
                left: 6px !important;
                right: 6px !important;
                bottom: 6px !important;
                width: calc(100vw - 12px) !important;
                height: calc(100vh - 12px) !important;
                max-width: 100vw !important;
                max-height: 100vh !important;
                resize: none !important;
                border-radius: 10px !important;
            }
            #autofd-hud-panel.afd-maximized .afd-body {
                max-height: none !important;
                height: calc(100% - 96px) !important;
            }
            #autofd-hud-panel.afd-maximized .afd-table-wrap {
                max-height: none !important;
                flex: 1 1 360px !important;
                min-height: 260px !important;
            }

            /* Minimized Mode */
            #autofd-hud-panel.afd-minimized {
                height: auto !important;
                min-height: 0 !important;
                max-height: none !important;
                resize: none !important;
                box-shadow: 0 12px 30px rgba(0, 0, 0, 0.4);
                border-radius: 10px !important;
            }
            #autofd-hud-panel.afd-minimized .afd-header {
                border-bottom: none !important;
                border-radius: 9px !important;
            }
            #autofd-hud-panel.afd-minimized .afd-tabs,
            #autofd-hud-panel.afd-minimized #afd-topbar-card,
            #autofd-hud-panel.afd-minimized #afd-hud-notif-bar,
            #autofd-hud-panel.afd-minimized #afd-body-content,
            #autofd-hud-panel.afd-minimized .afd-modal-overlay {
                display: none !important;
            }

            /* Header (Window Title Bar) */
            #autofd-hud-panel .afd-header {
                background: #ffffff;
                padding: 8px 14px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                cursor: move;
                font-weight: 700;
                font-size: 13px;
                color: #0f172a;
                border-bottom: 1px solid #e2e8f0;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-header-title {
                display: flex;
                align-items: center;
                gap: 8px;
            }
            #autofd-hud-panel .afd-brand-icon {
                width: 24px;
                height: 24px;
                border-radius: 6px;
                background: linear-gradient(135deg, #2563eb, #1d4ed8);
                display: inline-flex;
                align-items: center;
                justify-content: center;
                font-size: 13px;
                color: #ffffff;
                box-shadow: 0 2px 6px rgba(37, 99, 235, 0.35);
            }
            #autofd-hud-panel .afd-header-actions {
                display: flex;
                align-items: center;
                gap: 4px;
            }
            #autofd-hud-panel .afd-header-actions button {
                background: transparent;
                border: 1px solid transparent;
                color: #64748b;
                cursor: pointer;
                font-size: 13px;
                width: 26px;
                height: 26px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                border-radius: 6px;
                transition: all 0.15s ease;
            }
            #autofd-hud-panel .afd-header-actions button:hover {
                background: #f1f5f9;
                color: #0f172a;
                border-color: #cbd5e1;
            }
            #autofd-hud-panel #afd-btn-close:hover {
                background: #fee2e2;
                color: #ef4444;
                border-color: #fca5a5;
            }

            /* Card Containers */
            #autofd-hud-panel .afd-card {
                background: #ffffff;
                border: 1px solid #e2e8f0;
                border-radius: 10px;
                box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
            }

            /* Shared Top Bar Card */
            #autofd-hud-panel #afd-topbar-card {
                margin: 8px 14px 2px 14px;
                padding: 8px 12px;
                display: flex;
                flex-direction: column;
                gap: 6px;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-topbar-row {
                display: flex;
                align-items: center;
                gap: 10px;
                flex-wrap: wrap;
            }
            #autofd-hud-panel .afd-topbar-item {
                display: flex;
                align-items: center;
                gap: 5px;
            }
            #autofd-hud-panel .afd-topbar-label {
                font-size: 11px;
                font-weight: 700;
                color: #1e293b;
                white-space: nowrap;
            }
            #autofd-hud-panel .afd-topbar-select {
                height: 30px;
                background: #f1f5f9;
                border: 1px solid #cbd5e1;
                border-radius: 6px;
                font-weight: 700;
                font-size: 11px;
                color: #0f172a;
                padding: 0 8px;
                cursor: pointer;
            }
            #autofd-hud-panel .afd-patterns-bar {
                display: flex;
                align-items: center;
                gap: 12px;
                padding: 4px 10px;
                background: #f8fafc;
                border: 1px solid #e2e8f0;
                border-radius: 6px;
                font-size: 10.5px;
                color: #64748b;
                overflow-x: auto;
            }
            #autofd-hud-panel .afd-pat-tag {
                font-family: Consolas, monospace;
                color: #059669;
                font-weight: 700;
            }

            /* Tabs Segmented Control */
            #autofd-hud-panel .afd-tabs {
                display: flex;
                gap: 4px;
                background: #f1f5f9;
                padding: 3px;
                margin: 4px 14px 2px 14px;
                border-radius: 8px;
                border: 1px solid #e2e8f0;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-tab-btn {
                flex: 1;
                padding: 6px 12px;
                background: transparent;
                border: 1px solid transparent;
                border-radius: 6px;
                color: #64748b;
                font-size: 11.5px;
                font-weight: 700;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 6px;
                transition: all 0.15s ease;
            }
            #autofd-hud-panel .afd-tab-btn:hover {
                color: #0f172a;
                background: rgba(255, 255, 255, 0.6);
            }
            #autofd-hud-panel .afd-tab-btn.active {
                color: #ffffff;
                background: #2563eb;
                border-color: #1d4ed8;
                box-shadow: 0 1px 2px rgba(37, 99, 235, 0.3);
            }

            /* Body */
            #autofd-hud-panel .afd-body {
                padding: 6px 14px 10px 14px;
                display: flex;
                flex-direction: column;
                gap: 8px;
                overflow-y: auto;
                flex: 1;
                min-height: 0;
            }
            #autofd-hud-panel .afd-panel-tab {
                display: none;
                flex-direction: column;
                gap: 8px;
                flex: 1;
                min-height: 0;
            }
            #autofd-hud-panel .afd-panel-tab.active { display: flex; }

            /* Inputs & Buttons */
            #autofd-hud-panel .afd-input {
                background: #ffffff;
                border: 1px solid #cbd5e1;
                color: #0f172a;
                border-radius: 6px;
                padding: 6px 10px;
                font-size: 12px;
                outline: none;
                font-family: inherit;
                transition: border-color 0.15s ease, box-shadow 0.15s ease;
            }
            #autofd-hud-panel .afd-input:focus {
                border-color: #3b82f6;
                box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.2);
            }
            #autofd-hud-panel .afd-btn {
                padding: 6px 12px;
                border-radius: 6px;
                font-size: 11px;
                font-weight: 700;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 5px;
                transition: all 0.15s ease;
                white-space: nowrap;
                border: 1px solid transparent;
            }
            #autofd-hud-panel .afd-btn:active:not(:disabled) {
                transform: translateY(0.5px);
            }
            #autofd-hud-panel .afd-btn:disabled { opacity: 0.5; cursor: not-allowed; }
            #autofd-hud-panel .afd-btn-primary {
                background: #2563eb;
                border-color: #1d4ed8;
                color: #ffffff;
            }
            #autofd-hud-panel .afd-btn-primary:hover:not(:disabled) { background: #1d4ed8; }
            #autofd-hud-panel .afd-btn-success {
                background: #10b981;
                border-color: #059669;
                color: #ffffff;
            }
            #autofd-hud-panel .afd-btn-success:hover:not(:disabled) { background: #059669; }
            #autofd-hud-panel .afd-btn-danger {
                background: #ef4444;
                border-color: #dc2626;
                color: #ffffff;
            }
            #autofd-hud-panel .afd-btn-danger:hover:not(:disabled) { background: #dc2626; }

            /* Table Styles (Clean Flat Treeview) */
            #autofd-hud-panel table {
                width: 100%;
                border-collapse: collapse;
                font-size: 11.5px;
            }
            #autofd-hud-panel th {
                background: #f1f5f9;
                color: #1e293b;
                font-weight: 700;
                padding: 8px 10px;
                border-bottom: 1px solid #e2e8f0;
                position: sticky;
                top: 0;
                z-index: 2;
            }
            #autofd-hud-panel td {
                padding: 6px 10px;
                border-bottom: 1px solid #f1f5f9;
                color: #0f172a;
                background-color: transparent !important;
            }
            #autofd-hud-panel tbody tr {
                transition: filter 0.12s ease;
            }
            #autofd-hud-panel tbody tr:hover {
                filter: brightness(0.92) contrast(1.05) !important;
            }
            /* Khắc phục triệt để lỗi khi hover bị biến thành màu trắng */
            #autofd-hud-panel table tbody tr.afd-row-wms_ok,
            #autofd-hud-panel table tbody tr.afd-row-wms_ok td,
            #autofd-hud-panel table tbody tr.afd-row-wms_ok:hover,
            #autofd-hud-panel table tbody tr.afd-row-wms_ok:hover td {
                background-color: #16a34a !important;
                color: #ffffff !important;
            }
            #autofd-hud-panel table tbody tr.afd-row-complete,
            #autofd-hud-panel table tbody tr.afd-row-complete td,
            #autofd-hud-panel table tbody tr.afd-row-complete:hover,
            #autofd-hud-panel table tbody tr.afd-row-complete:hover td {
                background-color: #4ade80 !important;
                color: #052e16 !important;
            }
            #autofd-hud-panel table tbody tr.afd-row-partial,
            #autofd-hud-panel table tbody tr.afd-row-partial td,
            #autofd-hud-panel table tbody tr.afd-row-partial:hover,
            #autofd-hud-panel table tbody tr.afd-row-partial:hover td {
                background-color: #60a5fa !important;
                color: #0f172a !important;
            }
            #autofd-hud-panel table tbody tr.afd-row-pending,
            #autofd-hud-panel table tbody tr.afd-row-pending td,
            #autofd-hud-panel table tbody tr.afd-row-pending:hover,
            #autofd-hud-panel table tbody tr.afd-row-pending:hover td {
                background-color: #93c5fd !important;
                color: #0f172a !important;
            }
            #autofd-hud-panel table tbody tr.afd-row-nodata,
            #autofd-hud-panel table tbody tr.afd-row-nodata td,
            #autofd-hud-panel table tbody tr.afd-row-nodata:hover,
            #autofd-hud-panel table tbody tr.afd-row-nodata:hover td {
                background-color: #facc15 !important;
                color: #422006 !important;
            }
            #autofd-hud-panel table tbody tr.afd-row-error,
            #autofd-hud-panel table tbody tr.afd-row-error td,
            #autofd-hud-panel table tbody tr.afd-row-error:hover,
            #autofd-hud-panel table tbody tr.afd-row-error:hover td {
                background-color: #f87171 !important;
                color: #450a0a !important;
            }
            #autofd-hud-panel table tbody tr.afd-hist-done,
            #autofd-hud-panel table tbody tr.afd-hist-done td,
            #autofd-hud-panel table tbody tr.afd-hist-done:hover,
            #autofd-hud-panel table tbody tr.afd-hist-done:hover td {
                background-color: #4ade80 !important;
                color: #052e16 !important;
            }
            #autofd-hud-panel table tbody tr.afd-hist-pending,
            #autofd-hud-panel table tbody tr.afd-hist-pending td,
            #autofd-hud-panel table tbody tr.afd-hist-pending:hover,
            #autofd-hud-panel table tbody tr.afd-hist-pending:hover td {
                background-color: #fbbf24 !important;
                color: #451a03 !important;
            }
            /* Viền làm nổi bật đơn vừa quét / đang thao tác (Auto Scroll Highlight) */
            #autofd-hud-panel table tbody tr.afd-row-active td {
                box-shadow: inset 0 2px 0 #2563eb, inset 0 -2px 0 #2563eb !important;
            }
            #autofd-hud-panel table tbody tr.afd-row-active td:first-child {
                box-shadow: inset 0 2px 0 #2563eb, inset 0 -2px 0 #2563eb, inset 3px 0 0 #2563eb !important;
            }
            #autofd-hud-panel table tbody tr.afd-row-active td:last-child {
                box-shadow: inset 0 2px 0 #2563eb, inset 0 -2px 0 #2563eb, inset -3px 0 0 #2563eb !important;
            }
            #autofd-hud-panel .btn-del-row {
                background: transparent;
                border: none;
                color: #ef4444;
                font-weight: 700;
                cursor: pointer;
                font-size: 12px;
                padding: 2px 6px;
                border-radius: 4px;
            }
            #autofd-hud-panel .btn-del-row:hover {
                background: #fee2e2;
            }

            /* Log Box */
            #autofd-hud-panel .afd-log-box {
                background: #0f172a;
                color: #34d399;
                font-family: Consolas, monospace;
                font-size: 11px;
                padding: 6px 10px;
                border-radius: 6px;
                overflow-y: auto;
                line-height: 1.4;
            }

            /* Notification Bar */
            #autofd-hud-panel #afd-hud-notif-bar {
                display: none;
                margin: 4px 14px 0 14px;
                padding: 7px 11px;
                border-radius: 8px;
                font-size: 11.5px;
                font-weight: 600;
                line-height: 1.4;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                border: 1px solid #e2e8f0;
                background: #ffffff;
                flex-shrink: 0;
            }

            /* Batch Pills */
            #autofd-hud-panel .afd-batch-pill {
                padding: 4px 14px;
                border-radius: 6px;
                font-size: 11px;
                font-weight: 700;
                background: #f1f5f9;
                color: #475569;
                border: 1px solid #cbd5e1;
                cursor: pointer;
            }
            #autofd-hud-panel .afd-batch-pill.active {
                background: #2563eb;
                color: #ffffff;
                border-color: #1d4ed8;
            }
            #autofd-hud-panel .afd-batch-pill-add {
                padding: 4px 10px;
                border-radius: 6px;
                font-size: 11px;
                font-weight: 700;
                background: #f1f5f9;
                color: #475569;
                border: 1px dashed #cbd5e1;
                cursor: pointer;
            }

            /* Modals & Scanned History Dialog (1:1 Desktop CTkToplevel) */
            #autofd-hud-panel .afd-modal-overlay {
                position: absolute;
                inset: 0;
                z-index: 99990;
                background: rgba(15, 23, 42, 0.65);
                backdrop-filter: blur(3px);
                display: none;
                align-items: center;
                justify-content: center;
                padding: 16px;
            }
            #autofd-hud-panel .afd-modal-dialog {
                background: #f8fafc;
                color: #0f172a;
                border: 1px solid #cbd5e1;
                border-radius: 12px;
                box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.35);
                display: flex;
                flex-direction: column;
                overflow: hidden;
                max-height: 94vh;
                width: 640px;
                max-width: 96%;
            }
            #autofd-hud-panel .afd-modal-header {
                background: #ffffff;
                padding: 10px 16px;
                border-bottom: 1px solid #e2e8f0;
                display: flex;
                align-items: center;
                justify-content: space-between;
                font-weight: 700;
                font-size: 13px;
                color: #0f172a;
            }
            #autofd-hud-panel .afd-modal-body {
                padding: 14px 16px;
                overflow-y: auto;
                flex: 1;
            }
            #autofd-hud-panel .afd-modal-footer {
                padding: 10px 16px;
                background: #ffffff;
                border-top: 1px solid #e2e8f0;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
            }
            #autofd-hud-panel .afd-btn-icon {
                background: transparent;
                border: 1px solid transparent;
                color: #64748b;
                font-size: 18px;
                line-height: 1;
                width: 28px;
                height: 28px;
                border-radius: 6px;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
            }
            #autofd-hud-panel .afd-btn-icon:hover {
                background: #fee2e2;
                color: #ef4444;
            }
            #autofd-hud-panel .afd-hist-tab-btn {
                padding: 6px 16px;
                border-radius: 6px;
                border: none;
                background: transparent;
                color: #ffffff;
                font-size: 11.5px;
                font-weight: 700;
                cursor: pointer;
                transition: all 0.15s ease;
            }
            #autofd-hud-panel .afd-hist-tab-btn.active {
                background: #3b82f6;
                color: #ffffff;
                box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
            }
            #autofd-hud-panel table.afd-bold-table th {
                background: #cbd5e1 !important;
                color: #0f172a !important;
                font-weight: 700 !important;
                padding: 8px 10px !important;
                border-bottom: 1px solid #94a3b8 !important;
            }
            #autofd-hud-panel table.afd-bold-table td {
                padding: 7px 10px !important;
                font-weight: 700 !important;
                border-bottom: 1px solid rgba(15, 23, 42, 0.08) !important;
                background-color: transparent !important;
            }
        </style>

        <!-- 4 Draggable Border Strips -->
        <div class="afd-drag-edge afd-drag-edge-top" title="Kéo để di chuyển cửa sổ (Bấm 📍 hoặc Alt+R để đặt lại vị trí)"></div>
        <div class="afd-drag-edge afd-drag-edge-left" title="Kéo để di chuyển cửa sổ"></div>
        <div class="afd-drag-edge afd-drag-edge-right" title="Kéo để di chuyển cửa sổ"></div>
        <div class="afd-drag-edge afd-drag-edge-bottom" title="Kéo để di chuyển cửa sổ"></div>

        <div id="afd-toast-viewport"></div>

        <!-- Header (Window Title Bar) -->
        <div class="afd-header" id="afd-header-drag" title="Giữ và kéo để di chuyển cửa sổ">
            <div class="afd-header-title">
                <span class="afd-brand-icon">📦</span>
                <span style="font-weight:700; font-size:13px; color:#0f172a;">Shopee WMS Smart RPA  –  v4 (CustomTkinter 2026 Edition)</span>
                <span class="afd-badge afd-badge-idle" id="afd-status-badge" style="background:#f1f5f9; color:#475569; font-size:10px; padding:2px 8px; border-radius:9999px; border:1px solid #cbd5e1; font-weight:700;">Sẵn sàng</span>
            </div>
            <div class="afd-header-actions">
                <a href="/" id="afd-btn-home" style="display:inline-flex; align-items:center; gap:4px; text-decoration:none; padding:2px 8px; border-radius:6px; font-size:11px; font-weight:700; color:#2563eb; background:#eff6ff; border:1px solid #bfdbfe; margin-right:4px;" title="Quay lại Trang Chủ (Landing Page)">🏠 Trang Chủ</a>
                <button id="afd-btn-open-dem" onclick="if(window.__afdSwitchTab)window.__afdSwitchTab('dem');" title="Mở phân hệ Quản Lý Dữ Liệu Hoàn Hàng DEM After OB (VNDL / VNDB)" style="width:auto; padding:0 8px; font-size:11px; font-weight:700; color:#7c3aed; background:#f5f3ff; border:1px solid #ddd6fe; margin-right:4px;">📊 DEM After OB</button>
                <div id="afd-auth-badge" style="display:none; align-items:center; gap:5px; font-size:11px; padding:2px 8px; border-radius:9999px; background:#f1f5f9; border:1px solid #cbd5e1; color:#0f172a; margin-right:4px;">
                    <span style="color:#2563eb;">👤</span>
                    <span id="afd-auth-user-email" style="font-weight:600; max-width:130px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">User</span>
                    <button id="afd-auth-btn-logout" onclick="if(window.__afdLogout)window.__afdLogout();" title="Đăng xuất tài khoản Central Hub" style="background:none; border:none; color:#ef4444; cursor:pointer; font-size:10.5px; width:auto; height:auto; padding:0 3px; font-weight:700;">Thoát</button>
                </div>
                <button id="afd-btn-open-bm" onclick="if(window.__afdOpenBookmarkletModal)window.__afdOpenBookmarkletModal();" title="Lấy nút kéo Bookmarklet nhúng trình duyệt" style="width:auto; padding:0 8px; font-size:11px; font-weight:700; color:#ea580c; background:#fff7ed; border:1px solid #fed7aa; margin-right:4px;">🔖 Bookmarklet</button>
                <button id="afd-btn-reset-pos" title="Đặt lại vị trí góc phải trên (Alt+R)">📍</button>
                <button id="afd-btn-theme" title="Đổi giao diện Sáng / Tối">🌙</button>
                <button id="afd-btn-min" title="Thu nhỏ / Hiện lại">−</button>
                <button id="afd-btn-max" title="Phóng to toàn màn hình / Thu nhỏ">🗖</button>
                <button id="afd-btn-close" title="Đóng cửa sổ">✕</button>
            </div>
        </div>

        <!-- ── 1. Shared Top Bar Card (Desktop app_ui.py match) ── -->
        <div class="afd-card" id="afd-topbar-card">
            <div class="afd-topbar-row">
                <!-- Task Dropdown -->
                <div class="afd-topbar-item">
                    <span class="afd-topbar-label">Task:</span>
                    <select id="afd-top-task" class="afd-topbar-select" style="width:185px;" onchange="window.__afdSwitchTab(this.value === 'Arriving' ? 'arr' : (this.value === 'DEM-After-OB' ? 'dem' : 'qc'))">
                        <option value="QC-Judge-Receive">QC-Judge-Receive</option>
                        <option value="Arriving">Arriving</option>
                        <option value="DEM-After-OB">DEM After OB (VNDL/VNDB)</option>
                    </select>
                </div>

                <!-- Kho WH Dropdown -->
                <div class="afd-topbar-item">
                    <span class="afd-topbar-label">Kho (WH):</span>
                    <select id="afd-qc-wh-code" class="afd-topbar-select" style="width:85px; color:#2563eb;">
                        <option value="VNDL" ${getWarehouseCode() === 'VNDL' ? 'selected' : ''}>VNDL</option>
                        <option value="VNDB" ${getWarehouseCode() === 'VNDB' ? 'selected' : ''}>VNDB</option>
                    </select>
                </div>

                <!-- 3PL Dropdown -->
                <div class="afd-topbar-item">
                    <span class="afd-topbar-label">3PL:</span>
                    <select id="afd-top-3pl" class="afd-topbar-select" style="width:105px;">
                        <option value="ALL">Chọn 3PL</option>
                        <option value="SPX">SPX</option>
                        <option value="GHN">GHN</option>
                        <option value="WH">WH</option>
                    </select>
                </div>

                <!-- Status Dropdown -->
                <div class="afd-topbar-item">
                    <span class="afd-topbar-label">Status:</span>
                    <select id="afd-top-status" class="afd-topbar-select" style="width:95px;">
                        <option value="Good">Good</option>
                        <option value="Damage">Damage</option>
                    </select>
                </div>

                <!-- Fake API Switch -->
                <label style="display:inline-flex; align-items:center; gap:6px; font-size:11px; font-weight:700; color:#1e293b; cursor:pointer; user-select:none;">
                    <input type="checkbox" id="afd-top-fake-api" style="accent-color:#2563eb; cursor:pointer;">
                    <span>Fake API (Demo)</span>
                </label>

                <!-- Session status badge -->
                <span id="afd-top-session-badge" style="font-size:11px; font-weight:700; color:${getCsrfToken() ? '#059669' : '#d97706'}; background:${getCsrfToken() ? '#ecfdf5' : '#fffbeb'}; border:1px solid ${getCsrfToken() ? '#a7f3d0' : '#fde68a'}; padding:3px 8px; border-radius:6px;">
                    ${getCsrfToken() ? '[✓] Session hợp lệ' : '[!] Chưa có session'}
                </span>

                <!-- Action buttons -->
                <button class="afd-btn" id="afd-top-btn-connect-learner" style="background:#4f46e5; border-color:#4338ca; color:#ffffff; font-weight:700;" title="Kết nối trực tiếp và học mẫu WMS">
                    ⚡  KẾT NỐI & HỌC API
                </button>
                <button class="afd-btn" id="afd-top-btn-finish-learner" style="background:#059669; border-color:#047857; color:#ffffff; font-weight:700;" title="Đã hoàn tất session">
                    ✓  HOÀN TẤT
                </button>

                <!-- Mode text -->
                <span style="font-size:10.5px; font-weight:700; color:#64748b; margin-left:auto;">
                    Chế độ: ⚡ API (Tốc độ cao)
                </span>
            </div>

        </div>


        <!-- Global Notification Bar -->
        <div id="afd-hud-notif-bar">
            <div style="display:flex; align-items:center; gap:8px; min-width:0; flex:1;">
                <span id="afd-hud-notif-icon" style="font-size:13px; flex-shrink:0;">ℹ️</span>
                <span id="afd-hud-notif-text" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:600;"></span>
            </div>
            <button type="button" onclick="document.getElementById('afd-hud-notif-bar').style.display='none'" style="background:none; border:none; color:inherit; opacity:0.75; cursor:pointer; font-size:12px; padding:0 4px;">✕</button>
        </div>

        <!-- Main Body -->
        <div class="afd-body" id="afd-body-content">
            
            <!-- ══════════════ TAB 1: ARRIVING AUTO ══════════════ -->
            <div class="afd-panel-tab" id="afd-panel-arr">

                <!-- Bar 2: Scan Input -->
                <div style="display:flex; gap:8px;">
                    <input type="text" id="afd-arr-input" class="afd-input" placeholder="🔍 Bắn barcode mã vận đơn / tracking (Enter)..." autocomplete="off" autofocus style="height:36px; font-weight:700; font-size:13px; border:1.5px solid #3b82f6;">
                    <button class="afd-btn afd-btn-primary" id="afd-arr-btn-scan" style="height:36px; padding:0 18px;">Quét đơn</button>
                </div>

                <!-- 4 Thẻ Thống Kê Arriving (Tổng Scan, SPX, GHN, WH) -->
                <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:8px; margin:2px 0;">
                    <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:6px; padding:6px 10px; text-align:center;">
                        <div style="font-size:16px; font-weight:800; color:#2563eb;" id="afd-arr-stat-total">0</div>
                        <div style="font-size:10px; font-weight:700; color:#64748b;">TỔNG SCAN</div>
                        <div style="font-size:9.5px; color:#94a3b8;" id="afd-arr-stat-total-sub">(0 good / 0 damage)</div>
                    </div>
                    <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:6px; padding:6px 10px; text-align:center;">
                        <div style="font-size:16px; font-weight:800; color:#059669;" id="afd-arr-stat-spx">0</div>
                        <div style="font-size:10px; font-weight:700; color:#059669;">SPX</div>
                        <div style="font-size:9.5px; color:#94a3b8;" id="afd-arr-stat-spx-sub">(0 good / 0 damage)</div>
                    </div>
                    <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:6px; padding:6px 10px; text-align:center;">
                        <div style="font-size:16px; font-weight:800; color:#0284c7;" id="afd-arr-stat-ghn">0</div>
                        <div style="font-size:10px; font-weight:700; color:#0284c7;">GHN</div>
                        <div style="font-size:9.5px; color:#94a3b8;" id="afd-arr-stat-ghn-sub">(0 good / 0 damage)</div>
                    </div>
                    <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:6px; padding:6px 10px; text-align:center;">
                        <div style="font-size:16px; font-weight:800; color:#d97706;" id="afd-arr-stat-wh">0</div>
                        <div style="font-size:10px; font-weight:700; color:#d97706;">WH (KHÁC)</div>
                        <div style="font-size:9.5px; color:#94a3b8;" id="afd-arr-stat-wh-sub">(0 good / 0 damage)</div>
                    </div>
                </div>

                <!-- Table 1: Arriving Grid -->
                <div class="afd-card" style="flex:1; min-height:180px; overflow-y:auto; padding:0;">
                    <table id="afd-arr-table">
                        <thead>
                            <tr>
                                <th style="width: 32px; text-align:center;">#</th>
                                <th>Mã Vận Đơn</th>
                                <th style="width: 60px; text-align:center;">WHS</th>
                                <th style="width: 60px; text-align:center;">3PL</th>
                                <th style="width: 75px; text-align:center;">Status</th>
                                <th style="width: 70px; text-align:center;">Giờ</th>
                                <th>Kết Quả WMS</th>
                                <th style="width: 40px; text-align:center;">Xóa</th>
                            </tr>
                        </thead>
                        <tbody id="afd-arr-tbody">
                            <tr><td colspan="8" style="text-align:center;color:#64748b;padding:24px;">Chưa có đơn hàng nào được quét</td></tr>
                        </tbody>
                    </table>
                </div>

                <!-- Bar 4: Action Controls -->
                <div style="display:flex; gap:8px;">
                    <button class="afd-btn afd-btn-success" id="afd-arr-btn-run" style="flex: 1.8; height:36px;">🚀 Run Arriving WMS</button>
                    <button class="afd-btn afd-btn-danger" id="afd-arr-btn-stop" style="flex: 0.9; height:36px;" disabled>⏹ Stop</button>
                    <button class="afd-btn afd-btn-primary" id="afd-arr-btn-print" style="flex: 1.8; height:36px;" title="Xem trước và in phiếu giao nhận hàng trả / Xuất Excel">🖨️ Export &amp; Print</button>
                    <button class="afd-btn" id="afd-arr-btn-upload" style="flex: 1.5; height:36px; background:#f0f9ff; border-color:#bae6fd; color:#0284c7;" title="Nạp danh sách đơn từ Excel/Clipboard để Run WMS không cần scan">📂 Upload Data</button>
                    <button class="afd-btn" id="afd-arr-btn-clear" style="flex: 0.8; height:36px; background:#fee2e2; border-color:#fca5a5; color:#ef4444;">🗑️ Xóa</button>
                </div>
            </div>

            <!-- ══════════════ TAB 2: QC → JUDGE → RECEIVE (DESKTOP 1:1 MATCH) ══════════════ -->
            <div class="afd-panel-tab active" id="afd-panel-qc">
                <!-- Top Control Section: Left Card (Config & Actions) + Middle Card (Enlarged 290px Image Preview) + Right Card (SKU Block) -->
                <div style="display:flex; gap:8px; align-items:stretch; margin-bottom:2px;">
                    
                    <!-- LEFT CARD: Config & Actions (Dồn sang trái gọn gàng giống Desktop tab_qc.py) -->
                    <div class="afd-card" style="flex:1; min-width:0; padding:10px 12px; display:flex; flex-direction:column; gap:7px;">
                        
                        <!-- Row 0: Box ID & Nút Khóa rổ & Bắn mã QC -->
                        <div style="display:flex; gap:10px; align-items:center;">
                            <div style="display:flex; align-items:center; gap:5px; flex-shrink:0;">
                                <span style="font-size:11px; color:#1e293b; font-weight:700; white-space:nowrap;">Mã Box ID:</span>
                                <input type="text" id="afd-qc-box-id" class="afd-input" value="rib00123" placeholder="rib00123" style="width:105px; height:35px; font-weight:700;">
                                <button class="afd-btn" id="afd-qc-btn-lock-box" style="height:35px; padding:0 10px; font-size:10.5px; font-weight:700; background:#f1f5f9; border-color:#cbd5e1; color:#334155; cursor:pointer;" title="Khóa/Mở khóa mã Box để chống sửa nhầm">🔓 Khóa</button>
                            </div>
                            <div style="display:flex; align-items:center; gap:6px; flex:1; min-width:0;">
                                <span style="font-size:11px; color:#1e293b; font-weight:700; white-space:nowrap;">⌕  BẮN MÃ QC TẠI ĐÂY:</span>
                                <input type="text" id="afd-qc-scan-input" class="afd-input" placeholder="Bắn mã vận đơn (Tracking) hoặc mã SKU..." autocomplete="off" style="height:35px; flex:1; font-weight:700; font-size:14px; border:1.5px solid #3b82f6;">
                                <button class="afd-btn afd-btn-primary" id="afd-qc-btn-manual-scan" style="height:35px; padding:0 14px; font-weight:700;">Scan</button>
                            </div>
                        </div>

                        <!-- Row 1: Buttons Tải File / Xóa data / ĐƠN ĐÃ QUÉT & Switch Auto QC (Căn trái gọn gàng 100% giống Desktop) -->
                        <div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">
                            <button class="afd-btn" id="afd-qc-btn-sync-live" style="height:34px; background:#059669; border-color:#047857; color:#ffffff; font-weight:700; font-size:10.5px; padding:0 11px; cursor:pointer;" title="Đồng bộ web trực tiếp">
                                🟢  Đang Sync Web (Live)
                            </button>
                            <label class="afd-btn" id="afd-qc-btn-upload-file" style="height:34px; background:#0284c7; border-color:#0369a1; color:#ffffff; font-weight:700; font-size:10.5px; padding:0 11px; cursor:pointer; margin:0;" title="Tải file In-Transit tùy chọn">
                                ↑  TẢI FILE IN-TRANSIT
                                <input type="file" id="afd-qc-file-input" accept=".xlsx,.xls,.csv" style="display:none;">
                            </label>
                            <button class="afd-btn" id="afd-qc-btn-get-api" style="height:34px; background:#4f46e5; border-color:#4338ca; color:#ffffff; font-weight:700; font-size:10.5px; padding:0 10px;" title="Xuất & Nạp In-Transit từ WMS Report Center">
                                ⚡  XUẤT IN-TRANSIT WMS
                            </button>
                            <button class="afd-btn" id="afd-qc-btn-clear" style="height:34px; background:#ef4444; border-color:#dc2626; color:#ffffff; font-weight:700; font-size:10.5px; padding:0 11px;" title="Xóa toàn bộ data đang nạp">
                                ✕  XÓA DATA
                            </button>
                            <button class="afd-btn" id="afd-qc-btn-history" style="height:34px; background:#0f766e; border-color:#115e59; color:#ffffff; font-weight:700; font-size:10.5px; padding:0 12px;" title="Mở danh sách Đơn Đã Quét (Đơn Đã Chạy & Đơn Chưa Chạy - Bảo toàn dữ liệu)">
                                📋  ĐƠN ĐÃ QUÉT
                            </button>
                            <button class="afd-btn" id="afd-qc-btn-open-log" style="height:34px; background:#1e293b; border-color:#0f172a; color:#38bdf8; font-weight:700; font-size:10.5px; padding:0 12px; cursor:pointer;" title="Mở cửa sổ Nhật ký WMS & API">
                                📜  NHẬT KÝ WMS
                            </button>
                            <label style="display:inline-flex; align-items:center; gap:6px; font-size:10.5px; font-weight:700; color:#334155; cursor:pointer; user-select:none; white-space:nowrap; margin-left:4px;">
                                <input type="checkbox" id="afd-qc-auto-qty" style="margin:0; cursor:pointer; accent-color:#10b981; width:15px; height:15px;">
                                <span>⚡ Tự động nhận đủ SL (Bỏ qua quét SKU)</span>
                            </label>
                        </div>

                        <!-- Row 2: Thanh Trạng Thái & Nút Mở Nhật Ký WMS (Tiết kiệm không gian màn hình theo yêu cầu) -->
                        <div style="display:flex; justify-content:space-between; align-items:center; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:6px 10px; margin-top:auto;">
                            <div style="display:flex; align-items:center; gap:8px; flex:1; min-width:0;">
                                <button class="afd-btn" id="afd-qc-btn-open-log-bar" style="height:28px; background:#0f172a; border-color:#1e293b; color:#38bdf8; font-weight:700; font-size:11px; padding:0 12px; cursor:pointer; flex-shrink:0; display:inline-flex; align-items:center; gap:6px;" title="Mở toàn bộ cửa sổ Nhật ký WMS & API">
                                    <span>📜</span>
                                    <span>NHẬT KÝ WMS</span>
                                </button>
                                <span id="afd-log-ticker-preview" style="font-size:11px; color:#475569; font-family:'JetBrains Mono', Consolas, monospace; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; cursor:pointer;" title="Click để mở xem toàn bộ nhật ký">[SYS] Shopee WMS Smart RPA – v4 sẵn sàng.</span>
                            </div>
                            <div style="display:flex; align-items:center; gap:8px; flex-shrink:0;">
                                <span id="afd-qc-mode-lbl" style="font-size:10.5px; color:#059669; font-weight:700;">Chế độ: Quét Vận Đơn → Quét kiểm từng SKU</span>
                            </div>
                        </div>
                    </div>

                    <!-- MIDDLE CARD: ẢNH SẢN PHẨM (Mở rộng TO & RÕ RÀNG 285px + Click phóng to 600x600 giống Desktop) -->
                    <div class="afd-card" style="width:285px; flex-shrink:0; padding:8px 10px; display:flex; flex-direction:column; justify-content:space-between; box-sizing:border-box; border-color:#cbd5e1;">
                        <div style="display:flex; justify-content:space-between; align-items:center; width:100%; margin-bottom:4px;">
                            <span style="font-size:11px; font-weight:700; color:#1e293b;">🖼 ẢNH SẢN PHẨM</span>
                            <span style="font-size:9.5px; color:#64748b;">(Click để phóng to)</span>
                        </div>
                        <div id="afd-qc-img-card" onclick="if(window.__afdOpenLargeSkuImg)window.__afdOpenLargeSkuImg();" title="Click để phóng to ảnh sản phẩm (600x600)" style="width:100%; height:172px; border-radius:8px; border:1px solid #e2e8f0; background:#f8fafc; overflow:hidden; display:flex; align-items:center; justify-content:center; cursor:zoom-in;">
                            <img id="afd-qc-sku-img" src="" style="max-width:100%; max-height:100%; object-fit:contain; display:none;" alt="SKU">
                            <span id="afd-qc-img-placeholder" style="font-size:10.5px; color:#94a3b8; text-align:center; padding:10px; line-height:1.45;">Chưa có ảnh sản phẩm<br>(Quét đơn để hiển thị ảnh lớn)</span>
                        </div>
                    </div>

                    <!-- RIGHT CARD: SKU BLOCK (CHẶN) -->
                    <div class="afd-card" style="width:210px; flex-shrink:0; padding:10px 12px; display:flex; flex-direction:column; gap:4px; box-sizing:border-box;">
                        <span style="font-size:11px; font-weight:700; color:#1e293b;">⊘ SKU BLOCK (CHẶN)</span>
                        <span style="font-size:9.5px; color:#64748b;">Mỗi dòng 1 SKU</span>
                        <textarea id="afd-blocklist-textarea" class="afd-textarea" placeholder="Nhập mã SKU cần chặn..." style="height:120px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; font-family:Consolas, monospace; font-size:10.5px; color:#0f172a; padding:6px; resize:none; flex:1; outline:none;"></textarea>
                        <button class="afd-btn" id="afd-btn-save-blocklist" style="height:32px; background:#f1f5f9; border-color:#cbd5e1; color:#1e293b; font-weight:700; font-size:10.5px; width:100%; justify-content:center;">
                            💾  Lưu (Ctrl+S)
                        </button>
                    </div>
                </div>

                <!-- Alert Bar -->
                <div id="afd-qc-alert-bar" style="padding:8px 14px; border-radius:8px; font-size:11.5px; font-weight:700; background:#ecfdf5; color:#065f46; border:1px solid #a7f3d0; margin-bottom:2px; display:flex; align-items:center; gap:8px;">
                      [SẴN SÀNG] B1: Quét Mã Vận Đơn của hộp  →  B2: Quét Mã SKU từng món để kiểm đủ số lượng!
                </div>

                <!-- Order Table & Batch Notebook Card -->
                <div class="afd-card" style="flex:1; min-height:0; display:flex; flex-direction:column; padding:8px 12px; gap:6px;">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <div style="display:flex; align-items:center; gap:8px;">
                            <span id="afd-qc-stat-orders-label" style="font-size:11.5px; font-weight:700; color:#2563eb;">[Lô 1] – <span id="afd-qc-stat-orders">0</span> đơn  |  Tổng tất cả lô: 0 đơn</span>
                            <span id="afd-qc-ref-badge" style="font-size:10.5px; font-weight:600; color:#0284c7; background:#f0f9ff; border:1px solid #bae6fd; padding:1px 6px; border-radius:4px;">🌐 WMS Real-time</span>
                            <span style="display:none;" id="afd-qc-stat-expected">0</span>
                            <span style="display:none;" id="afd-qc-stat-skus">0</span>
                            <span style="display:none;" id="afd-qc-stat-ok">0</span>
                            <span style="display:none;" id="afd-qc-stat-err">0</span>
                            <span style="display:none;" id="afd-qc-prog-fill"></span>
                            <span style="display:none;" id="afd-qc-prog-pct">0%</span>
                            <span style="display:none;" id="afd-qc-prog-lbl"></span>
                        </div>
                        <button class="afd-btn" id="afd-batch-btn-del" style="height:28px; padding:0 12px; font-size:11px; color:#ffffff; border:1px solid #dc2626; background:#ef4444; font-weight:700; border-radius:6px;" title="Xóa trắng toàn bộ lô hiện tại">
                            ✕  Xóa Trắng Lô 1
                        </button>
                    </div>

                    <!-- Batch Tabs -->
                    <div class="afd-batch-nav" id="afd-batch-nav-container" style="display:flex; gap:4px; align-items:center;">
                        <button class="afd-batch-pill active" data-batch="1">Lô 1 (0)</button>
                        <button class="afd-batch-pill-add" id="afd-batch-btn-add" title="Mở thêm Lô mới">+ Lô Mới</button>
                    </div>

                    <!-- Table -->
                    <div class="afd-table-wrap" style="flex:1; min-height:150px; overflow-y:auto; border:1px solid #cbd5e1; border-radius:6px;">
                        <table id="afd-qc-table" class="afd-bold-table">
                            <thead>
                                <tr>
                                    <th style="width:48px; text-align:center;">STT</th>
                                    <th style="width:190px;">LM Tracking Number</th>
                                    <th style="width:200px;">SKU ID</th>
                                    <th style="width:250px; text-align:left;">Tên sản phẩm</th>
                                    <th style="width:110px; text-align:center;">Return Qty (WMS)</th>
                                    <th style="width:110px; text-align:center;">Receive Qty (Scan)</th>
                                    <th style="width:120px; text-align:center;">Kiểm tra</th>
                                    <th style="width:150px; text-align:center;">Trạng thái WMS</th>
                                    <th style="width:80px; text-align:center;">Thao tác</th>
                                </tr>
                            </thead>
                            <tbody id="afd-qc-tbody">
                                <tr><td colspan="9" style="text-align:center;color:#64748b;padding:24px;font-weight:600;">Chưa quét đơn hàng nào. Hãy bắn mã đơn (Tracking) để tự động đọc SKU từ WMS!</td></tr>
                            </tbody>
                        </table>
                    </div>
                </div>

                <!-- ── Bottom Status Bar & Action Buttons (Nhận đủ / Dừng / Run WMS / Xuất Báo Cáo — 100% Giống Desktop tab_qc.py) ── -->
                <div id="afd-qc-bottom-bar" style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:2px 4px 0 4px; flex-wrap:wrap; flex-shrink:0;">
                    <div style="display:flex; align-items:center; gap:18px; flex-wrap:wrap;">
                        <span id="afd-qc-bot-stat-ord" style="font-size:11.5px; font-weight:700; color:#2563eb;">Đơn đã scan: 0</span>
                        <span id="afd-qc-bot-stat-sku" style="font-size:11.5px; font-weight:700; color:#059669;">SKU nhận: 0</span>
                        <span id="afd-qc-bot-stat-data" style="font-size:11.5px; font-weight:600; color:#64748b;">Data WMS: Chưa tải</span>
                    </div>
                    <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-left:auto;">
                        <button class="afd-btn" id="afd-qc-btn-fill-order" style="height:36px; background:#10b981; border-color:#059669; color:#ffffff; font-weight:700; font-size:11.5px; padding:0 16px; border-radius:6px;" title="Nhận đủ số lượng cho đơn đang chọn">
                            ✓  NHẬN ĐỦ ĐƠN NÀY
                        </button>
                        <button class="afd-btn" id="afd-qc-btn-stop" style="height:36px; background:#94a3b8; border-color:#64748b; color:#ffffff; font-weight:700; font-size:11.5px; padding:0 16px; border-radius:6px;" disabled title="Dừng xử lý">
                            ■  DỪNG
                        </button>
                        <button class="afd-btn" id="afd-qc-btn-start" style="height:36px; background:#2563eb; border-color:#1d4ed8; color:#ffffff; font-weight:700; font-size:11.5px; padding:0 20px; border-radius:6px;" title="Chạy tự động QC -> Judge -> Receive">
                            ▶  RUN WMS (QC→RECEIVE)
                        </button>
                        <button class="afd-btn" id="afd-qc-btn-export" style="height:36px; background:#0284c7; border-color:#0369a1; color:#ffffff; font-weight:700; font-size:11.5px; padding:0 16px; border-radius:6px;" title="Xuất báo cáo Excel">
                            ↓  XUẤT BÁO CÁO (EXCEL)
                        </button>
                    </div>
                </div>
            </div>

            <!-- ══════════════ TAB 3: QUẢN LÝ DỮ LIỆU HOÀN HÀNG DEM AFTER OB (VNDL / VNDB) ══════════════ -->
            <div class="afd-panel-tab" id="afd-panel-dem" style="flex:1; min-height:0;">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:6px 12px; flex-shrink:0;">
                    <div style="display:flex; align-items:center; gap:8px;">
                        <span style="font-size:14px;">📊</span>
                        <span style="font-size:12px; font-weight:800; color:#0f172a;">Quản Lý Dữ Liệu Hoàn Hàng DEM After OB (VNDL • VNDB • Data Suite 21 Cột)</span>
                    </div>
                    <div style="display:flex; align-items:center; gap:6px;">
                        <button type="button" class="afd-btn" onclick="const f=document.getElementById('afd-dem-iframe'); if(f) f.src=f.getAttribute('data-src')||'/autofd/dem';" style="height:28px; padding:0 10px; font-size:11px; font-weight:700; background:#f1f5f9; border-color:#cbd5e1; color:#334155;">🔄 Tải lại</button>
                        <a id="afd-dem-open-newtab" href="/autofd/dem" target="_blank" rel="noopener noreferrer" class="afd-btn" style="height:28px; padding:0 12px; font-size:11px; font-weight:700; background:#7c3aed; border-color:#6d28d9; color:#ffffff; text-decoration:none;">↗ Mở Toàn Trang Mới</a>
                        <button type="button" class="afd-btn" onclick="window.__afdSwitchTab('qc')" style="height:28px; padding:0 10px; font-size:11px; font-weight:700; background:#2563eb; border-color:#1d4ed8; color:#ffffff;">← Quay lại QC-Receive</button>
                    </div>
                </div>
                <div style="flex:1; min-height:380px; border:1px solid #cbd5e1; border-radius:8px; overflow:hidden; background:#0f172a; display:flex;">
                    <iframe id="afd-dem-iframe" src="about:blank" style="width:100%; height:100%; border:none; flex:1;" title="DEM After OB"></iframe>
                </div>
            </div>

            <!-- Context Menu chuột phải cho bảng QC -->
            <div id="afd-qc-ctx-menu" style="display:none; position:fixed; z-index:2147483647; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; padding:4px; min-width:220px; box-shadow:0 10px 25px rgba(0,0,0,0.18); font-size:12px; color:#0f172a;"></div>

            <!-- ══════════════ MODAL DANH SÁCH ĐƠN HÀNG ĐÃ QUÉT (1:1 scanned_history_dialog.py) ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-scanned-history" style="display:none;">
                <div class="afd-modal-dialog" style="width:1060px; max-width:96%; height:640px; max-height:92vh; background:#f8fafc;">
                    <div class="afd-modal-header" style="background:#ffffff; border-bottom:1px solid #e2e8f0;">
                        <span style="display:flex; align-items:center; gap:8px; font-weight:700; color:#0f172a;">
                            <span>📋</span>
                            <span>Danh Sách Đơn Đã Quét – Quản Lý Đơn Đã Chạy &amp; Chưa Chạy</span>
                        </span>
                        <button class="afd-btn-icon" id="afd-btn-close-history-modal" title="Đóng">✕</button>
                    </div>
                    <div class="afd-modal-body" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px; overflow:hidden;">
                        <!-- 1. Top Header Banner -->
                        <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:10px; padding:10px 16px; flex-shrink:0;">
                            <div style="font-size:14px; font-weight:800; color:#1e293b; margin-bottom:2px;">
                                📋 DANH SÁCH ĐƠN HÀNG ĐÃ QUÉT (BẢO TOÀN ZERO-DATA-LOSS)
                            </div>
                            <div style="font-size:11.5px; color:#64748b;">
                                Tự động lưu trữ vĩnh viễn toàn bộ đơn quét theo thời gian thực. Bấm '✕ Xóa' ở cột Thao Tác trên từng dòng để xóa đơn đó.
                            </div>
                        </div>

                        <!-- 2. 4 Stat Cards -->
                        <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:8px; flex-shrink:0;">
                            <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:10px; text-align:center;">
                                <div id="afd-hist-card-total" style="font-size:20px; font-weight:800; color:#2563eb;">0</div>
                                <div style="font-size:10.5px; font-weight:700; color:#64748b; margin-top:2px;">TỔNG ĐƠN ĐÃ QUÉT</div>
                            </div>
                            <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:10px; text-align:center;">
                                <div id="afd-hist-card-done" style="font-size:20px; font-weight:800; color:#059669;">0</div>
                                <div style="font-size:10.5px; font-weight:700; color:#64748b; margin-top:2px;">ĐÃ CHẠY WMS (HOÀN TẤT)</div>
                            </div>
                            <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:10px; text-align:center;">
                                <div id="afd-hist-card-pending" style="font-size:20px; font-weight:800; color:#d97706;">0</div>
                                <div style="font-size:10.5px; font-weight:700; color:#64748b; margin-top:2px;">CHƯA CHẠY WMS (PENDING)</div>
                            </div>
                            <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:10px; text-align:center;">
                                <div id="afd-hist-card-skus" style="font-size:20px; font-weight:800; color:#0284c7;">0</div>
                                <div style="font-size:10.5px; font-weight:700; color:#64748b; margin-top:2px;">TỔNG SỐ LƯỢNG SKU</div>
                            </div>
                        </div>

                        <!-- 3. Segmented Tab Bar + Table Container -->
                        <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:10px; display:flex; flex-direction:column; gap:8px; flex:1; min-height:0;">
                            <div style="display:flex; justify-content:center;">
                                <div style="display:inline-flex; background:#94a3b8; padding:3px; border-radius:8px; gap:4px;">
                                    <button type="button" class="afd-hist-tab-btn active" id="afd-hist-tab-pending" onclick="window.__afdSwitchHistoryTab('pending')">
                                        ⏳ ĐƠN CHƯA CHẠY (PENDING)
                                    </button>
                                    <button type="button" class="afd-hist-tab-btn" id="afd-hist-tab-done" onclick="window.__afdSwitchHistoryTab('done')">
                                        ✅ ĐƠN ĐÃ CHẠY (HOÀN TẤT)
                                    </button>
                                    <button type="button" class="afd-hist-tab-btn" id="afd-hist-tab-all" onclick="window.__afdSwitchHistoryTab('all')">
                                        🌐 TẤT CẢ LỊCH SỬ
                                    </button>
                                </div>
                            </div>

                            <div style="flex:1; min-height:0; overflow-y:auto; border:1px solid #94a3b8; border-radius:4px;">
                                <table class="afd-bold-table" style="width:100%; border-collapse:collapse;">
                                    <thead>
                                        <tr>
                                            <th style="width:46px; text-align:center;">STT</th>
                                            <th style="width:190px; text-align:left;">Mã Vận Đơn (Tracking)</th>
                                            <th style="width:60px; text-align:center;">Lô</th>
                                            <th style="width:60px; text-align:center;">Kho</th>
                                            <th style="width:88px; text-align:center;">Box ID</th>
                                            <th style="width:110px; text-align:center;">Số SKU</th>
                                            <th style="width:125px; text-align:center;">Kiểm Tra</th>
                                            <th style="width:155px; text-align:left;">Trạng Thái WMS</th>
                                            <th style="width:145px; text-align:center;">Thời Gian Quét / Xử Lý</th>
                                            <th style="width:82px; text-align:center;">Thao Tác</th>
                                        </tr>
                                    </thead>
                                    <tbody id="afd-hist-tbody">
                                        <tr><td colspan="10" style="text-align:center; color:#64748b; padding:28px;">Chưa có đơn hàng nào trong danh sách này.</td></tr>
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <!-- 4. Bottom Action Controls -->
                        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; flex-shrink:0;">
                            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                                <button type="button" class="afd-btn" id="afd-hist-btn-restore" onclick="window.__afdRestorePendingOrders && window.__afdRestorePendingOrders()" style="height:36px; background:#059669; border-color:#047857; color:#ffffff; font-weight:700; font-size:11.5px; padding:0 14px;">
                                    🚀  PHỤC HỒI ĐƠN CHƯA CHẠY VÀO LÔ HIỆN TẠI
                                </button>
                                <button type="button" class="afd-btn" id="afd-hist-btn-copy" onclick="window.__afdCopyHistoryOrders && window.__afdCopyHistoryOrders()" style="height:36px; background:#3b82f6; border-color:#2563eb; color:#ffffff; font-weight:700; font-size:11.5px; padding:0 14px;">
                                    📋  Copy Mã Vận Đơn
                                </button>
                                <button type="button" class="afd-btn" id="afd-hist-btn-export" onclick="window.__afdExportHistoryOrders && window.__afdExportHistoryOrders()" style="height:36px; background:#0284c7; border-color:#0369a1; color:#ffffff; font-weight:700; font-size:11.5px; padding:0 14px;">
                                    📊  Xuất File Excel
                                </button>
                                <button type="button" class="afd-btn" id="afd-hist-btn-refresh" onclick="window.__afdRefreshHistoryOrders && window.__afdRefreshHistoryOrders()" style="height:36px; background:#e2e8f0; border-color:#cbd5e1; color:#1e293b; font-weight:700; font-size:11.5px; padding:0 12px;">
                                    🔄 Làm mới
                                </button>
                            </div>
                            <div style="display:flex; align-items:center; gap:6px;">
                                <button type="button" class="afd-btn" id="afd-hist-btn-clear" onclick="window.__afdClearHistoryOrders && window.__afdClearHistoryOrders()" style="height:36px; background:#fee2e2; border-color:#fca5a5; color:#dc2626; font-weight:700; font-size:11px; padding:0 12px;">
                                    🗑️ Xóa tất cả lịch sử
                                </button>
                                <button type="button" class="afd-btn" id="afd-hist-btn-close-bot" onclick="document.getElementById('afd-modal-scanned-history').style.display='none'" style="height:36px; background:#f1f5f9; border-color:#cbd5e1; color:#334155; font-weight:700; font-size:11.5px; padding:0 18px;">
                                    Đóng
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL: NHẬT KÝ HOẠT ĐỘNG WMS (LIVE CONSOLE & API) ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-wms-log" style="display:none;">
                <div class="afd-modal-dialog" style="width:1040px; max-width:96%; height:620px; max-height:92vh; background:#0f172a; border:1px solid #334155; border-radius:12px; box-shadow:0 25px 50px -12px rgba(0, 0, 0, 0.7); display:flex; flex-direction:column; overflow:hidden;">
                    <!-- Modal Header -->
                    <div style="background:#1e293b; padding:10px 16px; border-bottom:1px solid #334155; display:flex; align-items:center; justify-content:space-between; flex-shrink:0;">
                        <div style="display:flex; align-items:center; gap:10px;">
                            <span style="font-size:16px;">📜</span>
                            <span style="font-size:13px; font-weight:800; color:#f8fafc; letter-spacing:0.5px;">NHẬT KÝ WMS</span>
                            <span id="afd-modal-qc-mode-lbl" style="font-size:10.5px; color:#34d399; font-weight:700; background:rgba(16,185,129,0.15); padding:2px 8px; border-radius:4px; border:1px solid rgba(16,185,129,0.3);">
                                Chế độ: Quét Vận Đơn — Quét kiểm từng SKU
                            </span>
                        </div>
                        <div style="display:flex; align-items:center; gap:8px;">
                            <button class="afd-btn" id="afd-btn-copy-apis" style="height:26px; font-size:11px; padding:0 10px; background:#334155; border-color:#475569; color:#f8fafc; font-weight:600; cursor:pointer;" title="Sao chép toàn bộ request API Shopee WMS đã bắt được">
                                📋 Copy API (<span id="afd-captured-count">0</span>)
                            </button>
                            <button class="afd-btn" id="afd-btn-clear-log" style="height:26px; font-size:11px; padding:0 10px; background:#7f1d1d; border-color:#991b1b; color:#fecaca; font-weight:600; cursor:pointer;" title="Xóa toàn bộ nội dung log hiện tại">
                                🗑️ Xóa log
                            </button>
                            <button class="afd-btn-icon" id="afd-btn-close-log-modal" style="color:#94a3b8; font-size:15px; width:28px; height:28px; display:flex; align-items:center; justify-content:center; border-radius:6px; cursor:pointer; background:transparent; border:none;" title="Đóng (Esc)">✕</button>
                        </div>
                    </div>

                    <!-- Modal Body (Terminal Log Viewer) -->
                    <div style="padding:12px; flex:1; min-height:0; display:flex; flex-direction:column; background:#0b1120;">
                        <div class="afd-log-box" id="afd-log-console" style="flex:1; height:100%; min-height:380px; max-height:none; background:#090d16; border:1px solid #1e293b; border-radius:8px; padding:12px; font-family:'JetBrains Mono', Consolas, monospace; font-size:11.5px; line-height:1.6; color:#94a3b8; overflow-y:auto;">
                            <div class="afd-log-line ok">[SYS] Khởi tạo Shopee WMS Smart RPA – v4 (CustomTkinter 2026 Edition) thành công.</div>
                            <div class="afd-log-line">[WMS] Kho: ${getWarehouseCode()} | CSRF: ${getCsrfToken() ? 'Đã xác thực' : 'Chưa có session'}</div>
                        </div>
                    </div>

                    <!-- Modal Footer -->
                    <div style="background:#1e293b; padding:8px 16px; border-top:1px solid #334155; display:flex; align-items:center; justify-content:space-between; flex-shrink:0;">
                        <span style="font-size:11px; color:#64748b;">Mẹo: Bấm phím <b>Esc</b> hoặc click ra ngoài để đóng cửa sổ nhật ký.</span>
                        <button class="afd-btn" id="afd-btn-close-log-modal-btn" style="height:28px; padding:0 16px; background:#475569; border-color:#64748b; color:#ffffff; font-weight:700; font-size:11px; cursor:pointer;">
                            Đóng
                        </button>
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL PHÓNG TO ẢNH SẢN PHẨM (600x600 ZOOM) ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-img-zoom" style="display:none;" onclick="if(event.target===this)this.style.display='none';">
                <div class="afd-modal-dialog" style="width:620px; max-width:94%; background:#ffffff;">
                    <div class="afd-modal-header">
                        <span>🔍 Phóng To Ảnh Sản Phẩm (SKU Preview)</span>
                        <button class="afd-btn-icon" onclick="document.getElementById('afd-modal-img-zoom').style.display='none';" title="Đóng">✕</button>
                    </div>
                    <div class="afd-modal-body" style="display:flex; align-items:center; justify-content:center; padding:16px; background:#f8fafc; min-height:460px;">
                        <img id="afd-modal-img-zoom-src" src="" style="max-width:580px; max-height:560px; object-fit:contain; border-radius:8px; border:1px solid #cbd5e1; background:#ffffff;" alt="Zoom SKU">
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL SKU BLOCKLIST ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-blocklist" style="display: none;">
                <div class="afd-modal-dialog">
                    <div class="afd-modal-header">
                        <span style="display:flex; align-items:center; gap:6px;">
                            <span>⛔</span> Quản Lý Danh Sách SKU Chặn (Blocklist)
                        </span>
                        <button class="afd-btn-icon" id="afd-btn-close-block-modal" title="Đóng">×</button>
                    </div>
                    <div class="afd-modal-body">
                        <div style="font-size:11.5px; color:#64748b; margin-bottom:8px; line-height:1.45;">
                            Dán danh sách SKU từ Excel hoặc gõ trực tiếp (mỗi SKU một dòng). Khi phát hiện đơn chứa SKU này, bot sẽ bật thanh cảnh báo đỏ và chặn nhận:
                        </div>
                        <textarea id="afd-blocklist-textarea-modal" class="afd-textarea" placeholder="Dán danh sách mã SKU vào đây (Mỗi mã 1 dòng)..." style="width:100%; height:180px; padding:8px; border:1px solid #cbd5e1; border-radius:6px; font-family:Consolas,monospace;"></textarea>
                        <div id="afd-blocklist-count-badge" style="font-size:11px; color:#64748b; margin-top:4px;">0 SKU hợp lệ</div>
                    </div>
                    <div class="afd-modal-footer">
                        <button class="afd-btn afd-btn-danger" id="afd-btn-clear-blocklist">🗑️ Xóa hết</button>
                        <div style="display:flex; gap:8px;">
                            <button class="afd-btn" id="afd-btn-cancel-blocklist">Hủy</button>
                            <button class="afd-btn afd-btn-success" id="afd-btn-save-blocklist-modal">💾 Lưu Blocklist</button>
                        </div>
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL IN PHIẾU ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-print-preview" style="display: none;">
                <div class="afd-modal-dialog" style="max-width: 840px; width: 95%; max-height: 92vh;">
                    <div class="afd-modal-header">
                        <span style="display:flex; align-items:center; gap:8px;">
                            <span style="font-size:16px;">🖨️</span>
                            <span style="font-weight:700;">Xem Trước &amp; In Phiếu Giao Nhận Hàng Trả</span>
                            <span id="afd-print-stats-summary" style="font-size:11px; color:#0284c7; margin-left:8px;"></span>
                        </span>
                        <button class="afd-btn-icon" id="afd-btn-close-print-modal" title="Đóng">×</button>
                    </div>
                    <div class="afd-modal-body" style="padding: 12px; overflow-y:auto; max-height:calc(92vh - 120px); background:#f8fafc;">
                        <div style="background:#ffffff; padding:10px 14px; border-radius:8px; display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:space-between; margin-bottom:12px; border:1px solid #e2e8f0;">
                            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#64748b;">ĐVVC:</span>
                                    <select id="afd-print-carrier-sel" class="afd-input" style="height:28px; padding:2px 8px; font-weight:700; color:#0284c7;">
                                        <option value="AUTO">Tự động (Theo filter/danh sách)</option>
                                        <option value="SPX">SPX</option>
                                        <option value="GHN">GHN</option>
                                        <option value="WH">WH</option>
                                    </select>
                                </div>
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#64748b;">Màu in:</span>
                                    <select id="afd-print-color-mode" class="afd-input" style="height:28px; padding:2px 8px; font-weight:700; color:#d97706;">
                                        <option value="color">🎨 In Màu (Shopee)</option>
                                        <option value="mono">🔲 In Trắng Đen</option>
                                    </select>
                                </div>
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#64748b;">Ngày:</span>
                                    <input type="text" id="afd-print-date-input" class="afd-input" style="height:28px; width:105px; padding:2px 8px; font-weight:700;">
                                </div>
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#64748b;">Người nhận:</span>
                                    <input type="text" id="afd-print-receiver-input" class="afd-input" style="height:28px; width:135px; padding:2px 8px; font-weight:700;" value="Warehouse VND">
                                </div>
                            </div>
                            <div style="display:flex; gap:8px;">
                                <button class="afd-btn" id="afd-btn-do-excel" style="background:#059669; border-color:#047857; color:#ffffff; font-weight:700; height:30px;">📊 Xuất Excel</button>
                                <button class="afd-btn afd-btn-primary" id="afd-btn-do-print" style="height:30px; padding:0 16px; font-weight:700;">🖨️ In Ngay (Ctrl+P)</button>
                                <button class="afd-btn" id="afd-btn-cancel-print-modal" style="height:30px;">Đóng</button>
                            </div>
                        </div>
                        <div id="afd-paper-sheet" style="background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; box-shadow:0 4px 12px rgba(0,0,0,0.08); padding:16px; min-height:420px; overflow-x:auto;"></div>
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL UPLOAD ARRIVING ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-arr-upload" style="display:none;">
                <div class="afd-modal-dialog" style="max-width:560px; width:92%;">
                    <div class="afd-modal-header">
                        <span style="display:flex; align-items:center; gap:6px;">
                            <span>📂</span> Nạp Danh Sách Vận Đơn Arriving (Excel / Text)
                        </span>
                        <button class="afd-btn-icon" id="afd-btn-close-arr-upload" title="Đóng">×</button>
                    </div>
                    <div class="afd-modal-body" style="display:flex; flex-direction:column; gap:8px;">
                        <div style="display:flex; gap:8px; align-items:center; justify-content:space-between; flex-wrap:wrap;">
                            <div style="display:flex; gap:6px; align-items:center;">
                                <span style="font-size:11px; font-weight:700;">3PL:</span>
                                <select id="afd-arr-upload-3pl" class="afd-input" style="height:28px; padding:0 6px;">
                                    <option value="AUTO">Tự động nhận diện</option>
                                    <option value="SPX">SPX</option>
                                    <option value="GHN">GHN</option>
                                    <option value="WH">WH</option>
                                </select>
                                <span style="font-size:11px; font-weight:700;">Status:</span>
                                <select id="afd-arr-upload-quality" class="afd-input" style="height:28px; padding:0 6px;">
                                    <option value="Good">Good</option>
                                    <option value="Damage">Damage</option>
                                </select>
                            </div>
                            <div style="display:flex; gap:6px;">
                                <label class="afd-btn" style="height:28px; background:#0284c7; color:#fff; cursor:pointer; margin:0;">
                                    📁 Chọn File Excel
                                    <input type="file" id="afd-arr-file-input" accept=".xlsx,.xls,.csv" style="display:none;">
                                </label>
                                <button type="button" class="afd-btn" id="afd-btn-arr-download-template" style="height:28px; background:#f1f5f9; border-color:#cbd5e1; color:#334155;">📥 Tải Mẫu</button>
                            </div>
                        </div>
                        <textarea id="afd-arr-upload-textarea" class="afd-textarea" placeholder="Dán danh sách mã vận đơn vào đây...&#10;SPXVN045123456789&#10;SPXVN045987654321" style="height:150px; width:100%; padding:8px; border:1px solid #cbd5e1; border-radius:6px; font-family:Consolas,monospace;"></textarea>
                        <span id="afd-arr-upload-count" style="font-size:11px; font-weight:700; color:#059669;">0 mã vận đơn hợp lệ</span>
                    </div>
                    <div class="afd-modal-footer">
                        <button class="afd-btn" id="afd-btn-cancel-arr-upload">Hủy</button>
                        <button class="afd-btn afd-btn-success" id="afd-btn-do-arr-upload" style="font-weight:700; padding:6px 16px;">🚀 Nạp Vào Bảng &amp; Sẵn Sàng Run</button>
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL CENTRAL HUB AUTHENTICATION ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-auth" style="display:none; position:absolute; inset:0; z-index:99999; background:rgba(15, 23, 42, 0.7); backdrop-filter:blur(4px); align-items:center; justify-content:center;">
                <div class="afd-modal-dialog" style="width:390px; max-width:92%; background:#ffffff; border:1px solid #cbd5e1; border-radius:14px; padding:24px; box-shadow:0 25px 50px -12px rgba(0,0,0,0.25); text-align:center;">
                    <div style="width:46px; height:46px; border-radius:12px; background:#eff6ff; border:1px solid #bfdbfe; display:flex; align-items:center; justify-content:center; margin:0 auto 12px auto; font-size:22px; color:#2563eb;">
                        🔐
                    </div>
                    <h3 style="margin:0 0 6px 0; font-size:16px; font-weight:700; color:#0f172a;">Central Hub Authentication</h3>
                    <p style="margin:0 0 16px 0; font-size:11.5px; color:#64748b; line-height:1.45;">
                        Đăng nhập tài khoản Central Hub (<span style="color:#2563eb;font-weight:600;">@shopee.com</span>) có quyền <strong style="color:#0f172a;">Auto Fail Delivery</strong> để mở khóa công cụ.
                    </p>
                    <div style="display:flex; flex-direction:column; gap:10px; text-align:left;">
                        <div>
                            <label style="font-size:11px; font-weight:600; color:#1e293b; margin-bottom:4px; display:block;">Email Central Hub Shopee</label>
                            <input type="text" id="afd-auth-input-email" class="afd-input" placeholder="ten.ho@shopee.com" style="height:35px; width:100%;" onkeydown="if(event.key==='Enter'){const p=document.getElementById('afd-auth-input-password');if(p)p.focus();}">
                        </div>
                        <div>
                            <label style="font-size:11px; font-weight:600; color:#1e293b; margin-bottom:4px; display:block;">Mật khẩu</label>
                            <input type="password" id="afd-auth-input-password" class="afd-input" placeholder="Nhập mật khẩu Central Hub..." style="height:35px; width:100%;" onkeydown="if(event.key==='Enter'){if(window.__afdDoLogin)window.__afdDoLogin();}">
                        </div>
                        <div id="afd-auth-error-msg" style="display:none; color:#ef4444; font-size:11.5px; background:#fef2f2; border:1px solid #fecaca; border-radius:7px; padding:7px 10px; line-height:1.4;"></div>
                        <div style="display:flex; gap:8px; margin-top:4px;">
                            <button type="button" id="afd-auth-btn-close-hud" class="afd-btn" onclick="if(window.__afdCloseHud)window.__afdCloseHud();" style="flex:1; height:36px; font-size:12px; font-weight:600; background:#f1f5f9; border-color:#cbd5e1; color:#475569;" title="Đóng Tool">
                                Đóng Tool
                            </button>
                            <button type="button" id="afd-auth-btn-login" class="afd-btn afd-btn-primary" onclick="if(window.__afdDoLogin)window.__afdDoLogin();" style="flex:2; height:36px; font-weight:700; font-size:12.5px; cursor:pointer;">
                                Đăng Nhập &amp; Xác Thực
                            </button>
                        </div>
                    </div>
                    <div style="margin-top:14px; font-size:10.5px; color:#94a3b8;">
                        Hệ thống Shopee Ops • Quản lý truy cập an toàn
                    </div>
                </div>
            </div>

            <!-- ══════════════ SHADCN/UI PROMISE DIALOG (CONFIRM / PROMPT / ALERT) ══════════════ -->
            <div class="afd-modal-overlay" id="afd-shadcn-dialog-overlay" style="display:none; position:absolute; inset:0; z-index:100000; background:rgba(15, 23, 42, 0.65); backdrop-filter:blur(3px); align-items:center; justify-content:center;">
                <div class="afd-modal-dialog" style="width:420px; max-width:92%; background:#ffffff; border:1px solid #cbd5e1; border-radius:12px; padding:20px; box-shadow:0 20px 40px -10px rgba(0,0,0,0.3); text-align:left;">
                    <div style="display:flex; align-items:flex-start; gap:12px;">
                        <div id="afd-shadcn-dialog-icon" style="width:38px; height:38px; border-radius:10px; display:flex; align-items:center; justify-content:center; font-size:18px; flex-shrink:0; background:rgba(249, 115, 22, 0.15); border:1px solid rgba(249, 115, 22, 0.35); color:#fb923c;">
                            ⚡
                        </div>
                        <div style="flex:1; min-width:0;">
                            <h3 id="afd-shadcn-dialog-title" style="margin:0 0 6px 0; font-size:15px; font-weight:700; color:#0f172a;">Xác nhận thao tác</h3>
                            <div id="afd-shadcn-dialog-desc" style="font-size:12px; color:#64748b; line-height:1.5; white-space:pre-line;"></div>
                        </div>
                    </div>
                    <div id="afd-shadcn-dialog-input-wrap" style="display:none; margin-top:12px;">
                        <input type="text" id="afd-shadcn-dialog-input" class="afd-input" style="width:100%; height:34px; font-size:12.5px;">
                    </div>
                    <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:18px;">
                        <button type="button" id="afd-shadcn-dialog-cancel" class="afd-btn" style="height:32px; padding:0 14px; font-weight:600;">Hủy</button>
                        <button type="button" id="afd-shadcn-dialog-confirm" class="afd-btn afd-btn-primary" style="height:32px; padding:0 16px; font-weight:700;">Đồng ý</button>
                    </div>
                </div>
            </div>

        </div>
    `;

    document.body.appendChild(hud);
    // ── 7. LOGGING UTILITY, SHADCN/UI TOAST NOTIFICATION BAR & DIALOG ENGINE ────
    const logBox = document.getElementById('afd-log-console');
    const hudNotifBar = document.getElementById('afd-hud-notif-bar');
    const hudNotifIcon = document.getElementById('afd-hud-notif-icon');
    const hudNotifText = document.getElementById('afd-hud-notif-text');
    const toastViewport = document.getElementById('afd-toast-viewport');

    function showHudNotifBar(text, type = 'info') {
        if (!hudNotifBar || !hudNotifText) return;
        if (!text) {
            hudNotifBar.style.display = 'none';
            hudNotifText.textContent = '';
            return;
        }
        const isLight = hud.classList.contains('afd-theme-light');
        const styles = {
            ok: {
                icon: '✅',
                bg: isLight ? '#ecfdf5' : 'rgba(16, 185, 129, 0.14)',
                border: isLight ? '#6ee7b7' : 'rgba(16, 185, 129, 0.4)',
                color: isLight ? '#065f46' : '#6ee7b7'
            },
            warn: {
                icon: '⚠️',
                bg: isLight ? '#fffbeb' : 'rgba(245, 158, 11, 0.14)',
                border: isLight ? '#fcd34d' : 'rgba(245, 158, 11, 0.4)',
                color: isLight ? '#92400e' : '#fde68a'
            },
            err: {
                icon: '⛔',
                bg: isLight ? '#fef2f2' : 'rgba(239, 68, 68, 0.16)',
                border: isLight ? '#fca5a5' : 'rgba(239, 68, 68, 0.45)',
                color: isLight ? '#991b1b' : '#fca5a5'
            },
            info: {
                icon: '⚡',
                bg: isLight ? '#f0f9ff' : 'rgba(56, 189, 248, 0.12)',
                border: isLight ? '#7dd3fc' : 'rgba(56, 189, 248, 0.35)',
                color: isLight ? '#075985' : '#7dd3fc'
            }
        };
        const st = styles[type] || styles.info;
        hudNotifBar.style.display = 'flex';
        hudNotifBar.style.background = st.bg;
        hudNotifBar.style.borderColor = st.border;
        hudNotifBar.style.color = st.color;
        if (hudNotifIcon) hudNotifIcon.textContent = st.icon;
        hudNotifText.textContent = text;
        hudNotifText.title = text;
    }

    function afdToast(message, type = 'info', title = '', duration = 4200) {
        // Đồng bộ lên thanh thông báo ngang (Tailwind Notification Bar)
        showHudNotifBar(title ? `${title}: ${message}` : message, type);

        if (!toastViewport) return;
        const palette = {
            ok: {
                icon: '✓',
                defaultTitle: 'Thành công',
                border: 'rgba(16, 185, 129, 0.45)',
                iconBg: 'rgba(16, 185, 129, 0.18)',
                iconColor: '#34d399',
                bar: '#10b981'
            },
            warn: {
                icon: '!',
                defaultTitle: 'Chú ý',
                border: 'rgba(245, 158, 11, 0.45)',
                iconBg: 'rgba(245, 158, 11, 0.18)',
                iconColor: '#fbbf24',
                bar: '#f59e0b'
            },
            err: {
                icon: '✕',
                defaultTitle: 'Cảnh báo lỗi',
                border: 'rgba(239, 68, 68, 0.5)',
                iconBg: 'rgba(239, 68, 68, 0.2)',
                iconColor: '#f87171',
                bar: '#ef4444'
            },
            info: {
                icon: 'i',
                defaultTitle: 'Thông báo',
                border: 'rgba(56, 189, 248, 0.45)',
                iconBg: 'rgba(56, 189, 248, 0.18)',
                iconColor: '#38bdf8',
                bar: '#0ea5e9'
            }
        };
        const p = palette[type] || palette.info;

        // Giới hạn tối đa 3 toast cùng lúc để không che bảng
        while (toastViewport.children.length >= 3) {
            toastViewport.firstElementChild.remove();
        }

        const toast = document.createElement('div');
        toast.className = 'afd-shadcn-toast';
        toast.style.borderColor = p.border;
        toast.innerHTML = `
            <div class="afd-shadcn-toast-icon" style="background:${p.iconBg}; color:${p.iconColor}; border:1px solid ${p.border};">
                ${p.icon}
            </div>
            <div style="flex:1; min-width:0; padding-right:4px;">
                <div style="font-size:11.5px; font-weight:700; line-height:1.25; margin-bottom:2px;">${escapeHtml(title || p.defaultTitle)}</div>
                <div style="font-size:11px; opacity:0.88; line-height:1.4; word-break:break-word;">${escapeHtml(message)}</div>
            </div>
            <button type="button" class="afd-shadcn-toast-close" title="Đóng">✕</button>
            <div style="position:absolute; bottom:0; left:0; right:0; height:2.5px; background:rgba(255,255,255,0.06);">
                <div style="height:100%; background:${p.bar}; animation: afdToastProgress ${duration}ms linear forwards;"></div>
            </div>
        `;

        const closeBtn = toast.querySelector('.afd-shadcn-toast-close');
        const removeToast = () => {
            if (!toast.parentElement) return;
            toast.style.opacity = '0';
            toast.style.transform = 'translateX(14px)';
            toast.style.transition = 'all 0.18s ease';
            setTimeout(() => toast.remove(), 180);
        };
        if (closeBtn) closeBtn.addEventListener('click', removeToast);

        toastViewport.appendChild(toast);
        setTimeout(removeToast, duration);
    }

    // ── SHADCN/UI NON-BLOCKING PROMISE DIALOGS (afdConfirm, afdPrompt, afdAlert) ──
    const shadcnDialogOverlay = document.getElementById('afd-shadcn-dialog-overlay');
    const shadcnDialogIcon = document.getElementById('afd-shadcn-dialog-icon');
    const shadcnDialogTitle = document.getElementById('afd-shadcn-dialog-title');
    const shadcnDialogDesc = document.getElementById('afd-shadcn-dialog-desc');
    const shadcnDialogInputWrap = document.getElementById('afd-shadcn-dialog-input-wrap');
    const shadcnDialogInput = document.getElementById('afd-shadcn-dialog-input');
    const shadcnDialogCancel = document.getElementById('afd-shadcn-dialog-cancel');
    const shadcnDialogConfirm = document.getElementById('afd-shadcn-dialog-confirm');

    function _openShadcnDialog({
        mode = 'confirm', // 'confirm' | 'prompt' | 'alert'
        title = 'Xác nhận thao tác',
        description = '',
        defaultValue = '',
        placeholder = '',
        confirmText = 'Đồng ý',
        cancelText = 'Hủy',
        variant = 'primary' // 'primary' | 'destructive' | 'warning'
    }) {
        return new Promise((resolve) => {
            if (!shadcnDialogOverlay) {
                resolve(mode === 'prompt' ? defaultValue : true);
                return;
            }

            shadcnDialogTitle.textContent = title;
            shadcnDialogDesc.textContent = description;
            shadcnDialogConfirm.textContent = confirmText;
            shadcnDialogCancel.textContent = cancelText;

            if (variant === 'destructive') {
                shadcnDialogIcon.textContent = '🗑️';
                shadcnDialogIcon.style.background = 'rgba(239, 68, 68, 0.16)';
                shadcnDialogIcon.style.borderColor = 'rgba(239, 68, 68, 0.4)';
                shadcnDialogIcon.style.color = '#f87171';
                shadcnDialogConfirm.className = 'afd-btn afd-btn-danger';
            } else if (variant === 'warning') {
                shadcnDialogIcon.textContent = '⚠️';
                shadcnDialogIcon.style.background = 'rgba(245, 158, 11, 0.16)';
                shadcnDialogIcon.style.borderColor = 'rgba(245, 158, 11, 0.4)';
                shadcnDialogIcon.style.color = '#fbbf24';
                shadcnDialogConfirm.className = 'afd-btn afd-btn-primary';
            } else {
                shadcnDialogIcon.textContent = mode === 'prompt' ? '✏️' : '⚡';
                shadcnDialogIcon.style.background = 'rgba(249, 115, 22, 0.15)';
                shadcnDialogIcon.style.borderColor = 'rgba(249, 115, 22, 0.35)';
                shadcnDialogIcon.style.color = '#fb923c';
                shadcnDialogConfirm.className = 'afd-btn afd-btn-primary';
            }

            if (mode === 'prompt') {
                shadcnDialogInputWrap.style.display = 'block';
                shadcnDialogInput.value = defaultValue !== undefined && defaultValue !== null ? String(defaultValue) : '';
                shadcnDialogInput.placeholder = placeholder || '';
            } else {
                shadcnDialogInputWrap.style.display = 'none';
            }

            shadcnDialogCancel.style.display = mode === 'alert' ? 'none' : 'inline-flex';
            shadcnDialogOverlay.style.display = 'flex';

            const cleanup = () => {
                shadcnDialogOverlay.style.display = 'none';
                shadcnDialogConfirm.onclick = null;
                shadcnDialogCancel.onclick = null;
                shadcnDialogInput.onkeydown = null;
                window.removeEventListener('keydown', onEscKey);
            };

            const onConfirm = () => {
                const val = shadcnDialogInput.value;
                cleanup();
                if (mode === 'prompt') resolve(val);
                else resolve(true);
            };

            const onCancel = () => {
                cleanup();
                if (mode === 'prompt') resolve(null);
                else resolve(false);
            };

            const onEscKey = (e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    onCancel();
                } else if (e.key === 'Enter' && mode !== 'prompt') {
                    e.preventDefault();
                    onConfirm();
                }
            };

            shadcnDialogConfirm.onclick = onConfirm;
            shadcnDialogCancel.onclick = onCancel;
            if (mode === 'prompt') {
                shadcnDialogInput.onkeydown = (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        onConfirm();
                    } else if (e.key === 'Escape') {
                        e.preventDefault();
                        onCancel();
                    }
                };
                setTimeout(() => {
                    shadcnDialogInput.focus();
                    shadcnDialogInput.select();
                }, 40);
            } else {
                setTimeout(() => shadcnDialogConfirm.focus(), 40);
            }
            window.addEventListener('keydown', onEscKey);
        });
    }

    function afdConfirm(opts) {
        if (typeof opts === 'string') {
            return _openShadcnDialog({ mode: 'confirm', title: 'Xác nhận thao tác', description: opts });
        }
        return _openShadcnDialog({ ...opts, mode: 'confirm' });
    }

    function afdPrompt(opts) {
        if (typeof opts === 'string') {
            return _openShadcnDialog({ mode: 'prompt', title: 'Nhập dữ liệu', description: opts });
        }
        return _openShadcnDialog({ ...opts, mode: 'prompt' });
    }

    function afdAlert(opts) {
        if (typeof opts === 'string') {
            return _openShadcnDialog({ mode: 'alert', title: 'Thông báo', description: opts, confirmText: 'Đã hiểu' });
        }
        return _openShadcnDialog({ ...opts, mode: 'alert', confirmText: opts.confirmText || 'Đã hiểu' });
    }

    window.__afdToast = afdToast;
    window.__afdConfirm = afdConfirm;
    window.__afdPrompt = afdPrompt;
    window.__afdAlert = afdAlert;

    function logMsg(text, type = '') {
        const line = document.createElement('div');
        line.className = `afd-log-line ${type}`;
        const time = new Date().toTimeString().split(' ')[0];
        line.textContent = `[${time}] ${text}`;
        if (logBox) {
            logBox.appendChild(line);
            logBox.scrollTop = logBox.scrollHeight;
        }
        const ticker = document.getElementById('afd-log-ticker-preview');
        if (ticker) {
            ticker.textContent = `[${time}] ${text}`;
            ticker.title = `[${time}] ${text}`;
            if (type === 'err' || text.includes('❌') || text.includes('Lỗi') || text.includes('DỪNG')) {
                ticker.style.color = '#ef4444';
            } else if (type === 'ok' || text.includes('✅') || text.includes('Thành công')) {
                ticker.style.color = '#059669';
            } else if (type === 'warn' || text.includes('⚠️')) {
                ticker.style.color = '#d97706';
            } else {
                ticker.style.color = '#475569';
            }
        }
    }

    const _btnClearLog = document.getElementById('afd-btn-clear-log');
    if (_btnClearLog) _btnClearLog.addEventListener('click', () => {
        if (logBox) logBox.innerHTML = '';
        logMsg('[SYS] Đã làm sạch toàn bộ log console.');
        afdToast('Đã xóa sạch nhật ký hoạt động.', 'info', 'Log Console', 2500);
    });

    // Wire up Modal Nhật Ký WMS
    const modalWmsLog = document.getElementById('afd-modal-wms-log');
    const btnOpenLog1 = document.getElementById('afd-qc-btn-open-log');
    const btnOpenLog2 = document.getElementById('afd-qc-btn-open-log-bar');
    const tickerPreview = document.getElementById('afd-log-ticker-preview');
    const btnCloseLogX = document.getElementById('afd-btn-close-log-modal');
    const btnCloseLogBtn = document.getElementById('afd-btn-close-log-modal-btn');

    function openWmsLogModal() {
        if (!modalWmsLog) return;
        modalWmsLog.style.display = 'flex';
        if (logBox) logBox.scrollTop = logBox.scrollHeight;
    }
    function closeWmsLogModal() {
        if (!modalWmsLog) return;
        modalWmsLog.style.display = 'none';
    }

    if (btnOpenLog1) btnOpenLog1.addEventListener('click', openWmsLogModal);
    if (btnOpenLog2) btnOpenLog2.addEventListener('click', openWmsLogModal);
    if (tickerPreview) tickerPreview.addEventListener('click', openWmsLogModal);
    if (btnCloseLogX) btnCloseLogX.addEventListener('click', closeWmsLogModal);
    if (btnCloseLogBtn) btnCloseLogBtn.addEventListener('click', closeWmsLogModal);

    if (modalWmsLog) {
        modalWmsLog.addEventListener('click', (e) => {
            if (e.target === modalWmsLog) closeWmsLogModal();
        });
    }

    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modalWmsLog && modalWmsLog.style.display !== 'none') {
            closeWmsLogModal();
        }
    });

    const btnCopyApis = document.getElementById('afd-btn-copy-apis');
    if (btnCopyApis) {
        btnCopyApis.addEventListener('click', async () => {
            const data = window.CAPTURED_WMS_APIS || [];
            if (data.length === 0) {
                afdToast(
                    'Chưa bắt được request API WMS nào! Hãy thử thao tác 1 đơn trên giao diện WMS, tool sẽ tự động ghi lại.',
                    'warn',
                    'Chưa có API WMS'
                );
                return;
            }
            const text = JSON.stringify(data, null, 2);
            navigator.clipboard.writeText(text).then(() => {
                logMsg(`📋 [COPIED] Đã sao chép ${data.length} request API WMS vào Clipboard!`, 'ok');
                afdToast(
                    `Đã sao chép ${data.length} request API WMS vừa bắt được vào Clipboard (Ctrl+V).`,
                    'ok',
                    'Sao chép API thành công'
                );
            }).catch(async () => {
                await afdPrompt({
                    title: 'Sao chép dữ liệu JSON API',
                    description: 'Nhấn Ctrl+C để sao chép dữ liệu API bên dưới:',
                    defaultValue: text,
                    confirmText: 'Đóng'
                });
            });
        });
    }

    // ── 8. DRAGGABLE, MINIMIZE & MAXIMIZE LOGIC ───────────────────────────────
    const dragHeader = document.getElementById('afd-header-drag');
    let isDragging = false, startX, startY, initialLeft, initialTop;
    let isMaximized = false;
    let prevBounds = null;
    const btnMax = document.getElementById('afd-btn-max');
    const btnMin = document.getElementById('afd-btn-min');
    const btnResetPos = document.getElementById('afd-btn-reset-pos');

    function resetHudPosition() {
        hud.style.top = '20px';
        hud.style.right = '20px';
        hud.style.left = 'auto';
        hud.style.bottom = 'auto';
        logMsg('📍 [GIAO DIỆN] Đã đặt lại vị trí cửa sổ về góc phải trên.');
        afdToast('Đã đặt lại vị trí cửa sổ về góc phải trên.', 'info', 'Đặt lại vị trí', 2200);
    }
    window.__afdResetPosition = resetHudPosition;
    if (btnResetPos) btnResetPos.addEventListener('click', resetHudPosition);

    // Phím tắt Alt+R để đặt lại vị trí
    window.addEventListener('keydown', (e) => {
        if (e.altKey && (e.key === 'r' || e.key === 'R')) {
            resetHudPosition();
        }
    });

    function startHudDrag(e) {
        if (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA' || isMaximized) return;
        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;
        const rect = hud.getBoundingClientRect();
        initialLeft = rect.left;
        initialTop = rect.top;
        hud.style.right = 'auto';
        hud.style.left = `${initialLeft}px`;
        hud.style.top = `${initialTop}px`;
        e.preventDefault();
    }

    dragHeader.addEventListener('mousedown', startHudDrag);
    hud.querySelectorAll('.afd-drag-edge').forEach(edge => {
        edge.addEventListener('mousedown', startHudDrag);
        edge.addEventListener('dblclick', resetHudPosition);
    });

    window.addEventListener('mousemove', (e) => {
        if (!isDragging || isMaximized) return;
        const panelWidth = hud.offsetWidth || 680;

        const minTop = 10;
        const maxTop = Math.max(10, window.innerHeight - 60);
        const newTop = Math.max(minTop, Math.min(maxTop, initialTop + (e.clientY - startY)));

        const minLeft = 10 - panelWidth + 120;
        const maxLeft = Math.max(10, window.innerWidth - 120);
        const newLeft = Math.max(minLeft, Math.min(maxLeft, initialLeft + (e.clientX - startX)));

        hud.style.left = `${newLeft}px`;
        hud.style.top = `${newTop}px`;
    });

    window.addEventListener('mouseup', () => { isDragging = false; });

    // Maximize / Restore Toggle
    function toggleMaximize() {
        isMaximized = !isMaximized;
        if (isMaximized) {
            const rect = hud.getBoundingClientRect();
            prevBounds = {
                left: hud.style.left || `${rect.left}px`,
                top: hud.style.top || `${rect.top}px`,
                width: hud.style.width || `${rect.width}px`,
                height: hud.style.height || `${rect.height}px`,
                right: hud.style.right
            };
            hud.classList.add('afd-maximized');
            btnMax.textContent = '🗗';
            btnMax.title = 'Thu về kích thước ban đầu';
            logMsg('🖥️ [GIAO DIỆN] Đã mở rộng toàn màn hình');
        } else {
            hud.classList.remove('afd-maximized');
            if (prevBounds) {
                hud.style.left = prevBounds.left;
                hud.style.top = prevBounds.top;
                hud.style.width = prevBounds.width;
                hud.style.height = prevBounds.height;
                hud.style.right = prevBounds.right || 'auto';
            }
            btnMax.textContent = '🗖';
            btnMax.title = 'Phóng to toàn màn hình';
            logMsg('🗗 [GIAO DIỆN] Đã khôi phục kích thước cửa sổ');
        }
    }

    if (btnMax) btnMax.addEventListener('click', toggleMaximize);
    dragHeader.addEventListener('dblclick', (e) => {
        if (e.target.tagName !== 'BUTTON') toggleMaximize();
    });

    // Minimize Toggle
    let isMinimized = false;
    let savedHeightBeforeMin = '';
    if (btnMin) btnMin.addEventListener('click', () => {
        isMinimized = !isMinimized;
        if (isMinimized) {
            savedHeightBeforeMin = hud.style.height || '';
            hud.classList.add('afd-minimized');
            btnMin.textContent = '+';
            btnMin.title = 'Hiện lại giao diện';
            btnMax.style.display = 'none';
        } else {
            hud.classList.remove('afd-minimized');
            if (savedHeightBeforeMin) {
                hud.style.height = savedHeightBeforeMin;
            }
            btnMin.textContent = '−';
            btnMin.title = 'Thu nhỏ / Ẩn nội dung';
            btnMax.style.display = '';
        }
    });

    // Log Console Height Resizer
    const logResizer = document.getElementById('afd-log-resizer');
    let isResizingLog = false;
    let logStartY = 0;
    let logStartHeight = 0;

    if (logResizer) logResizer.addEventListener('mousedown', (e) => {
        isResizingLog = true;
        logStartY = e.clientY;
        logStartHeight = logBox.offsetHeight;
        document.body.style.cursor = 'ns-resize';
        e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
        if (!isResizingLog) return;
        const deltaY = logStartY - e.clientY;
        const newHeight = Math.max(45, Math.min(500, logStartHeight + deltaY));
        logBox.style.height = `${newHeight}px`;
    });

    window.addEventListener('mouseup', () => {
        if (isResizingLog) {
            isResizingLog = false;
            document.body.style.cursor = '';
        }
    });

    // Theme Toggle (Mặc định Light Mode chuẩn Desktop App v4)
    const btnTheme = document.getElementById('afd-btn-theme');
    let currentTheme = localStorage.getItem('autofd_theme_v4') || 'light';
    function applyTheme(theme, isInit = false) {
        if (theme === 'light') {
            hud.classList.add('afd-theme-light');
            if (btnTheme) {
                btnTheme.textContent = '☀️';
                btnTheme.title = 'Đang dùng giao diện Sáng (Chuẩn Desktop v4). Bấm để đổi sang Tối';
            }
        } else {
            hud.classList.remove('afd-theme-light');
            if (btnTheme) {
                btnTheme.textContent = '🌙';
                btnTheme.title = 'Đang dùng giao diện Tối. Bấm để đổi sang Sáng';
            }
        }
        try { localStorage.setItem('autofd_theme_v4', theme); } catch (e) {}
        if (!isInit) {
            try { if (typeof renderArriveTable === 'function') renderArriveTable(); } catch (e) {}
            try { if (typeof renderQcTable === 'function') renderQcTable(); } catch (e) {}
            afdToast(
                `Đã chuyển sang chế độ ${theme === 'light' ? 'Sáng (Light Mode)' : 'Tối (Dark Mode)'}.`,
                'info',
                'Giao diện shadcn/ui',
                2400
            );
        }
    }
    applyTheme(currentTheme, true);
    if (btnTheme) btnTheme.addEventListener('click', () => {
        currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
        applyTheme(currentTheme);
        logMsg(`🎨 [GIAO DIỆN] Đã chuyển sang giao diện ${currentTheme === 'light' ? 'Sáng (Light Mode)' : 'Tối (Dark Mode)'}`);
    });

    const _btnCloseHud = document.getElementById('afd-btn-close');
    if (_btnCloseHud) {
        _btnCloseHud.addEventListener('click', () => {
            hud.style.display = 'none';
        });
    }

    // Tự động mở toàn màn hình khi ở Trang Hub (/hub hoặc __AFD_DESKTOP_WEB_MODE__)
    if (window.__AFD_DESKTOP_WEB_MODE__ || window.location.pathname.includes('/hub') || window.location.pathname.includes('/app')) {
        isMaximized = true;
        hud.classList.add('afd-maximized');
        if (btnMax) {
            btnMax.textContent = '🗗';
            btnMax.title = 'Thu về kích thước cửa sổ nổi';
        }
    }

    // Tab Switching
    window.__afdSwitchTab = function (tab) {
        const btnArr = document.getElementById('afd-tabbtn-arr');
        const btnQc = document.getElementById('afd-tabbtn-qc');
        const panelArr = document.getElementById('afd-panel-arr');
        const panelQc = document.getElementById('afd-panel-qc');
        const panelDem = document.getElementById('afd-panel-dem');
        const topTaskSel = document.getElementById('afd-top-task');
        if (btnArr) btnArr.classList.toggle('active', tab === 'arr');
        if (btnQc) btnQc.classList.toggle('active', tab === 'qc');
        if (panelArr) panelArr.classList.toggle('active', tab === 'arr');
        if (panelQc) panelQc.classList.toggle('active', tab === 'qc');
        if (panelDem) panelDem.classList.toggle('active', tab === 'dem');
        if (topTaskSel) {
            topTaskSel.value = tab === 'arr' ? 'Arriving' : (tab === 'dem' ? 'DEM-After-OB' : 'QC-Judge-Receive');
        }
        if (tab === 'dem') {
            const demIframe = document.getElementById('afd-dem-iframe');
            const demNewTab = document.getElementById('afd-dem-open-newtab');
            const isLocal = window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
            const demUrl = isLocal
                ? (window.location.origin + '/autofd/dem')
                : (window.location.hostname.includes('ops-nhanpt.site') ? '/autofd/dem' : (OPS_HOST + '/autofd/dem'));
            if (demNewTab) demNewTab.href = demUrl;
            if (demIframe) {
                demIframe.setAttribute('data-src', demUrl);
                if (!demIframe.src || demIframe.src === 'about:blank') {
                    demIframe.src = demUrl;
                }
            }
        } else if (tab === 'arr') {
            const inp = document.getElementById('afd-arr-input');
            if (inp) inp.focus();
        } else {
            const inp = document.getElementById('afd-qc-scan-input');
            if (inp) inp.focus();
        }
    };

    const tabBtnArr = document.getElementById('afd-tabbtn-arr');
    const tabBtnQc = document.getElementById('afd-tabbtn-qc');
    if (tabBtnArr) tabBtnArr.addEventListener('click', () => window.__afdSwitchTab('arr'));
    if (tabBtnQc) tabBtnQc.addEventListener('click', () => window.__afdSwitchTab('qc'));
    // ── 9. PHÂN HỆ 1: ARRIVING AUTOMATION ────────────────────────────────────
    const arrWhs = document.getElementById('afd-arr-whs');
    const arrQuality = document.getElementById('afd-arr-quality');
    const arrFilterCarrier = document.getElementById('afd-arr-filter-carrier');
    const arrMode = document.getElementById('afd-arr-mode');
    const arrInput = document.getElementById('afd-arr-input');
    const arrBtnScan = document.getElementById('afd-arr-btn-scan');
    const arrBtnSound = document.getElementById('afd-arr-btn-sound');
    const arrBtnRun = document.getElementById('afd-arr-btn-run');
    const arrBtnStop = document.getElementById('afd-arr-btn-stop');
    const arrBtnPrint = document.getElementById('afd-arr-btn-print');
    const arrBtnUpload = document.getElementById('afd-arr-btn-upload');
    const arrBtnClear = document.getElementById('afd-arr-btn-clear');
    const arrTbody = document.getElementById('afd-arr-tbody');

    // Modal In Phiếu Giao Nhận
    const modalPrint = document.getElementById('afd-modal-print-preview');
    const btnClosePrintModal = document.getElementById('afd-btn-close-print-modal');
    const btnCancelPrintModal = document.getElementById('afd-btn-cancel-print-modal');
    const printCarrierSel = document.getElementById('afd-print-carrier-sel');
    const printColorMode = document.getElementById('afd-print-color-mode');
    const printReceiverInput = document.getElementById('afd-print-receiver-input');
    const printDateInput = document.getElementById('afd-print-date-input');
    const btnDoPrint = document.getElementById('afd-btn-do-print');
    const btnDoExcel = document.getElementById('afd-btn-do-excel');
    const paperSheet = document.getElementById('afd-paper-sheet');
    const printStatsSummary = document.getElementById('afd-print-stats-summary');

    // Modal Upload Data (Arriving)
    const modalArrUpload = document.getElementById('afd-modal-arr-upload');
    const btnCloseArrUpload = document.getElementById('afd-btn-close-arr-upload');
    const btnCancelArrUpload = document.getElementById('afd-btn-cancel-arr-upload');
    const btnArrDownloadTemplate = document.getElementById('afd-btn-arr-download-template');
    const arrFileInput = document.getElementById('afd-arr-file-input');
    const arrUploadTextarea = document.getElementById('afd-arr-upload-textarea');
    const arrUploadCount = document.getElementById('afd-arr-upload-count');
    const arrUpload3pl = document.getElementById('afd-arr-upload-3pl');
    const arrUploadQuality = document.getElementById('afd-arr-upload-quality');
    const btnDoArrUpload = document.getElementById('afd-btn-do-arr-upload');

    function getActiveWh() {
        const topWh = document.getElementById('afd-qc-wh-code');
        if (topWh && topWh.value) return topWh.value;
        if (arrWhs && arrWhs.value) return arrWhs.value;
        return getWarehouseCode() || 'VNDL';
    }

    function getActiveQuality() {
        const topStatus = document.getElementById('afd-top-status');
        if (topStatus && topStatus.value) return topStatus.value;
        if (arrQuality && arrQuality.value) return arrQuality.value;
        return 'Good';
    }

    function getActiveCarrier() {
        const top3pl = document.getElementById('afd-top-3pl');
        if (top3pl && top3pl.value) return top3pl.value;
        if (arrFilterCarrier && arrFilterCarrier.value) return arrFilterCarrier.value;
        return 'ALL';
    }

    function setActiveCarrier(c) {
        const top3pl = document.getElementById('afd-top-3pl');
        if (top3pl) top3pl.value = c;
        if (arrFilterCarrier) arrFilterCarrier.value = c;
    }

    if (arrWhs) arrWhs.value = getWarehouseCode();

    if (arrBtnSound) {
        arrBtnSound.addEventListener('click', () => {
            soundEnabled = !soundEnabled;
            arrBtnSound.textContent = soundEnabled ? '🔊 Bật (Ting)' : '🔇 Tắt';
            arrBtnSound.style.color = soundEnabled ? '#34d399' : '#94a3b8';
        });
    }

    const arrList = [];
    let isArrRunning = false;
    let stopArrFlag = false;

    // Scan Single Action in Tab 1
    async function handleArriveScan(code) {
        const tracking = code.trim().toUpperCase();
        if (!tracking) return;
        arrInput.value = '';

        if (arrList.some(x => x.tracking === tracking)) {
            logMsg(`⚠️ Đơn ${tracking} đã có trong danh sách Arrive!`, 'warn');
            afdToast(`Đơn ${tracking} đã có trong danh sách Arrive!`, 'warn', 'Mã đơn trùng');
            playBeepWarning();
            return;
        }

        let carrier = detectCarrier(tracking);
        // Nếu người dùng đang chọn bộ lọc ĐVVC cụ thể (GHN hoặc SPX), ưu tiên gán đơn theo ĐVVC đang chọn!
        const currentActiveCarrier = getActiveCarrier();
        if (currentActiveCarrier && currentActiveCarrier !== 'ALL') {
            carrier = currentActiveCarrier;
        }

        const quality = getActiveQuality();
        const wh = getActiveWh();
        const mode = arrMode ? arrMode.value : 'batch';

        const row = {
            stt: arrList.length + 1,
            tracking,
            carrier,
            wh,
            quality,
            time: new Date().toTimeString().split(' ')[0],
            status: 'Chờ Arrive',
            wmsResult: mode === 'auto' ? '⏳ Đang Arrive...' : '(Chờ Run)'
        };
        arrList.unshift(row);
        renderArriveTable();

        if (mode === 'auto') {
            await executeArriveItem(row, wh);
        } else {
            speakVoice('Có');
            logMsg(`✅ [SCAN] Đơn ${tracking} (${carrier}) đã nạp vào danh sách chờ Run WMS.`, 'ok');
        }
        arrInput.focus();
    }

    async function executeArriveItem(row, wh) {
        row.wmsResult = '⏳ Đang Arrive...';
        renderArriveTable();

        try {
            // Bước 0: Đồng bộ kho ưu tiên và tự động dò kho của đơn (VNDL / VNDB) giống FDv2
            const preferredWh = (wh || getActiveWh()).toUpperCase();
            await switchWarehouse(preferredWh);
            const det = await detectOrderWarehouseArriving(row.tracking, preferredWh);

            let asnId = det.asnId || '';
            let channelId = det.channelId || '50021';

            if (det.wh && det.wh !== preferredWh) {
                row.wh = det.wh;
                logMsg(`🔄 [AUTO KHO] Đơn ${row.tracking} thuộc kho ${det.wh} (đã tự động chuyển kho WMS sang ${det.wh}).`, 'info');
                await switchWarehouse(det.wh);
            } else if (det.wh) {
                row.wh = det.wh;
            }

            if (det.alreadyArrived) {
                row.wmsResult = '✅ Đã Arrive (WMS)';
                row.status = 'Đã Arrive';
                speakVoice('Có');
                logMsg(`ℹ️ [ARRIVE] Đơn ${row.tracking} (${row.carrier}) đã được Arrive từ trước trên WMS!`, 'ok');
                renderArriveTable();
                return;
            }

            // Bước 1: Scan Sheet ID trên Arriving (nếu detect chưa trả asnId)
            let d1 = det.scanResp || {};
            const activeTargetWh = (row.wh || preferredWh || 'VNDL').toUpperCase();
            if (!asnId) {
                const r1 = await fetch('/api/apps/process/returninbound/arrival/scan_sheet_id', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': getCsrfToken() },
                    body: JSON.stringify({ sheet_id: row.tracking, wh_code: activeTargetWh })
                });
                d1 = await r1.json();

                if (d1.retcode === 0 && d1.data) {
                    const list = d1.data.list || [];
                    if (list.length > 0) {
                        asnId = list[0].asn_id || list[0].inbound_id || '';
                        channelId = list[0].return_channel_id || '50021';
                    }
                    if (!asnId) {
                        asnId = d1.data.asn_id || d1.data.inbound_id || '';
                    }
                }
            }

            // Nếu bật chế độ Fake API (Demo), tạo mã ASN giả lập
            if (!asnId) {
                const fakeApiChk = document.getElementById('afd-top-fake-api');
                if (fakeApiChk && fakeApiChk.checked) {
                    asnId = `RI${activeTargetWh}26100199`;
                }
            }
            if (!asnId) {
                const msg = String(d1?.message || '').replace('GRPC ERROR:', '').trim();
                const msgLow = msg.toLowerCase();
                const isNotFound = (
                    msgLow.includes('cannot find any inbound orders') ||
                    msgLow.includes('no related ri') ||
                    msgLow.includes("doesn't exist") ||
                    msgLow.includes('does not exist')
                );
                const isAlready = !isNotFound && (
                    msgLow.includes('not in pending/in transit status') ||
                    msgLow.includes('already') ||
                    msgLow.includes('has been arrived')
                );

                // Chỉ kiểm tra thêm qua RIQC nếu WMS không báo lỗi "không tồn tại"
                let hasArrivedOnWms = false;
                if (!isNotFound && !isAlready && (!msg || d1?.retcode === 0)) {
                    try {
                        const rCheck = await fetch(`/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id=${encodeURIComponent(row.tracking)}&pageno=1&count=10`);
                        const dCheck = await rCheck.json();
                        if (dCheck && dCheck.retcode === 0 && dCheck.data) {
                            const lstC = dCheck.data.list || [];
                            const foundTask = dCheck.data.task_id || dCheck.data.qc_task_id || (lstC[0] && (lstC[0].task_id || lstC[0].qc_task_id)) || '';
                            const foundAsn = dCheck.data.asn || dCheck.data.inbound_id || (lstC[0] && (lstC[0].asn || lstC[0].inbound_id)) || '';
                            if (foundTask && foundTask !== 'TASK_20261101_01') {
                                hasArrivedOnWms = true;
                            } else if (foundAsn && foundAsn !== 'RIVNDL26100199') {
                                const rDet = await fetch(`/api/apps/process/returninbound/riasn/search_asn_detail?inbound_id=${encodeURIComponent(foundAsn)}`);
                                const dDet = await rDet.json();
                                const tStatus = dDet?.data?.task_status;
                                if (dDet && dDet.retcode === 0 && tStatus !== undefined && tStatus !== null && Number(tStatus) !== 0 && Number(tStatus) !== 13) {
                                    hasArrivedOnWms = true;
                                }
                            }
                        }
                    } catch (e) {}
                }

                if (isAlready || hasArrivedOnWms) {
                    row.wmsResult = '✅ Đã Arrive (WMS)';
                    row.status = 'Đã Arrive';
                    speakVoice('Có');
                    logMsg(`ℹ️ [ARRIVE] Đơn ${row.tracking} (${row.carrier}) đã được Arrive từ trước trên WMS!`, 'ok');
                    renderArriveTable();
                    return;
                } else {
                    const errText = isNotFound ? 'WMS không tìm thấy mã đơn' : (msg || 'Không tìm thấy ASN chờ Arrive trên WMS');
                    row.wmsResult = `❌ Lỗi: ${errText}`;
                    logMsg(`❌ [ARRIVE] Lỗi đơn ${row.tracking}: ${errText}`, 'err');
                    playBeepWarning();
                    renderArriveTable();
                    return;
                }
            }

            // Bước 2: Create Arrival Accept
            const parcelQuality = row.quality.toLowerCase() === 'damage' ? 1 : 0;
            const r2 = await fetch('/api/apps/process/returninbound/arrival/create_accept_reject_arrival', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-csrftoken': getCsrfToken() },
                body: JSON.stringify({
                    dock_no_list: [],
                    arrival_remark: '',
                    license_plate_num_list: [],
                    transporter_name_list: [],
                    is_group: 0,
                    asn_list: [{
                        asn_id: asnId,
                        arrival_action: 1,
                        suggest_follow_up: null,
                        follow_up: null,
                        parcel_quality: parcelQuality,
                        is_support_fast_process: 0,
                        qc_decision_type: null
                    }],
                    arriving_handover_form: 0,
                    return_channel_id: channelId
                })
            });
            const d2 = await r2.json();

            if (d2.retcode === 0) {
                row.wmsResult = `✅ Thành công (${asnId})`;
                row.status = 'Đã Arrive';
                speakVoice('Có');
                logMsg(`✅ [ARRIVE] Đơn ${row.tracking} (${row.carrier}) -> ASN ${asnId} hoàn tất!`, 'ok');
            } else {
                const msg2 = String(d2.message || 'WMS reject').replace('GRPC ERROR:', '').trim();
                const msg2Low = msg2.toLowerCase();
                if (
                    msg2Low.includes('not in pending/in transit status') ||
                    msg2Low.includes('already') ||
                    msg2Low.includes('has been arrived')
                ) {
                    row.wmsResult = '✅ Đã Arrive (WMS)';
                    row.status = 'Đã Arrive';
                    speakVoice('Có');
                    logMsg(`ℹ️ [ARRIVE] Đơn ${row.tracking} (${row.carrier}) đã Arrive trước đó.`, 'ok');
                } else {
                    row.wmsResult = `❌ Lỗi: ${msg2}`;
                    logMsg(`❌ [ARRIVE] Lỗi đơn ${row.tracking}: ${msg2}`, 'err');
                    playBeepWarning();
                }
            }
        } catch (e) {
            const isLocal = (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
            if (isLocal) {
                row.wmsResult = `✅ Thành công (Local Test)`;
                row.status = 'Đã Arrive';
                speakVoice('Có');
                logMsg(`✅ [ARRIVE TEST] Đơn ${row.tracking} (${row.carrier}) -> Mô phỏng Arrive hoàn tất!`, 'ok');
            } else {
                row.wmsResult = `❌ Lỗi mạng: ${e.message}`;
                logMsg(`❌ [ARRIVE] Lỗi kết nối ${row.tracking}: ${e.message}`, 'err');
                playBeepWarning();
            }
        }

        renderArriveTable();
    }

    arrInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') handleArriveScan(arrInput.value);
    });
    arrBtnScan.addEventListener('click', () => handleArriveScan(arrInput.value));

    function renderArriveTable() {
        const filterVal = getActiveCarrier();

        let spx = 0, ghn = 0, wh = 0;
        let totGood = 0, totDam = 0;
        let spxGood = 0, spxDam = 0;
        let ghnGood = 0, ghnDam = 0;
        let whGood = 0, whDam = 0;

        arrList.forEach(r => {
            const isGood = (r.quality || 'Good') === 'Good';
            if (isGood) totGood++; else totDam++;

            if (r.carrier === 'SPX') {
                spx++;
                if (isGood) spxGood++; else spxDam++;
            } else if (r.carrier === 'GHN') {
                ghn++;
                if (isGood) ghnGood++; else ghnDam++;
            } else {
                wh++;
                if (isGood) whGood++; else whDam++;
            }
        });

        const _elTot = document.getElementById('afd-arr-stat-total'); if (_elTot) _elTot.textContent = arrList.length;
        const _elSpx = document.getElementById('afd-arr-stat-spx'); if (_elSpx) _elSpx.textContent = spx;
        const _elGhn = document.getElementById('afd-arr-stat-ghn'); if (_elGhn) _elGhn.textContent = ghn;
        const _elWh = document.getElementById('afd-arr-stat-wh'); if (_elWh) _elWh.textContent = wh;

        const elSubTot = document.getElementById('afd-arr-stat-total-sub');
        if (elSubTot) elSubTot.innerHTML = `(<span style="color:#34d399;">${totGood} good</span> / <span style="color:#f87171;">${totDam} damage</span>)`;

        const elSubSpx = document.getElementById('afd-arr-stat-spx-sub');
        if (elSubSpx) elSubSpx.innerHTML = `(<span style="color:#34d399;">${spxGood} good</span> / <span style="color:#f87171;">${spxDam} damage</span>)`;

        const elSubGhn = document.getElementById('afd-arr-stat-ghn-sub');
        if (elSubGhn) elSubGhn.innerHTML = `(<span style="color:#34d399;">${ghnGood} good</span> / <span style="color:#f87171;">${ghnDam} damage</span>)`;

        const elSubWh = document.getElementById('afd-arr-stat-wh-sub');
        if (elSubWh) elSubWh.innerHTML = `(<span style="color:#34d399;">${whGood} good</span> / <span style="color:#f87171;">${whDam} damage</span>)`;

        if (arrList.length === 0) {
            arrTbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:#64748b;padding:14px;">Chưa có đơn hàng nào được quét</td></tr>';
            return;
        }

        let displayList = arrList;
        if (filterVal !== 'ALL') {
            displayList = arrList.filter(r => r.carrier === filterVal);
        }

        if (displayList.length === 0) {
            arrTbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#f59e0b;padding:14px;">Không có đơn nào thuộc ĐVVC [${filterVal}] (Tổng quét: ${arrList.length} đơn)</td></tr>`;
            return;
        }

        let html = '';
        displayList.forEach((r, idx) => {
            const origIdx = arrList.indexOf(r);
            const isOk = r.wmsResult.includes('Thành công') || r.wmsResult.includes('Đã Arrive');
            const isErr = r.wmsResult.includes('Lỗi');
            const rowBg = isOk ? '#4ade80' : (isErr ? '#f87171' : '#93c5fd');
            const rowFg = isOk ? '#052e16' : (isErr ? '#450a0a' : '#0f172a');
            const delFg = isErr ? '#450a0a' : '#7f1d1d';
            const itemWh = r.wh || 'VNDL';

            html += `
                <tr style="background:${rowBg} !important; color:${rowFg} !important; font-weight:700; border-bottom:1px solid rgba(15,23,42,0.12);">
                    <td style="text-align:center;color:${rowFg} !important;font-weight:700;">${idx + 1}</td>
                    <td style="color:${rowFg} !important;font-weight:800;user-select:text;">${escapeHtml(r.tracking)}</td>
                    <td style="text-align:center;color:${rowFg} !important;font-weight:700;">${escapeHtml(itemWh)}</td>
                    <td style="text-align:center;color:${rowFg} !important;font-weight:700;">${escapeHtml(r.carrier)}</td>
                    <td style="text-align:center;color:${rowFg} !important;font-weight:700;">${escapeHtml(r.quality)}</td>
                    <td style="text-align:center;color:${rowFg} !important;font-weight:700;font-size:11.5px;">${escapeHtml(r.time)}</td>
                    <td style="color:${rowFg} !important;font-weight:700;">${escapeHtml(r.wmsResult || r.status)}</td>
                    <td style="text-align:center;">
                        <button type="button" onclick="window.__afdDeleteArrRow(${origIdx})" style="background:transparent;border:none;color:${delFg};font-weight:800;font-size:12px;cursor:pointer;padding:2px 6px;" title="Xóa dòng này">✕ Xóa</button>
                    </td>
                </tr>
            `;
        });
        arrTbody.innerHTML = html;
    }

    window.__afdDeleteArrRow = function (idx) {
        arrList.splice(idx, 1);
        renderArriveTable();
    };

    arrBtnClear.addEventListener('click', async () => {
        const ok = await afdConfirm({
            title: 'Xóa danh sách đơn Arrive?',
            description: 'Bạn có chắc chắn muốn xóa toàn bộ danh sách đơn hàng đã quét trong bảng Arriving không?',
            confirmText: 'Xóa tất cả',
            cancelText: 'Hủy',
            variant: 'destructive'
        });
        if (ok) {
            arrList.length = 0;
            renderArriveTable();
            logMsg('[ARRIVE] Đã làm trống danh sách.');
            afdToast('Đã xóa toàn bộ danh sách đơn Arrive.', 'info', 'Đã làm trống bảng');
        }
    });

    // Run All Pending Arrive Items
    arrBtnRun.addEventListener('click', async () => {
        const pending = arrList.filter(r => !r.wmsResult.includes('Thành công') && !r.wmsResult.includes('Đã Arrive'));
        if (pending.length === 0) {
            afdToast('Tất cả đơn hàng trong danh sách đã được Arrive thành công!', 'ok', 'Hoàn tất Arrive');
            return;
        }
        isArrRunning = true;
        stopArrFlag = false;
        arrBtnRun.disabled = true;
        arrBtnStop.disabled = false;
        document.getElementById('afd-status-badge').className = 'afd-badge afd-badge-running';
        document.getElementById('afd-status-badge').textContent = 'Đang Arrive';

        const wh = getActiveWh();
        logMsg(`🚀 [ARRIVE RUN] Bắt đầu duyệt ${pending.length} đơn tại kho ${wh}...`);

        for (let i = 0; i < arrList.length; i++) {
            if (stopArrFlag) {
                logMsg('⏹️ [ARRIVE] Đã dừng theo yêu cầu người dùng.', 'warn');
                break;
            }
            const item = arrList[i];
            if (item.wmsResult.includes('Thành công') || item.wmsResult.includes('Đã Arrive')) continue;

            const itemWh = item.wh || wh;
            await executeArriveItem(item, itemWh);
            await new Promise(r => setTimeout(r, 250));
        }

        isArrRunning = false;
        arrBtnRun.disabled = false;
        arrBtnStop.disabled = true;
        document.getElementById('afd-status-badge').className = 'afd-badge afd-badge-idle';
        document.getElementById('afd-status-badge').textContent = 'Sẵn sàng';
        logMsg('🏁 [ARRIVE] Quá trình Arrive hoàn tất!', 'ok');
    });

    arrBtnStop.addEventListener('click', () => {
        stopArrFlag = true;
        logMsg('⏳ Đang dừng sau đơn hiện tại...', 'warn');
    });

    // ── HÀM ĐỊNH DẠNG NGÀY THEO MẪU (Ví dụ: 28-Oct-2026) ─────────────────────
    function formatPrintDate(d = new Date()) {
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const day = String(d.getDate()).padStart(2, '0');
        const mon = months[d.getMonth()];
        const yr = d.getFullYear();
        return `${day}-${mon}-${yr}`;
    }

    // ── HÀM XUẤT EXCEL PHIẾU GIAO NHẬN HÀNG TRẢ THEO ĐÚNG MẪU ────────────────
    async function exportArriveDeliverySheet(overrideCarrier, overrideReceiver, overrideDate) {
        if (arrList.length === 0) {
            afdToast('Chưa có dữ liệu đơn quét để xuất file!', 'warn', 'Danh sách trống');
            return;
        }

        const filterCarrier = overrideCarrier || getActiveCarrier();
        let list = arrList;
        if (filterCarrier && filterCarrier !== 'ALL' && filterCarrier !== 'AUTO') {
            const matched = arrList.filter(r => r.carrier === filterCarrier);
            // Nếu có đơn khớp ĐVVC thì lấy đơn khớp; nếu không (ví dụ đơn quét chung) thì lấy toàn bộ đơn đã quét để xuất
            list = matched.length > 0 ? matched : arrList;
        }
        if (list.length === 0) {
            afdToast('Chưa có đơn hàng nào được quét để xuất file!', 'warn', 'Danh sách trống');
            return;
        }

        let carrierName = filterCarrier;
        if (!carrierName || carrierName === 'ALL' || carrierName === 'AUTO') {
            const uniqueCarriers = Array.from(new Set(list.map(x => x.carrier)));
            carrierName = uniqueCarriers.length === 1 ? uniqueCarriers[0] : (uniqueCarriers.length > 0 ? uniqueCarriers.join(' / ') : 'SPX');
        }

        const receiverName = overrideReceiver || 'Warehouse VND';
        const dateStr = overrideDate || formatPrintDate(new Date());

        await ensureXLSX();
        if (window.XLSX) {
            const wsData = [
                ['PHIẾU GIAO NHẬN HÀNG TRẢ', '', '', '', ''],
                [`Ngày: ${dateStr}`, '', `Đơn vị vận chuyển: ${carrierName}`, '', `Người nhận: ${receiverName}`],
                ['', '', '', '', ''],
                ['LM Tracking', 'WHS', 'Số lượng', 'Status', 'Note']
            ];

            list.forEach(r => {
                wsData.push([
                    r.tracking,
                    r.wh || 'VNDL',
                    1,
                    r.quality || 'Good',
                    r.wmsResult && !r.wmsResult.includes('Thành công') && !r.wmsResult.includes('Đã Arrive') ? r.wmsResult : ''
                ]);
            });

            const totalRowIdx = wsData.length;
            wsData.push(['Tổng cộng', '', list.length, '', '']);
            wsData.push(['', '', '', '', '']);
            const sigTitleIdx = wsData.length;
            wsData.push(['Bên bàn giao', '', '', 'Bên nhận', '']);
            const sigSubIdx = wsData.length;
            wsData.push(['( Ký và ghi rõ họ tên)', '', '', '( Ký và ghi rõ họ tên)', '']);

            const ws = window.XLSX.utils.aoa_to_sheet(wsData);
            ws['!cols'] = [
                { wch: 32 },
                { wch: 12 },
                { wch: 10 },
                { wch: 15 },
                { wch: 25 }
            ];
            ws['!merges'] = [
                { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } },
                { s: { r: 1, c: 0 }, e: { r: 1, c: 1 } },
                { s: { r: 1, c: 2 }, e: { r: 1, c: 3 } },
                { s: { r: totalRowIdx, c: 0 }, e: { r: totalRowIdx, c: 1 } },
                { s: { r: sigTitleIdx, c: 0 }, e: { r: sigTitleIdx, c: 1 } },
                { s: { r: sigTitleIdx, c: 3 }, e: { r: sigTitleIdx, c: 4 } },
                { s: { r: sigSubIdx, c: 0 }, e: { r: sigSubIdx, c: 1 } },
                { s: { r: sigSubIdx, c: 3 }, e: { r: sigSubIdx, c: 4 } }
            ];

            const wb = window.XLSX.utils.book_new();
            window.XLSX.utils.book_append_sheet(wb, ws, 'Phieu_Giao_Nhan');
            window.XLSX.writeFile(wb, `Phieu_Giao_Nhan_${carrierName}_${dateStr}.xlsx`);
            logMsg(`📥 [ARRIVE] Đã xuất file Excel Phiếu Giao Nhận (${carrierName} - ${list.length} đơn)!`, 'ok');
        } else {
            let csv = '\uFEFF';
            csv += `PHIẾU GIAO NHẬN HÀNG TRẢ,,,,\n`;
            csv += `Ngày: ${dateStr},,Đơn vị vận chuyển: ${carrierName},,Người nhận: ${receiverName}\n\n`;
            csv += `LM Tracking,WHS,Số lượng,Status,Note\n`;
            list.forEach(r => {
                csv += `"${r.tracking}","${r.wh || 'VNDL'}",1,"${r.quality || 'Good'}",""\n`;
            });
            csv += `Tổng cộng,,${list.length},,\n\n`;
            csv += `Bên bàn giao,,,Bên nhận,\n`;
            csv += `( Ký và ghi rõ họ tên),,,( Ký và ghi rõ họ tên),\n`;

            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = `Phieu_Giao_Nhan_${carrierName}_${dateStr}.csv`;
            link.click();
            logMsg(`📥 [ARRIVE] Đã xuất file CSV Phiếu Giao Nhận (${carrierName} - ${list.length} đơn)!`, 'ok');
        }
    }

    // ── XỬ LÝ XEM TRƯỚC VÀ IN PHIẾU GIAO NHẬN A4 ─────────────────────────────
    function renderPaperSheet() {
        if (!paperSheet) return;
        const carrierVal = printCarrierSel.value;
        const isColor = !printColorMode || printColorMode.value === 'color';
        const receiverVal = printReceiverInput.value.trim() || 'Warehouse VND';
        const dateVal = printDateInput.value.trim() || formatPrintDate(new Date());

        let list = arrList;
        if (carrierVal !== 'AUTO') {
            const matched = arrList.filter(r => r.carrier === carrierVal);
            list = matched.length > 0 ? matched : arrList;
        } else {
            const mainFilter = getActiveCarrier();
            if (mainFilter !== 'ALL') {
                const matched = arrList.filter(r => r.carrier === mainFilter);
                list = matched.length > 0 ? matched : arrList;
            }
        }

        let finalCarrier = carrierVal;
        if (carrierVal === 'AUTO') {
            const mainFilter = getActiveCarrier();
            if (mainFilter !== 'ALL') {
                finalCarrier = mainFilter;
            } else {
                const u = Array.from(new Set(list.map(x => x.carrier)));
                finalCarrier = u.length === 1 ? u[0] : (u.length > 0 ? u.join(' / ') : 'SPX / GHN');
            }
        }

        if (printStatsSummary) {
            printStatsSummary.textContent = `Tổng cộng: ${list.length} đơn hàng (${finalCarrier})`;
        }

        let rowsHtml = '';
        if (list.length === 0) {
            rowsHtml = '<tr><td colspan="5" style="border:1px solid #000;text-align:center;padding:24px;color:#64748b;font-style:italic;">Không có đơn hàng nào khớp với lựa chọn này</td></tr>';
        } else {
            list.forEach(r => {
                const statusColor = isColor ? (r.quality === 'Damage' ? '#dc2626' : '#16a34a') : '#000000';
                rowsHtml += `
                    <tr>
                        <td style="border:1px solid #000;padding:6px 10px;font-weight:700;font-family:'Times New Roman',Times,serif;font-size:14px;color:#000000;">${escapeHtml(r.tracking)}</td>
                        <td style="border:1px solid #000;padding:6px 10px;text-align:center;font-weight:700;color:#000000;">${escapeHtml(r.wh || 'VNDL')}</td>
                        <td style="border:1px solid #000;padding:6px 10px;text-align:center;font-weight:600;color:#000000;">1</td>
                        <td style="border:1px solid #000;padding:6px 10px;text-align:center;font-weight:700;color:${statusColor};">${escapeHtml(r.quality || 'Good')}</td>
                        <td style="border:1px solid #000;padding:6px 10px;"></td>
                    </tr>
                `;
            });
        }

        const logoColor = isColor ? '#EE4D2D' : '#000000';
        const dividerColor = isColor ? '#ea580c' : '#000000';
        const headerBg = isColor ? '#f8fafc' : '#ffffff';

        const paperHtml = `
            <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid ${dividerColor};padding-bottom:10px;margin-bottom:12px;font-family:'Times New Roman',Times,serif;color:#000000;">
                <div style="display:flex;align-items:center;gap:8px;min-width:130px;">
                    <svg width="32" height="38" viewBox="0 0 100 120" fill="none">
                        <path d="M50 10C35 10 25 22 23 35H12C8 35 5 38 5 42V105C5 110 9 115 15 115H85C91 115 95 110 95 105V42C95 38 92 35 88 35H77C75 22 65 10 50 10ZM50 20C60 20 67 27 68 35H32C33 27 40 20 50 20Z" fill="${logoColor}"/>
                        <path d="M52 50C44 50 40 54 40 59C40 69 63 68 63 78C63 83 58 86 51 86C43 86 38 82 38 77H30C30 87 39 94 51 94C61 94 71 89 71 78C71 67 48 67 48 58C48 55 52 53 58 53C64 53 68 56 69 60H77C76 52 68 47 57 47L52 50Z" fill="#FFFFFF"/>
                    </svg>
                    <span style="font-size:22px;font-weight:bold;color:${logoColor};letter-spacing:-0.5px;font-family:Arial,sans-serif;">Shopee</span>
                </div>
                <div style="flex:1;text-align:center;padding:0 10px;">
                    <h1 style="margin:0;font-size:19px;font-weight:bold;color:#000000;text-transform:uppercase;white-space:nowrap;letter-spacing:0.5px;font-family:'Times New Roman',Times,serif;">PHIẾU GIAO NHẬN HÀNG TRẢ</h1>
                    <div style="font-size:13px;margin-top:3px;font-style:italic;color:#000000;font-family:'Times New Roman',Times,serif;">Ngày: ${escapeHtml(dateVal)}</div>
                </div>
                <div style="min-width:170px;text-align:right;font-size:13px;line-height:1.5;color:#000000;font-family:'Times New Roman',Times,serif;white-space:nowrap;">
                    <div>Đơn vị vận chuyển: <strong style="color:#000000;">${escapeHtml(finalCarrier)}</strong></div>
                    <div>Người nhận: <strong style="color:#000000;">${escapeHtml(receiverVal)}</strong></div>
                </div>
            </div>

            <table style="width:100%;border-collapse:collapse;margin-top:8px;font-size:13px;font-family:'Times New Roman',Times,serif;color:#000000;">
                <thead>
                    <tr style="background:${headerBg};">
                        <th style="border:1px solid #000;padding:6px 10px;width:42%;text-align:center;font-weight:bold;color:#000000;">LM Tracking</th>
                        <th style="border:1px solid #000;padding:6px 10px;width:14%;text-align:center;font-weight:bold;color:#000000;">WHS</th>
                        <th style="border:1px solid #000;padding:6px 10px;width:12%;text-align:center;font-weight:bold;color:#000000;">Số lượng</th>
                        <th style="border:1px solid #000;padding:6px 10px;width:14%;text-align:center;font-weight:bold;color:#000000;">Status</th>
                        <th style="border:1px solid #000;padding:6px 10px;width:18%;text-align:center;font-weight:bold;color:#000000;">Note</th>
                    </tr>
                </thead>
                <tbody>
                    ${rowsHtml}
                    <tr style="background:${headerBg};font-weight:bold;">
                        <td colspan="2" style="border:1px solid #000;padding:6px 10px;text-align:right;font-weight:bold;color:#000000;">Tổng cộng:</td>
                        <td style="border:1px solid #000;padding:6px 10px;text-align:center;font-weight:bold;color:#000000;">${list.length}</td>
                        <td style="border:1px solid #000;padding:6px 10px;"></td>
                        <td style="border:1px solid #000;padding:6px 10px;"></td>
                    </tr>
                </tbody>
            </table>

            <div style="margin-top:35px;display:flex;justify-content:space-between;text-align:center;page-break-inside:avoid;font-family:'Times New Roman',Times,serif;color:#000000;">
                <div style="width:45%;">
                    <div style="font-weight:bold;font-size:14px;color:#000000;">Bên bàn giao</div>
                    <div style="font-style:italic;font-size:12px;margin-top:4px;color:#000000;">( Ký và ghi rõ họ tên)</div>
                    <div style="height:70px;"></div>
                </div>
                <div style="width:45%;">
                    <div style="font-weight:bold;font-size:14px;color:#000000;">Bên nhận</div>
                    <div style="font-style:italic;font-size:12px;margin-top:4px;color:#000000;">( Ký và ghi rõ họ tên)</div>
                    <div style="height:70px;"></div>
                </div>
            </div>
        `;

        paperSheet.innerHTML = paperHtml;
    }
    // ── XỬ LÝ UPLOAD DATA & TEMPLATE CHO TAB ARRIVING ─────────────────────────
    function openArrUploadModal() {
        modalArrUpload.style.display = 'flex';
        const current3pl = getActiveCarrier();
        arrUpload3pl.value = current3pl === 'ALL' ? 'AUTO' : current3pl;
        arrUploadQuality.value = getActiveQuality();
        arrUploadTextarea.value = '';
        updateArrUploadCount();
        arrUploadTextarea.focus();
    }

    function closeArrUploadModal() {
        modalArrUpload.style.display = 'none';
    }

    function updateArrUploadCount() {
        const raw = arrUploadTextarea.value;
        const lines = raw.split(/\r?\n/).map(l => l.trim().toUpperCase()).filter(l => l.length >= 6);
        arrUploadCount.textContent = `${lines.length} mã vận đơn hợp lệ`;
    }

    async function downloadArrTemplate() {
        await ensureXLSX();
        if (window.XLSX) {
            const data = [
                ['LM Tracking', 'Order Status', 'Return 3PL'],
                ['SPXVN06574900944A', 'Good', 'SPX'],
                ['SPXVN06487520038A', 'Good', 'SPX'],
                ['GHN0123456789A', 'Good', 'GHN']
            ];
            const ws = window.XLSX.utils.aoa_to_sheet(data);
            ws['!cols'] = [{ wch: 28 }, { wch: 15 }, { wch: 15 }];
            const wb = window.XLSX.utils.book_new();
            window.XLSX.utils.book_append_sheet(wb, ws, 'Mau_Don_Arrive');
            window.XLSX.writeFile(wb, 'Template_Arrive_Orders.xlsx');
            logMsg('📥 [TEMPLATE] Đã tải file mẫu Template_Arrive_Orders.xlsx!', 'ok');
        } else {
            let csv = '\uFEFFLM Tracking,Order Status,Return 3PL\nSPXVN06574900944A,Good,SPX\nSPXVN06487520038A,Good,SPX\n';
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = 'Template_Arrive_Orders.csv';
            link.click();
        }
    }

    async function handleArrFileSelected(e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        await ensureXLSX();
        if (!window.XLSX) {
            afdToast('Không thể đọc file Excel (SheetJS chưa sẵn sàng). Vui lòng dán trực tiếp mã đơn vào ô bên dưới!', 'err', 'Lỗi thư viện Excel');
            return;
        }

        const reader = new FileReader();
        reader.onload = function(evt) {
            try {
                const data = new Uint8Array(evt.target.result);
                const wb = window.XLSX.read(data, { type: 'array' });
                const firstSheetName = wb.SheetNames[0];
                const ws = wb.Sheets[firstSheetName];
                const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1 });

                let extractedCodes = [];
                rows.forEach(r => {
                    if (!r || r.length === 0) return;
                    for (let c = 0; c < r.length; c++) {
                        const val = String(r[c] || '').trim().toUpperCase();
                        if (val && val.length >= 6 && val !== 'LM TRACKING' && val !== 'TRACKING' && val !== 'MÃ VẬN ĐƠN') {
                            extractedCodes.push(val);
                            break;
                        }
                    }
                });

                if (extractedCodes.length > 0) {
                    arrUploadTextarea.value = extractedCodes.join('\n');
                    updateArrUploadCount();
                    logMsg(`📂 [EXCEL] Đã đọc được ${extractedCodes.length} mã đơn từ file ${file.name}!`, 'ok');
                    afdToast(`Đã đọc được ${extractedCodes.length} mã đơn từ file "${file.name}".`, 'ok', 'Đọc file thành công');
                } else {
                    afdToast('Không tìm thấy mã đơn hợp lệ nào trong file vừa chọn!', 'warn', 'File không có mã đơn');
                }
            } catch (err) {
                afdToast(`Lỗi khi đọc file Excel: ${err.message}`, 'err', 'Lỗi đọc file');
            }
        };
        reader.readAsArrayBuffer(file);
        e.target.value = '';
    }

    function executeArrUpload() {
        const raw = arrUploadTextarea.value;
        const codes = raw.split(/\r?\n/).map(l => l.trim().toUpperCase()).filter(l => l.length >= 6);
        if (codes.length === 0) {
            afdToast('Vui lòng dán ít nhất 1 mã vận đơn hợp lệ vào ô nội dung!', 'warn', 'Thiếu mã vận đơn');
            arrUploadTextarea.focus();
            return;
        }

        const chosen3pl = arrUpload3pl.value;
        const chosenQuality = arrUploadQuality.value;
        let addedCount = 0;
        let dupCount = 0;

        codes.forEach(code => {
            if (arrList.some(x => x.tracking === code)) {
                dupCount++;
                return;
            }

            let carrier = chosen3pl === 'AUTO' ? detectCarrier(code) : chosen3pl;
            const row = {
                stt: arrList.length + 1,
                tracking: code,
                carrier,
                wh: getActiveWh(),
                quality: chosenQuality,
                time: new Date().toTimeString().split(' ')[0],
                status: 'Chờ Arrive',
                wmsResult: '(Chờ Run)'
            };
            arrList.unshift(row);
            addedCount++;
        });

        // Set mode to batch so user can just click Run Arriving WMS
        if (arrMode) arrMode.value = 'batch';
        renderArriveTable();
        closeArrUploadModal();

        speakVoice('Có');
        logMsg(`🚀 [UPLOAD DATA] Đã nạp thành công ${addedCount} đơn vào danh sách! (Bỏ qua ${dupCount} mã trùng). Sẵn sàng bấm Run Arriving WMS!`, 'ok');
        afdToast(`Đã nạp ${addedCount} đơn vào danh sách (bỏ qua ${dupCount} mã trùng). Bấm Run Arriving WMS để chạy!`, 'ok', 'Upload Data hoàn tất');
    }

    function openPrintModal() {
        if (arrList.length === 0) {
            afdToast('Chưa có đơn hàng nào được quét để in phiếu!', 'warn', 'Danh sách trống');
            return;
        }

        modalPrint.style.display = 'flex';
        printDateInput.value = formatPrintDate(new Date());
        printReceiverInput.value = 'Warehouse VND';

        const currentFilter = getActiveCarrier();
        printCarrierSel.value = currentFilter === 'ALL' ? 'AUTO' : currentFilter;

        renderPaperSheet();
    }

    function closePrintModal() {
        if (modalPrint) modalPrint.style.display = 'none';
    }

    function executePrintDirect() {
        if (!paperSheet) return;
        const sheetContent = paperSheet.innerHTML;
        const isColor = !printColorMode || printColorMode.value === 'color';
        const monoCss = isColor ? '' : `
        * {
            color: #000000 !important;
            border-color: #000000 !important;
        }`;
        const fullHtml = `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title></title>
    <style>
        @page {
            size: A4 portrait;
            margin: 10mm 15mm;
        }
        * {
            box-sizing: border-box;
        }
        ${monoCss}
        body {
            margin: 0;
            padding: 0;
            font-family: "Times New Roman", Times, serif;
            background: #ffffff;
            color: #000000;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
        }
        table { page-break-inside: auto; border-collapse: collapse; }
        tr { page-break-inside: avoid; page-break-after: auto; }
        th, td { border: 1px solid #000000; }
    </style>
</head>
<body>
    ${sheetContent}
</body>
</html>`;

        let printWin = null;
        try {
            printWin = window.open('', '_blank', 'width=850,height=900');
        } catch (e) {}

        if (printWin && !printWin.closed) {
            printWin.document.open();
            printWin.document.write(fullHtml);
            printWin.document.close();
            printWin.focus();
            setTimeout(() => {
                printWin.print();
            }, 350);
        } else {
            let pFrame = document.getElementById('afd-print-iframe');
            if (!pFrame) {
                pFrame = document.createElement('iframe');
                pFrame.id = 'afd-print-iframe';
                pFrame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:none;visibility:hidden;';
                document.body.appendChild(pFrame);
            }
            const doc = pFrame.contentWindow || pFrame.contentDocument.document || pFrame.contentDocument;
            doc.document.open();
            doc.document.write(fullHtml);
            doc.document.close();
            setTimeout(() => {
                pFrame.contentWindow.focus();
                pFrame.contentWindow.print();
            }, 350);
        }
    }

    // Attach Event Listeners
    const top3pl = document.getElementById('afd-top-3pl');
    if (top3pl) {
        top3pl.addEventListener('change', () => {
            renderArriveTable();
        });
    }

    if (arrFilterCarrier) {
        arrFilterCarrier.addEventListener('change', () => {
            renderArriveTable();
        });
    }

    // Click Stat Pills to Filter Carrier
    const statItemTotal = document.getElementById('afd-arr-stat-total');
    if (statItemTotal) {
        const box = statItemTotal.closest('.afd-stat-item') || statItemTotal.parentElement;
        if (box) {
            box.style.cursor = 'pointer';
            box.title = 'Bấm để hiển thị tất cả ĐVVC';
            box.addEventListener('click', () => {
                setActiveCarrier('ALL');
                renderArriveTable();
                logMsg('🔍 Đang hiển thị: Tất cả ĐVVC');
            });
        }
    }

    const statItemSpx = document.getElementById('afd-arr-stat-spx');
    if (statItemSpx) {
        const box = statItemSpx.closest('.afd-stat-item') || statItemSpx.parentElement;
        if (box) {
            box.style.cursor = 'pointer';
            box.title = 'Bấm để lọc chỉ đơn SPX';
            box.addEventListener('click', () => {
                setActiveCarrier('SPX');
                renderArriveTable();
                logMsg('🔍 Đang lọc: Chỉ đơn SPX');
            });
        }
    }

    const statItemGhn = document.getElementById('afd-arr-stat-ghn');
    if (statItemGhn) {
        const box = statItemGhn.closest('.afd-stat-item') || statItemGhn.parentElement;
        if (box) {
            box.style.cursor = 'pointer';
            box.title = 'Bấm để lọc chỉ đơn GHN';
            box.addEventListener('click', () => {
                setActiveCarrier('GHN');
                renderArriveTable();
                logMsg('🔍 Đang lọc: Chỉ đơn GHN');
            });
        }
    }

    const statItemWh = document.getElementById('afd-arr-stat-wh');
    if (statItemWh) {
        const box = statItemWh.closest('.afd-stat-item') || statItemWh.parentElement;
        if (box) {
            box.style.cursor = 'pointer';
            box.title = 'Bấm để lọc chỉ đơn WH (Khác)';
            box.addEventListener('click', () => {
                setActiveCarrier('WH');
                renderArriveTable();
                logMsg('🔍 Đang lọc: Chỉ đơn WH (Khác)');
            });
        }
    }

    if (arrBtnPrint) {
        if (arrBtnPrint) arrBtnPrint.addEventListener('click', openPrintModal);
    }

    if (btnClosePrintModal) btnClosePrintModal.addEventListener('click', closePrintModal);
    if (btnCancelPrintModal) btnCancelPrintModal.addEventListener('click', closePrintModal);

    if (printCarrierSel) printCarrierSel.addEventListener('change', renderPaperSheet);
    if (printColorMode) printColorMode.addEventListener('change', renderPaperSheet);
    if (printReceiverInput) printReceiverInput.addEventListener('input', renderPaperSheet);
    if (printDateInput) printDateInput.addEventListener('input', renderPaperSheet);

    if (btnDoPrint) btnDoPrint.addEventListener('click', executePrintDirect);
    if (btnDoExcel) {
        if (btnDoExcel) btnDoExcel.addEventListener('click', () => {
            exportArriveDeliverySheet(printCarrierSel.value, printReceiverInput.value, printDateInput.value);
        });
    }

    // Upload Data Modal Events
    if (arrBtnUpload) arrBtnUpload.addEventListener('click', openArrUploadModal);
    if (btnCloseArrUpload) btnCloseArrUpload.addEventListener('click', closeArrUploadModal);
    if (btnCancelArrUpload) btnCancelArrUpload.addEventListener('click', closeArrUploadModal);
    if (btnArrDownloadTemplate) btnArrDownloadTemplate.addEventListener('click', downloadArrTemplate);
    if (arrFileInput) arrFileInput.addEventListener('change', handleArrFileSelected);
    if (arrUploadTextarea) arrUploadTextarea.addEventListener('input', updateArrUploadCount);
    if (btnDoArrUpload) btnDoArrUpload.addEventListener('click', executeArrUpload);

    // ── 10. PHÂN HỆ 2: QC → JUDGING → MASS RECEIVE (CHUẨN FDv2) ───────────────
    const qcBoxId = document.getElementById('afd-qc-box-id');
    const qcWhCode = document.getElementById('afd-qc-wh-code');
    const qcBtnGetApi = document.getElementById('afd-qc-btn-get-api');
    const btnConnectLearner = document.getElementById('afd-top-btn-connect-learner');
    const btnFinishLearner = document.getElementById('afd-top-btn-finish-learner');
    const btnSyncLive = document.getElementById('afd-qc-btn-sync-live');
    const qcFileInput = document.getElementById('afd-qc-file-input');
    const qcBtnClear = document.getElementById('afd-qc-btn-clear');
    const qcAutoQty = document.getElementById('afd-qc-auto-qty');
    const qcBtnFillOrder = document.getElementById('afd-qc-btn-fill-order');
    const qcAlertBar = document.getElementById('afd-qc-alert-bar');
    const qcCtxMenu = document.getElementById('afd-qc-ctx-menu');
    const qcScanInput = document.getElementById('afd-qc-scan-input');
    const qcBtnManualScan = document.getElementById('afd-qc-btn-manual-scan');
    const qcBtnStart = document.getElementById('afd-qc-btn-start');
    const qcBtnStop = document.getElementById('afd-qc-btn-stop');
    const qcBtnExport = document.getElementById('afd-qc-btn-export');
    const qcTbody = document.getElementById('afd-qc-tbody');
    const qcProgFill = document.getElementById('afd-qc-prog-fill');
    const qcProgPct = document.getElementById('afd-qc-prog-pct');
    const qcProgLbl = document.getElementById('afd-qc-prog-lbl');
    const qcRefBadge = document.getElementById('afd-qc-ref-badge');
    const lblBlockCount = document.getElementById('afd-block-count');
    const inputInlineBlock = document.getElementById('afd-input-inline-block');
    const containerBlockChips = document.getElementById('afd-blocklist-chips');
    const btnOpenBlockModal = document.getElementById('afd-btn-open-block-modal');

    // Khởi tạo trạng thái Auto QC (mặc định OFF giống FDv2)
    if (qcAutoQty) {
        qcAutoQty.checked = localStorage.getItem('autofd_auto_qc_qty') === '1';
        qcAutoQty.addEventListener('change', () => {
            try { localStorage.setItem('autofd_auto_qc_qty', qcAutoQty.checked ? '1' : '0'); } catch (e) {}
            const modeText = qcAutoQty.checked
                ? 'BẬT (Quét mã đơn sẽ tự động nhận đủ số lượng)'
                : 'TẮT (Kiểm đếm từng SKU qua máy quét)';
            logMsg(`⚡ [CHẾ ĐỘ AUTO QC] Đã chuyển sang: ${modeText}`, 'info');
            showQcAlert(`⚡ Chế độ tự động nhận đủ SL khi quét đơn: ${modeText}`, qcAutoQty.checked ? 'warn' : 'info');
        });
    }

    if (qcWhCode) {
        qcWhCode.value = getWarehouseCode();
        qcWhCode.addEventListener('change', async () => {
            const targetWh = qcWhCode.value || 'VNDL';
            await switchWarehouse(targetWh);
            logMsg(`🏢 [KHO QC] Đã chuyển kho làm việc Tab 2 sang: ${targetWh}`, 'info');
        });
    }

    let lastPreviewImgUrl = '';
    let lastPreviewSkuLabel = '';

    function updateQcImagePreview(imgUrl, skuLabel = '') {
        const imgEl = document.getElementById('afd-qc-sku-img');
        const phEl = document.getElementById('afd-qc-img-placeholder');
        if (!imgEl) return;
        if (imgUrl && String(imgUrl).trim().startsWith('http')) {
            lastPreviewImgUrl = String(imgUrl).trim();
            if (skuLabel) lastPreviewSkuLabel = skuLabel;
            imgEl.src = lastPreviewImgUrl;
            imgEl.style.display = 'block';
            if (phEl) phEl.style.display = 'none';
        } else {
            lastPreviewImgUrl = '';
            lastPreviewSkuLabel = '';
            imgEl.src = '';
            imgEl.style.display = 'none';
            if (phEl) phEl.style.display = 'block';
        }
    }

    window.__afdOpenLargeSkuImg = function() {
        if (!lastPreviewImgUrl) return;
        const modal = document.getElementById('afd-modal-img-zoom');
        const zoomImg = document.getElementById('afd-zoom-sku-img');
        const zoomLbl = document.getElementById('afd-zoom-sku-label');
        if (modal && zoomImg) {
            zoomImg.src = lastPreviewImgUrl;
            if (zoomLbl) zoomLbl.textContent = lastPreviewSkuLabel ? `SKU: ${lastPreviewSkuLabel}` : '';
            modal.style.display = 'flex';
        }
    };
    const btnCloseImgZoom = document.getElementById('afd-btn-close-img-zoom');
    if (btnCloseImgZoom) {
        btnCloseImgZoom.addEventListener('click', () => {
            const modal = document.getElementById('afd-modal-img-zoom');
            if (modal) modal.style.display = 'none';
        });
    }

    function showQcAlert(text, type = 'info') {
        try { if (typeof showHudNotifBar === 'function') showHudNotifBar(text, type); } catch (e) {}
        if (!qcAlertBar) return;
        if (!text) {
            qcAlertBar.style.display = 'none';
            qcAlertBar.textContent = '';
            return;
        }
        const isLight = hud.classList.contains('afd-theme-light');
        qcAlertBar.style.display = 'block';
        qcAlertBar.textContent = text;
        if (type === 'err') {
            qcAlertBar.style.background = isLight ? '#fef2f2' : 'rgba(239, 68, 68, 0.16)';
            qcAlertBar.style.border = isLight ? '1px solid #fca5a5' : '1px solid rgba(239, 68, 68, 0.45)';
            qcAlertBar.style.color = isLight ? '#991b1b' : '#fca5a5';
        } else if (type === 'warn') {
            qcAlertBar.style.background = isLight ? '#fffbeb' : 'rgba(245, 158, 11, 0.14)';
            qcAlertBar.style.border = isLight ? '1px solid #fcd34d' : '1px solid rgba(245, 158, 11, 0.42)';
            qcAlertBar.style.color = isLight ? '#92400e' : '#fde68a';
        } else if (type === 'ok') {
            qcAlertBar.style.background = isLight ? '#ecfdf5' : 'rgba(16, 185, 129, 0.14)';
            qcAlertBar.style.border = isLight ? '1px solid #6ee7b7' : '1px solid rgba(16, 185, 129, 0.42)';
            qcAlertBar.style.color = isLight ? '#065f46' : '#6ee7b7';
        } else {
            qcAlertBar.style.background = isLight ? '#f0f9ff' : 'rgba(56, 189, 248, 0.12)';
            qcAlertBar.style.border = isLight ? '1px solid #7dd3fc' : '1px solid rgba(56, 189, 248, 0.38)';
            qcAlertBar.style.color = isLight ? '#075985' : '#7dd3fc';
        }
    }

    function renderBlockChips() {
        if (!containerBlockChips) return;
        const count = skuBlockSet.size;
        if (lblBlockCount) lblBlockCount.textContent = count;

        if (count === 0) {
            containerBlockChips.innerHTML = '<span style="color:#64748b; font-size:10.5px; font-style:italic;">Chưa có SKU chặn</span>';
            return;
        }

        let html = '';
        Array.from(skuBlockSet).forEach(sku => {
            const safeSku = escapeHtml(sku);
            html += `<span class="afd-block-chip" title="SKU đang bị chặn: ${safeSku}">` +
                `<span>${safeSku}</span>` +
                `<button type="button" class="afd-block-chip-del" data-sku="${safeSku}" onclick="window.__afdRemoveBlockSku(this.getAttribute('data-sku'))" title="Bỏ chặn SKU ${safeSku}">✕</button>` +
            `</span>`;
        });
        containerBlockChips.innerHTML = html;
    }

    window.__afdRemoveBlockSku = function(sku) {
        if (!sku) return;
        skuBlockSet.delete(sku);
        saveSkuBlock(Array.from(skuBlockSet));
        renderBlockChips();
        renderQcTable();
        logMsg(`⛔ [BLOCKLIST] Đã bỏ chặn SKU: ${sku}`, 'info');
    };

    if (inputInlineBlock) {
        if (inputInlineBlock) inputInlineBlock.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                const val = inputInlineBlock.value.trim().toUpperCase();
                if (!val) return;
                inputInlineBlock.value = '';
                if (!skuBlockSet.has(val)) {
                    skuBlockSet.add(val);
                    saveSkuBlock(Array.from(skuBlockSet));
                    renderBlockChips();
                    renderQcTable();
                    logMsg(`⛔ [BLOCKLIST] Đã thêm SKU ${val} vào danh sách chặn!`, 'warn');
                    playBeepWarning();
                } else {
                    logMsg(`ℹ️ [BLOCKLIST] SKU ${val} đã có sẵn trong danh sách chặn.`, 'info');
                }
            }
        });
    }

    if (btnOpenBlockModal) {
        if (btnOpenBlockModal) btnOpenBlockModal.addEventListener('click', () => {
            txtBlock.value = Array.from(skuBlockSet).join('\n');
            updateBlockModalCount();
            modalBlock.style.display = 'flex';
            txtBlock.focus();
        });
    }

    renderBlockChips();

    // Global In-Transit Reference Memory (chia sẻ giữa các Lô giống FDv2) + Batch Store
    const globalRefStore = {
        referenceOrders: {},
        aliasToTracking: {},
        upcMap: {},
        upcMultiMap: {},
        totalOrders: 0,
        totalSkus: 0
    };

    let activeBatch = 1;
    function createEmptyBatch(batchNum) {
        return {
            batchNum,
            referenceOrders: globalRefStore.referenceOrders,
            aliasToTracking: globalRefStore.aliasToTracking,
            referenceTotalOrders: globalRefStore.totalOrders,
            referenceTotalSkus: globalRefStore.totalSkus,
            upcMap: globalRefStore.upcMap,
            upcMultiMap: globalRefStore.upcMultiMap,
            rows: [],
            currentTracking: '',
            scannedTrackings: new Set(),
            errorTrackings: new Set(),
            isRunning: false,
            isStopped: false,
            boxId: '',
            whCode: 'VNDL'
        };
    }

    const batchStore = {
        1: createEmptyBatch(1)
    };

    function getCurrentBatch() {
        if (!batchStore[activeBatch]) {
            batchStore[activeBatch] = createEmptyBatch(activeBatch);
        }
        const b = batchStore[activeBatch];
        b.referenceOrders = globalRefStore.referenceOrders;
        b.aliasToTracking = globalRefStore.aliasToTracking;
        b.referenceTotalOrders = globalRefStore.totalOrders;
        b.referenceTotalSkus = globalRefStore.totalSkus;
        return b;
    }

    // SKU Block Management Modal
    const modalBlock = document.getElementById('afd-modal-blocklist');
    const txtBlock = document.getElementById('afd-blocklist-textarea');
    const lblBlockModalCount = document.getElementById('afd-blocklist-count-badge');
    const btnCloseBlockModal = document.getElementById('afd-btn-close-block-modal');
    const btnCancelBlockModal = document.getElementById('afd-btn-cancel-blocklist');
    const btnSaveBlockModal = document.getElementById('afd-btn-save-blocklist');
    const btnClearBlockModal = document.getElementById('afd-btn-clear-blocklist');

    function parseSkusFromText(text) {
        if (!text) return [];
        return text.split(/[\r\n,\t;]+/)
            .map(s => s.trim().toUpperCase())
            .filter(Boolean);
    }

    function updateBlockModalCount() {
        const list = parseSkusFromText(txtBlock.value);
        const unique = Array.from(new Set(list));
        lblBlockModalCount.textContent = `${unique.length} SKU hợp lệ`;
    }

    if (txtBlock) txtBlock.addEventListener('paste', () => {
        setTimeout(() => {
            const list = parseSkusFromText(txtBlock.value);
            const unique = Array.from(new Set(list));
            txtBlock.value = unique.join('\n');
            updateBlockModalCount();
        }, 50);
    });
    if (txtBlock) txtBlock.addEventListener('input', updateBlockModalCount);

    const btnSkuBlock = document.getElementById('afd-btn-sku-block');
    if (btnSkuBlock) {
        btnSkuBlock.addEventListener('click', () => {
            txtBlock.value = Array.from(skuBlockSet).join('\n');
            updateBlockModalCount();
            modalBlock.style.display = 'flex';
            txtBlock.focus();
        });
    }

    function closeBlockModal() {
        modalBlock.style.display = 'none';
    }

    if (btnCloseBlockModal) btnCloseBlockModal.addEventListener('click', closeBlockModal);
    if (btnCancelBlockModal) btnCancelBlockModal.addEventListener('click', closeBlockModal);

    if (btnClearBlockModal) btnClearBlockModal.addEventListener('click', async () => {
        const ok = await afdConfirm({
            title: 'Xóa sạch SKU Blocklist?',
            description: 'Bạn có chắc muốn xóa toàn bộ danh sách SKU đang bị chặn không?',
            confirmText: 'Xóa hết',
            cancelText: 'Hủy',
            variant: 'destructive'
        });
        if (ok) {
            txtBlock.value = '';
            updateBlockModalCount();
            txtBlock.focus();
            afdToast('Đã xóa danh sách trong ô soạn thảo. Nhấn Lưu Blocklist để áp dụng.', 'info', 'SKU Blocklist');
        }
    });

    if (btnSaveBlockModal) btnSaveBlockModal.addEventListener('click', () => {
        const list = parseSkusFromText(txtBlock.value);
        const unique = Array.from(new Set(list));
        skuBlockSet = new Set(unique);
        saveSkuBlock(unique);
        lblBlockCount.textContent = skuBlockSet.size;
        renderBlockChips();
        renderQcTable();
        closeBlockModal();
        logMsg(`⛔ [BLOCKLIST] Đã lưu ${skuBlockSet.size} SKU vào danh sách chặn.`, 'ok');
        afdToast(`Đã lưu ${skuBlockSet.size} mã SKU vào danh sách chặn (Blocklist).`, 'ok', 'Đã lưu Blocklist');
    });

    // Batch Navigation Buttons (Giống FDv2: Lô 1 (N), + Thêm Lô, ✕ Xóa Lô)
    const batchNavContainer = document.getElementById('afd-batch-nav-container');
    const btnAddBatch = document.getElementById('afd-batch-btn-add');
    const btnDelBatch = document.getElementById('afd-batch-btn-del');

    function updateBatchPillsUI() {
        if (!batchNavContainer) return;
        batchNavContainer.querySelectorAll('.afd-batch-pill').forEach(btn => {
            const bNum = parseInt(btn.dataset.batch, 10);
            const bObj = batchStore[bNum];
            const ordCount = bObj ? bObj.scannedTrackings.size : 0;
            if (bObj && bObj.isRunning) {
                btn.textContent = `Lô ${bNum} (${ordCount}) ⚡`;
                btn.classList.add('running');
            } else {
                btn.textContent = `Lô ${bNum} (${ordCount})`;
                btn.classList.remove('running');
            }
            btn.classList.toggle('active', bNum === activeBatch);
        });
    }

    if (btnAddBatch) btnAddBatch.addEventListener('click', () => {
        const existingNums = Object.keys(batchStore).map(k => parseInt(k, 10)).filter(n => !isNaN(n));
        const newBatchNum = existingNums.length > 0 ? (Math.max(...existingNums) + 1) : 1;
        batchStore[newBatchNum] = createEmptyBatch(newBatchNum);

        const btn = document.createElement('button');
        btn.className = 'afd-batch-pill';
        btn.dataset.batch = newBatchNum;
        btn.textContent = `Lô ${newBatchNum} (0)`;
        btn.onclick = () => switchBatch(newBatchNum);
        batchNavContainer.insertBefore(btn, btnAddBatch);
        switchBatch(newBatchNum);
        logMsg(`➕ [LÔ MỚI] Đã tạo Lô ${newBatchNum}`, 'ok');
    });

    async function deleteBatchByNum(targetNum) {
        const keys = Object.keys(batchStore).map(k => parseInt(k, 10));
        const bObj = batchStore[targetNum];
        if (!bObj) return;

        if (keys.length <= 1) {
            if (bObj.rows.length > 0) {
                const ok = await afdConfirm({
                    title: `Làm sạch Lô ${targetNum}?`,
                    description: `Lô ${targetNum} đang có ${bObj.scannedTrackings.size} đơn hàng. Bạn có muốn xóa sạch dữ liệu của Lô ${targetNum} không?`,
                    confirmText: 'Làm sạch Lô',
                    cancelText: 'Hủy',
                    variant: 'destructive'
                });
                if (!ok) return;
            }
            bObj.rows.length = 0;
            bObj.scannedTrackings.clear();
            bObj.errorTrackings.clear();
            bObj.currentTracking = '';
            updateBatchPillsUI();
            renderQcTable();
            logMsg(`🗑️ [LÔ ${targetNum}] Đã làm sạch dữ liệu Lô ${targetNum}.`);
            afdToast(`Đã làm sạch dữ liệu Lô ${targetNum}.`, 'info', `Lô ${targetNum}`);
            return;
        }

        if (bObj.rows.length > 0) {
            const ok = await afdConfirm({
                title: `Đóng Lô ${targetNum}?`,
                description: `Bạn có chắc muốn xóa và đóng Lô ${targetNum} (${bObj.scannedTrackings.size} đơn)?`,
                confirmText: 'Đóng Lô',
                cancelText: 'Hủy',
                variant: 'destructive'
            });
            if (!ok) return;
        }

        delete batchStore[targetNum];
        const pill = batchNavContainer.querySelector(`.afd-batch-pill[data-batch="${targetNum}"]`);
        if (pill) pill.remove();

        const remainKeys = Object.keys(batchStore).map(k => parseInt(k, 10)).sort((a, b) => a - b);
        activeBatch = remainKeys[remainKeys.length - 1];
        updateBatchPillsUI();
        renderQcTable();
        logMsg(`🗑️ [XÓA LÔ] Đã đóng Lô ${targetNum}, chuyển sang Lô ${activeBatch}.`);
        afdToast(`Đã đóng Lô ${targetNum}, chuyển sang Lô ${activeBatch}.`, 'info', 'Quản lý Lô');
    }

    if (btnDelBatch) {
        if (btnDelBatch) btnDelBatch.addEventListener('click', () => deleteBatchByNum(activeBatch));
    }

    function switchBatch(num) {
        const prevB = getCurrentBatch();
        if (prevB && qcBoxId) {
            prevB.boxId = qcBoxId.value.trim();
            prevB.isBoxLocked = qcBoxId.readOnly;
        }
        activeBatch = num;
        const b = getCurrentBatch();
        const qcScanInput = document.getElementById('afd-qc-scan-input');
        const qcBtnStart = document.getElementById('afd-qc-btn-start');
        const qcBtnStop = document.getElementById('afd-qc-btn-stop');
        if (qcBoxId) {
            qcBoxId.value = b.boxId || qcBoxId.value || 'rib00123';
            if (b.isBoxLocked) {
                qcBoxId.readOnly = true;
                qcBoxId.style.background = '#f8fafc';
                qcBoxId.style.borderColor = '#10b981';
                if (btnLockBox) {
                    btnLockBox.innerHTML = '🔒 Đã khóa';
                    btnLockBox.style.background = '#059669';
                    btnLockBox.style.borderColor = '#047857';
                    btnLockBox.style.color = '#ffffff';
                }
            } else {
                qcBoxId.readOnly = false;
                qcBoxId.style.background = '';
                qcBoxId.style.borderColor = '';
                if (btnLockBox) {
                    btnLockBox.innerHTML = '🔓 Khóa';
                    btnLockBox.style.background = '#f1f5f9';
                    btnLockBox.style.borderColor = '#cbd5e1';
                    btnLockBox.style.color = '#334155';
                }
            }
        }
        if (b.isRunning) {
            if (qcScanInput) {
                qcScanInput.disabled = true;
                qcScanInput.placeholder = `[Lô ${num} đang chạy WMS, vui lòng đợi hoặc chuyển Lô khác]`;
            }
            if (qcBtnStart) qcBtnStart.disabled = true;
            if (qcBtnStop) qcBtnStop.disabled = false;
        } else {
            if (qcScanInput) {
                qcScanInput.disabled = false;
                qcScanInput.placeholder = 'Bắn Mã Vận Đơn hộp ➔ Quét SKU từng món...';
            }
            if (qcBtnStart) qcBtnStart.disabled = false;
            if (qcBtnStop) qcBtnStop.disabled = true;
        }
        updateBatchPillsUI();
        renderQcTable();
        logMsg(`🔄 Chuyển sang Lô ${num}`);
    }

    batchNavContainer.querySelectorAll('.afd-batch-pill').forEach(btn => {
        btn.onclick = () => switchBatch(parseInt(btn.dataset.batch, 10));
    });

    // ── NẠP DỮ LIỆU ĐỐI CHIẾU: SMART PARSER CHUẨN FDv2 (_parse_file) ──────────
    function parseInTransitRows(rows, sourceName = 'File') {
        if (!rows || rows.length < 2) {
            afdToast('Dữ liệu In-Transit không có dòng dữ liệu hợp lệ!', 'err', 'Dữ liệu trống');
            return 0;
        }

        // Bước 1: Tự động dò dòng Header trong 7 dòng đầu tiên (giống FDv2 _parse_file)
        const headerKeys = ['tracking', 'sku', 'asn', 'order', 'vận đơn', 'mã đơn', 'số lượng', 'qty'];
        let headerRowIdx = 0;
        for (let rIdx = 0; rIdx < Math.min(7, rows.length); rIdx++) {
            const rowStr = (rows[rIdx] || []).map(v => cleanCodeStr(v).toLowerCase()).join(' ');
            const hits = headerKeys.filter(k => rowStr.includes(k)).length;
            if (hits >= 2) {
                headerRowIdx = rIdx;
                break;
            }
        }

        const rawHeaders = (rows[headerRowIdx] || []).map(h => cleanCodeStr(h).toLowerCase());
        const findCol = (keywords, excludeKeywords = []) => {
            for (const kw of keywords) {
                for (let c = 0; c < rawHeaders.length; c++) {
                    const h = rawHeaders[c] || '';
                    if (excludeKeywords.some(ex => h.includes(ex))) continue;
                    if (h.includes(kw)) return c;
                }
            }
            return -1;
        };

        let colTracking = findCol([
            'lm tracking', 'tracking_number', 'tracking number', 'tracking no',
            'tracking_no', 'return tracking', 'forward tracking', 'tracking',
            'mã vận đơn', 'vận đơn', 'ma van don', 'mã đơn', 'waybill', 'awb', 'sheet_id'
        ]);
        const colOrderSn = findCol(['order sn', 'order_sn', 'order id', 'order_id', 'ordersn', 'mã đơn hàng']);
        const colReturnSn = findCol(['return sn', 'return_sn', 'return id', 'return_id']);
        const colAsn = findCol(['return asn', 'asn_id', 'inbound_id', 'asn']);

        let colSku = findCol([
            'item_id_model_id', 'sku_id', 'sku id', 'skuid', 'item_sku', 'model_sku',
            'product_sku', 'variation_sku', 'mtsku', 'mã sku', 'ma sku', 'sku'
        ], ['name', 'tên', 'status', 'quality', 'type', 'loại', 'business']);

        const priceExclude = [
            'price', 'amount', 'cost', 'value', 'fee', 'money', 'total_price',
            'unit_price', 'giá', 'tiền', 'vnd', 'usd', 'cước', 'weight', 'khối lượng'
        ];
        let colQty = findCol([
            'return_qty', 'return qty', 'return quantity', 'expected_qty', 'expected qty',
            'expect_qty', 'expect qty', 'order_qty', 'order qty', 'item_qty', 'item qty',
            'sku_qty', 'sku qty', 'số lượng trả', 'so luong tra', 'sl trả', 'số lượng',
            'so luong', 'qty', 'quantity', 'sl'
        ], priceExclude);

        let colName = findCol([
            'sku_name', 'sku name', 'item_name', 'item name', 'product_name', 'product name',
            'tên sản phẩm', 'ten san pham', 'tên hàng', 'ten hang', 'tên hàng hóa', 'tên sku',
            'ten sku', 'name', 'tên'
        ], priceExclude);

        // Nếu không tìm thấy qua tên cột và bảng có >= 35 cột (file In-Transit gốc WMS)
        const firstDataRow = rows[headerRowIdx + 1] || [];
        if (colTracking < 0 && firstDataRow.length >= 35) colTracking = 15;
        if (colSku < 0 && firstDataRow.length >= 35) colSku = 32;
        if (colQty < 0 && firstDataRow.length >= 35) colQty = 41;

        // Tự động quét nội dung tìm cột có định dạng item_id_model_id (^\d{6,}_\d{6,}$) giống FDv2
        const skuRegex = /^\d{6,}_\d{6,}$/;
        if (colSku < 0) {
            for (let c = 0; c < firstDataRow.length; c++) {
                let matchCount = 0;
                for (let r = headerRowIdx + 1; r < Math.min(headerRowIdx + 25, rows.length); r++) {
                    const cellVal = cleanCodeStr((rows[r] || [])[c]);
                    if (skuRegex.test(cellVal)) matchCount++;
                }
                if (matchCount >= 1) {
                    colSku = c;
                    break;
                }
            }
        }

        if (colTracking < 0) colTracking = 0;
        if (colSku < 0) colSku = Math.min(1, firstDataRow.length - 1);
        if (colQty < 0 && firstDataRow.length >= 3) colQty = 2;

        // Cột UPC (upc_barcode, upc_barcode1..5, hoặc cột 38,39,40)
        const upcCols = [];
        rawHeaders.forEach((h, idx) => {
            if (h.includes('upc') || h.includes('barcode')) upcCols.push(idx);
        });
        if (upcCols.length === 0 && firstDataRow.length >= 41) {
            upcCols.push(38, 39, 40);
        }

        globalRefStore.referenceOrders = {};
        globalRefStore.aliasToTracking = {};
        globalRefStore.upcMap = {};
        globalRefStore.upcMultiMap = {};

        // Hỗ trợ ffill (ô gộp / merged cells trong Excel cho Tracking / OrderSN / ReturnSN / ASN) giống FDv2
        let lastTracking = '';
        let lastOrderSn = '';
        let lastReturnSn = '';
        let lastAsn = '';

        for (let rIdx = headerRowIdx + 1; rIdx < rows.length; rIdx++) {
            const row = rows[rIdx];
            if (!row || row.length === 0) continue;

            let rawSku = cleanCodeStr(row[colSku]);
            if (!rawSku || rawSku.toUpperCase() === 'SKU' || rawSku.toUpperCase() === 'SKU ID') continue;

            let trk = cleanCodeStr(row[colTracking]).toUpperCase();
            let osn = colOrderSn >= 0 ? cleanCodeStr(row[colOrderSn]).toUpperCase() : '';
            let rsn = colReturnSn >= 0 ? cleanCodeStr(row[colReturnSn]).toUpperCase() : '';
            let asn = colAsn >= 0 ? cleanCodeStr(row[colAsn]).toUpperCase() : (row.length >= 35 ? cleanCodeStr(row[0]).toUpperCase() : '');

            if (trk) {
                lastTracking = trk;
                lastOrderSn = osn;
                lastReturnSn = rsn;
                lastAsn = asn;
            } else {
                // Ô Tracking bị trống do gộp ô (Merged Cell) -> kế thừa dòng trên
                trk = lastTracking;
                if (!osn) osn = lastOrderSn;
                if (!rsn) rsn = lastReturnSn;
                if (!asn) asn = lastAsn;
            }

            const primaryKey = trk || osn || rsn || asn;
            if (!primaryKey) continue;

            // Lấy tên sản phẩm nếu có
            let skuName = (colName >= 0 && row[colName] !== undefined && row[colName] !== null) ? String(row[colName]).trim() : '';

            // Parse số lượng chuẩn xác (tuyệt đối không lấy cột giá tiền > 10000)
            let returnQty = 1;
            if (colQty >= 0 && row[colQty] !== undefined && row[colQty] !== null && row[colQty] !== '') {
                const rawQ = String(row[colQty]).trim().replace(/,/g, '');
                const parsedQ = parseFloat(rawQ);
                if (!isNaN(parsedQ) && parsedQ > 0 && parsedQ < 10000) {
                    returnQty = Math.round(parsedQ);
                }
            }

            // Thu thập mã vạch UPC
            const rowUpcs = [];
            upcCols.forEach(c => {
                if (c < row.length && row[c] !== undefined && row[c] !== null) {
                    String(row[c]).split(/[,;]+/).forEach(part => {
                        const upc = cleanCodeStr(part).toUpperCase();
                        if (upc) {
                            rowUpcs.push(upc);
                            globalRefStore.upcMap[upc] = rawSku;
                            if (!globalRefStore.upcMultiMap[upc]) globalRefStore.upcMultiMap[upc] = new Set();
                            globalRefStore.upcMultiMap[upc].add(rawSku);
                        }
                    });
                }
            });

            const validAsn = (asn && asn.startsWith('RI')) ? asn : '';
            if (!globalRefStore.referenceOrders[primaryKey]) {
                globalRefStore.referenceOrders[primaryKey] = {
                    asn: validAsn,
                    orderSn: osn,
                    returnSn: rsn,
                    items: []
                };
            } else if (validAsn && !globalRefStore.referenceOrders[primaryKey].asn) {
                globalRefStore.referenceOrders[primaryKey].asn = validAsn;
            }

            // Cộng dồn số lượng cho cùng (Tracking, SKU) giống hệt FDv2 (Nghiêm cấm ghi đè làm mất số lượng!)
            const existingItem = globalRefStore.referenceOrders[primaryKey].items.find(
                x => x.sku.toUpperCase() === rawSku.toUpperCase()
            );
            if (existingItem) {
                existingItem.returnQty += returnQty;
                rowUpcs.forEach(u => {
                    if (!existingItem.upcs.includes(u)) existingItem.upcs.push(u);
                });
            } else {
                globalRefStore.referenceOrders[primaryKey].items.push({
                    sku: rawSku,
                    sku_name: skuName,
                    returnQty,
                    upcs: rowUpcs
                });
            }

            // Đăng ký alias_map để quét bất kỳ mã nào (Tracking / OrderSN / ReturnSN / ASN) đều ra đơn
            [primaryKey, trk, osn, rsn, validAsn].forEach(codeKey => {
                if (codeKey) globalRefStore.aliasToTracking[codeKey.toUpperCase()] = primaryKey;
            });
        }

        globalRefStore.totalOrders = Object.keys(globalRefStore.referenceOrders).length;
        let recalcSkus = 0;
        Object.values(globalRefStore.referenceOrders).forEach(ord => {
            (ord.items || []).forEach(it => { recalcSkus += (Number(it.returnQty) || 0); });
        });
        globalRefStore.totalSkus = recalcSkus;

        getCurrentBatch();
        renderQcTable();
        logMsg(`✅ [IN-TRANSIT] Đã nạp ${globalRefStore.totalOrders} đơn (Tổng SL: ${globalRefStore.totalSkus} món) từ [${sourceName}]. Sẵn sàng quét đơn & SKU!`, 'ok');
        showQcAlert(`📂 Đã nạp dữ liệu đối chiếu: ${globalRefStore.totalOrders} đơn (${globalRefStore.totalSkus} món) từ ${sourceName}`, 'ok');
        return globalRefStore.totalOrders;
    }

    // Nút 📁 Nạp File Excel/CSV In-Transit từ máy tính (Giống FDv2)
    if (qcFileInput) {
        if (qcFileInput) qcFileInput.addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            try {
                logMsg(`📂 [NẠP FILE] Đang đọc file "${file.name}"...`);
                await ensureXLSX();
                const arrayBuffer = await file.arrayBuffer();
                if (window.XLSX) {
                    const wb = window.XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' });
                    const firstSheet = wb.Sheets[wb.SheetNames[0]];
                    const rows = window.XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
                    parseInTransitRows(rows, file.name);
                } else {
                    // Fallback gọi API backend /api/parse_in_transit
                    const fd = new FormData();
                    fd.append('file', file);
                    const resp = await fetch(`${OPS_HOST}/autofd/api/parse_in_transit`, { method: 'POST', body: fd });
                    const res = await resp.json();
                    if (res.success && res.orders) {
                        globalRefStore.referenceOrders = {};
                        globalRefStore.aliasToTracking = {};
                        let totalSkus = 0;
                        Object.entries(res.orders).forEach(([trk, items]) => {
                            const key = trk.toUpperCase();
                            globalRefStore.referenceOrders[key] = {
                                asn: '',
                                items: items.map(it => {
                                    const q = Number(it.expected_qty || it.returnQty || 1);
                                    totalSkus += q;
                                    return { sku: it.sku, returnQty: q, upcs: [] };
                                })
                            };
                            globalRefStore.aliasToTracking[key] = key;
                        });
                        if (res.alias_map) {
                            Object.entries(res.alias_map).forEach(([k, v]) => {
                                globalRefStore.aliasToTracking[k.toUpperCase()] = v.toUpperCase();
                            });
                        }
                        globalRefStore.totalOrders = Object.keys(globalRefStore.referenceOrders).length;
                        globalRefStore.totalSkus = totalSkus;
                        renderQcTable();
                        logMsg(`✅ [NẠP FILE] Đã nạp ${globalRefStore.totalOrders} đơn (${totalSkus} món) từ ${file.name}!`, 'ok');
                    }
                }
            } catch (err) {
                logMsg(`❌ [NẠP FILE LỖI] Không thể đọc file ${file.name}: ${err.message}`, 'err');
                afdToast(`Lỗi nạp file ${file.name}: ${err.message}`, 'err', 'Lỗi nạp file');
            } finally {
                qcFileInput.value = '';
            }
        });
    }

    // Nút ⚡ Get API Data từ Shopee WMS Report Center trực tiếp (1-Click)
    if (qcBtnGetApi) qcBtnGetApi.addEventListener('click', async () => {
        if (isWmsRunning) {
            afdToast('Tiến trình WMS đang chạy! Vui lòng chờ hoàn tất.', 'warn', 'Đang xử lý WMS');
            return;
        }

        const confirmGet = await afdConfirm({
            title: 'Xuất & Nạp In-Transit từ WMS Report Center',
            description:
                'Hệ thống sẽ tự động:\n' +
                '1. Gửi lệnh tạo báo cáo In-Transit (30 ngày gần nhất) lên WMS.\n' +
                '2. Chờ hệ thống kết xuất file Excel.\n' +
                '3. Tải và nạp thẳng vào bộ nhớ đối chiếu.\n\n' +
                'Bạn có muốn tiếp tục không?',
            confirmText: '⚡ Xuất & Nạp ngay',
            cancelText: 'Hủy',
            variant: 'primary'
        });
        if (!confirmGet) return;

        const oldText = qcBtnGetApi.innerHTML;
        qcBtnGetApi.disabled = true;
        qcBtnGetApi.innerHTML = `<span>⏳</span> Đang xuất...`;
        logMsg(`⚡ [WMS API] Đang gửi yêu cầu tạo tác vụ xuất In-Transit lên WMS Report Center...`);

        try {
            await ensureXLSX();

            const nowSec = Math.floor(Date.now() / 1000);
            const fromSec = nowSec - (30 * 86400);
            const extraDataObj = {
                timeRange: 3,
                module: 11,
                taskType: 201,
                sku_quality_type_list: [-1],
                task_status_list: [0, 13, 1, 9, 6],
                business_type_list: [-1],
                cb_flag_list: [-1],
                sku_business_type_list: [-1],
                inbound_type_list: [-1],
                date_reference: 1,
                after_cancel_checking_tag: -1,
                is_resell_failed: -1,
                is_resell: -1,
                time_from: fromSec,
                time_to: nowSec
            };

            const createPayload = {
                export_module: 11,
                task_type: 201,
                extra_data: JSON.stringify(extraDataObj)
            };

            const csrf = getCsrfToken();
            const headers = {
                'Content-Type': 'application/json;charset=UTF-8',
                'Accept': 'application/json, text/plain, */*'
            };
            if (csrf) headers['x-csrftoken'] = csrf;

            const createResp = await fetch('/api/apps/returninboundexport/create_export_task', {
                method: 'POST',
                headers: headers,
                body: JSON.stringify(createPayload)
            });

            const createRes = await createResp.json();
            if (createRes.code !== 0 && createRes.retcode !== 0) {
                throw new Error(createRes.message || createRes.msg || 'WMS từ chối lệnh xuất báo cáo');
            }

            logMsg(`⏳ [WMS API] Tác vụ đã được WMS tiếp nhận. Đang chờ hệ thống kết xuất file Excel...`);

            let downloadLink = '';
            let attempts = 0;
            const maxAttempts = 15;

            while (attempts < maxAttempts) {
                await new Promise(r => setTimeout(r, 2000));
                attempts++;
                qcBtnGetApi.innerHTML = `<span>⏳</span> (${attempts}/${maxAttempts})...`;

                try {
                    const searchResp = await fetch('/api/v2/apps/basic/reportcenter/search_export_task?is_myself=1&pageno=1&count=20');
                    const searchRes = await searchResp.json();
                    const taskList = searchRes?.data?.list || [];

                    const matchedTask = taskList.find(t => (t.task_type === 201 || t.export_module === 11 || t.task_name?.includes('Inbound') || t.task_name?.includes('RI') || t.task_name?.includes('Order')));
                    if (matchedTask) {
                        if (matchedTask.task_status === 2 && matchedTask.download_link) {
                            downloadLink = matchedTask.download_link;
                            logMsg(`✅ [WMS API] WMS đã xuất file thành công: ${matchedTask.file_name || 'Báo cáo In-Transit'}!`, 'ok');
                            break;
                        } else if (matchedTask.task_status === 3) {
                            throw new Error(`Tác vụ xuất file bị WMS báo thất bại (Status: 3)`);
                        }
                    }
                } catch (pollErr) {
                    logMsg(`⚠️ [WMS API] Đang thăm dò tác vụ: ${pollErr.message}`, 'warn');
                }
            }

            if (!downloadLink) {
                throw new Error('Quá thời gian chờ (30s) mà WMS chưa hoàn tất xuất file. Vui lòng thử lại hoặc dùng nút "📁 Nạp File".');
            }

            qcBtnGetApi.innerHTML = `<span>⏳</span> Đang nạp...`;
            const fileResp = await fetch(downloadLink);
            const arrayBuffer = await fileResp.arrayBuffer();

            const workbook = window.XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' });
            const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
            const rows = window.XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });

            parseInTransitRows(rows, 'WMS Report Center API');
            afdToast(`Đã nạp ${globalRefStore.totalOrders} đơn (${globalRefStore.totalSkus} món) từ WMS Report Center!`, 'ok', 'Nạp API thành công');
        } catch (err) {
            logMsg(`❌ [WMS API] Lỗi lấy dữ liệu từ WMS: ${err.message}`, 'err');
            afdToast(`Lỗi lấy dữ liệu từ WMS: ${err.message}. Bạn có thể nạp file Excel thủ công bằng nút "Nạp File".`, 'err', 'Lỗi WMS Report Center', 6500);
        } finally {
            qcBtnGetApi.disabled = false;
            qcBtnGetApi.innerHTML = oldText;
        }
    });

    // ── LOGIC QUÉT MÃ ĐƠN & QUÉT SKU ĐỐI CHIẾU CHUẨN FDv2 ──────────────────────
    function _orderHasMissing(bData, tracking) {
        if (!tracking) return false;
        const rows = bData.rows.filter(r => r.tracking === tracking);
        let hasMissing = false;
        for (const r of rows) {
            if (typeof r.returnQty === 'number' && r.receiveQty < r.returnQty) {
                hasMissing = true;
                r.checkStatus = `⚠️ Thiếu (${r.receiveQty}/${r.returnQty})`;
                r.isGhost = false;
            }
        }
        return hasMissing;
    }

    function recalcTrackingErrorState(bData, tracking) {
        if (!tracking) return;
        const tRows = bData.rows.filter(r => r.tracking === tracking);
        if (tRows.length === 0) {
            bData.errorTrackings.delete(tracking);
            return;
        }
        const hasErrOrMissing = tRows.some(r =>
            r.isBlocked ||
            r.checkStatus.includes('Lỗi') ||
            r.checkStatus.includes('SKU lạ') ||
            r.checkStatus.includes('Chưa Arrive') ||
            (typeof r.returnQty === 'number' && r.receiveQty !== r.returnQty)
        );
        if (hasErrOrMissing) {
            bData.errorTrackings.add(tracking);
        } else {
            bData.errorTrackings.delete(tracking);
        }
    }

    // Nút ✓ Nhận đủ đơn này (giống FDv2 _fill_current_order_full)
    function fillOrderFull(trackingTarget = '') {
        const bData = getCurrentBatch();
        const trk = trackingTarget || bData.currentTracking;
        if (!trk) {
            afdToast('Chưa có đơn hàng nào đang được chọn!', 'warn', 'Chưa chọn đơn');
            return;
        }
        const orderRows = bData.rows.filter(r => r.tracking === trk && typeof r.returnQty === 'number' && r.returnQty > 0);
        if (orderRows.length === 0) {
            afdToast(`Đơn ${trk} không có dòng SKU hợp lệ để nhận đủ!`, 'warn', 'Không thể nhận đủ');
            return;
        }
        let filledCount = 0;
        orderRows.forEach(r => {
            if (!r.isBlocked) {
                r.receiveQty = r.returnQty;
                r.isGhost = false;
                r.checkStatus = 'Đủ ✓';
                filledCount++;
            }
        });
        recalcTrackingErrorState(bData, trk);
        syncOrderToHistory(trk);
        renderQcTable();
        speakVoice('Đủ');
        logMsg(`✅ [NHẬN ĐỦ ĐƠN] Đã điền đủ số lượng cho ${filledCount} SKU của đơn ${trk}!`, 'ok');
        showQcAlert(`✅ Đơn ${trk}: Đã điền nhận đủ số lượng cho ${filledCount} SKU.`, 'ok');
        afdToast(`Đã điền nhận đủ số lượng cho ${filledCount} SKU của đơn ${trk}.`, 'ok', 'Nhận đủ đơn', 2800);
        qcScanInput.focus();
    }

    if (qcBtnFillOrder) {
        qcBtnFillOrder.addEventListener('click', () => fillOrderFull());
    }

    async function handleQcScan(code) {
        const rawVal = cleanCodeStr(code).toUpperCase();
        if (!rawVal) return;
        qcScanInput.value = '';

        const bData = getCurrentBatch();
        const aliasMap = bData.aliasToTracking || {};
        const resolvedTrackingFromAlias = aliasMap[rawVal] || '';

        // PHÂN LOẠI: Là Mã Đơn (Tracking / Alias) hay Mã SKU / Barcode?
        let isTracking = Boolean(resolvedTrackingFromAlias) || (rawVal in bData.referenceOrders) || isTrackingCode(rawVal);

        // Chuẩn Desktop App tab_qc.py:881-886:
        // Nếu đang mở 1 đơn hàng (currentTracking) và mã vừa quét khớp với bất kỳ SKU/UPC nào của đơn đó -> Ưu tiên quét SKU!
        if (bData.currentTracking) {
            const curRows = bData.rows.filter(r => r.tracking === bData.currentTracking && typeof r.returnQty === 'number' && r.returnQty > 0);
            const isMatchCurr = curRows.some(r => {
                const sUp = String(r.sku || '').toUpperCase();
                const upcs = Array.isArray(r.upcs) ? r.upcs.map(u => String(u).toUpperCase()) : [];
                return sUp === rawVal || upcs.includes(rawVal) || sUp.endsWith('_' + rawVal) || sUp.startsWith(rawVal + '_');
            });
            if (isMatchCurr) {
                isTracking = false;
            }
        }

        if (isTracking) {
            const val = resolvedTrackingFromAlias || rawVal;

            // 1. Kiểm tra nếu đơn hiện tại chưa quét đủ món hoặc đang có đơn lỗi trong Lô (giống FDv2)
            if (bData.currentTracking && bData.currentTracking !== val) {
                if (_orderHasMissing(bData, bData.currentTracking)) {
                    bData.errorTrackings.add(bData.currentTracking);
                }
            }

            if (bData.errorTrackings.size > 0 && !bData.scannedTrackings.has(val)) {
                const errList = Array.from(bData.errorTrackings).join(', ');
                playBeepWarning();
                const proceed = await afdConfirm({
                    title: `Cảnh báo đơn chưa đủ / đang lỗi (Lô ${activeBatch})`,
                    description:
                        `Đơn đang thiếu hoặc lỗi: ${errList}\n\n` +
                        `• Bấm "Quay lại kiểm tra" để kiểm tra lại hoặc bấm "✓ Nhận đủ đơn này".\n` +
                        `• Bấm "Tiếp tục quét" nếu bạn xác nhận đơn đó thiếu hàng thật (ShortageReturn).`,
                    confirmText: 'Tiếp tục quét đơn mới',
                    cancelText: 'Quay lại kiểm tra',
                    variant: 'warning'
                });
                if (!proceed) {
                    renderQcTable();
                    qcScanInput.focus();
                    return;
                }
            }

            // 2. Kiểm tra trùng đơn đã quét trong bảng hiện tại
            if (bData.scannedTrackings.has(val) || bData.rows.some(r => r.tracking === val)) {
                logMsg(`⚠️ MÃ TRÙNG! Đơn ${val} đã có trong danh sách Lô ${activeBatch}.`, 'warn');
                showQcAlert(`⚠️ Đơn ${val} đã có sẵn trong Lô ${activeBatch}!`, 'warn');
                playBeepWarning();
                bData.currentTracking = val;
                renderQcTable();
                qcScanInput.focus();
                return;
            }

            // Đánh dấu ngay đơn đang được quét (lock) để chống gọi trùng từ các event nền (Interceptor / Learner)
            bData.scannedTrackings.add(val);
            bData.currentTracking = val;
            window.__afdScanningTracking = val;

            // 3. Kiểm tra kho làm việc và chống quét nhầm kho (VNDL vs VNDB) giống FDv2
            const selectedWh = (qcWhCode ? qcWhCode.value : getWarehouseCode() || 'VNDL').toUpperCase();
            await switchWarehouse(selectedWh);

            const refEntry = bData.referenceOrders[val] || null;
            let orderAsn = (refEntry && refEntry.asn) ? refEntry.asn : '';
            let wmsItems = [];
            let isNotArrivedYet = false;

            try {
                logMsg(`⏳ [WMS ĐỌC ĐƠN] Đang tra cứu mã ASN & danh sách SKU của đơn ${val} tại kho ${selectedWh}...`);
                showQcAlert(`⏳ Đang tra cứu đơn ${val} trên WMS (${selectedWh})...`, 'info');

                let orderInfo = await resolveOrderInfo(val, orderAsn);
                if (orderInfo && orderInfo.notArrivedYet) {
                    isNotArrivedYet = true;
                }

                // Kiểm tra sai kho tự động: Tiền tố ASN hoặc API WMS
                let actualWh = '';
                const asnForWhCheck = orderInfo.asn || orderInfo.unarrivedAsn || rawVal;
                if (asnForWhCheck.includes('RIVNDB') && selectedWh === 'VNDL') actualWh = 'VNDB';
                else if (asnForWhCheck.includes('RIVNDL') && selectedWh === 'VNDB') actualWh = 'VNDL';

                if (!actualWh && (!orderInfo.asn && (!orderInfo.skus || orderInfo.skus.length === 0))) {
                    actualWh = await detectOrderWarehouse(val, selectedWh);
                }

                if (actualWh && actualWh !== selectedWh) {
                    await switchWarehouse(selectedWh);
                    playBeepWarning();
                    speakVoice(`Lỗi, đơn kho ${actualWh}`);
                    const wrongWhMsg = `❌ [LỖI SAI KHO] Đơn ${val} thuộc kho [${actualWh}], nhưng bạn đang chọn kho [${selectedWh}]! -> Đã từ chối nhận đơn!`;
                    logMsg(wrongWhMsg, 'err');
                    showQcAlert(wrongWhMsg, 'err');
                    afdToast(`${wrongWhMsg} Vui lòng chuyển sang kho ${actualWh} hoặc bỏ riêng đơn này ra!`, 'err', 'Cảnh báo lệch kho WMS', 6500);
                    bData.scannedTrackings.delete(val);
                    window.__afdScanningTracking = null;
                    qcScanInput.focus();
                    return;
                }

                orderAsn = orderInfo.asn || orderAsn || '';
                const orderId = orderInfo.orderId || '';

                if (isNotArrivedYet && !orderAsn) {
                    logMsg(`  ⚠️ [CHƯA ARRIVE] Đơn ${val} (ASN: ${orderInfo.unarrivedAsn || 'WMS'}) đang ở cổng Arriving — CHƯA ARRIVE trên WMS!`, 'warn');
                } else if (orderAsn) {
                    logMsg(`  → Tìm thấy ASN: ${orderAsn}${orderId ? ' (Order: ' + orderId + ')' : ''}`);
                }

                // Tra cứu danh sách SKU vật lý, Receivable Qty và mã vạch UPC chính xác từ WMS (chuẩn FDv2)
                if (!isNotArrivedYet && orderAsn) {
                    wmsItems = await fetchWmsOrderSkus(val, orderAsn, orderId, orderInfo.skus, orderInfo.qcTaskId || '');
                }
            } catch (errApi) {
                logMsg(`⚠️ [WMS LỖI] Lỗi kết nối tra cứu đơn trực tiếp: ${errApi.message}`, 'warn');
            }

            bData.currentTracking = val;
            bData.scannedTrackings.add(val);

            // ƯU TIÊN 2 (DỰ PHÒNG): Dùng dữ liệu từ File In-Transit / Get API nếu WMS chưa trả về
            if (wmsItems.length === 0 && refEntry) {
                const expectedItems = Array.isArray(refEntry) ? refEntry : (refEntry.items || []);
                expectedItems.forEach(it => {
                    if (it && it.sku) {
                        wmsItems.push({
                            sku: String(it.sku).trim(),
                            sku_name: it.sku_name || it.name || '',
                            returnQty: Number(it.returnQty || 1),
                            upcs: Array.isArray(it.upcs) ? it.upcs : []
                        });
                    }
                });
                if (wmsItems.length > 0) {
                    logMsg(`📂 [DỰ PHÒNG] Đã lấy ${wmsItems.length} SKU của đơn ${val} từ bộ nhớ đối chiếu In-Transit.`, 'info');
                }
            } else if (wmsItems.length > 0 && refEntry) {
                // Nếu cả WMS và File đều có: lấy max số lượng để chống sót số lượng combo (giống FDv2)
                const refItems = Array.isArray(refEntry) ? refEntry : (refEntry.items || []);
                wmsItems.forEach(wIt => {
                    const matchedRef = refItems.find(rIt => String(rIt.sku || '').toUpperCase() === String(wIt.sku || '').toUpperCase());
                    if (matchedRef && Number(matchedRef.returnQty) > Number(wIt.returnQty)) {
                        wIt.returnQty = Number(matchedRef.returnQty);
                    }
                });
            }

            // ƯU TIÊN 3: Gọi backend WMS API Client (/api/fetch_order_skus) nếu chưa tìm thấy SKU
            if (wmsItems.length === 0) {
                try {
                    const rFetch = await fetch(`/api/fetch_order_skus?tracking=${encodeURIComponent(val)}&wh_code=${encodeURIComponent(selectedWh)}`);
                    const dFetch = await rFetch.json();
                    if (dFetch.status === 'ok' && Array.isArray(dFetch.items) && dFetch.items.length > 0) {
                        orderAsn = dFetch.asn || orderAsn;
                        wmsItems = dFetch.items;
                        logMsg(`🌐 [BACKEND FETCH] Đã tìm thấy ${wmsItems.length} SKU của đơn ${val} từ WMS API Backend!`, 'ok');
                    }
                } catch (eFetch) {}
            }

            // Fallback khi bật chế độ Fake API (Demo)
            if (wmsItems.length === 0) {
                const fakeApiChk = document.getElementById('afd-top-fake-api');
                if (fakeApiChk && fakeApiChk.checked) {
                    orderAsn = orderAsn || `RI${selectedWh}00012345`;
                    wmsItems.push({
                        sku: "41719877008_253916948277",
                        sku_name: "Áo Thun Shopee Ops Test (Size L - Đen)",
                        returnQty: 1,
                        upcs: ["8934868175223", "41719877008_253916948277"],
                        image: "https://cf.shopee.vn/file/vn-11134207-7r98o-lm6t2s8jvxr6fa"
                    });
                    logMsg(`🧪 [DEMO API] Tự động nạp SKU mẫu đơn ${val}: 41719877008_253916948277 (Barcode: 8934868175223)`, 'ok');
                }
            }

            const isAutoFill = qcAutoQty && qcAutoQty.checked;

            // Xóa mọi dòng cũ của tracking này trong bData.rows trước khi nạp mới (chống tuyệt đối việc nhảy 2 dòng!)
            bData.rows = bData.rows.filter(r => r.tracking !== val);

            // Hợp nhất các item trùng SKU (nếu WMS API trả về nhiều dòng cho cùng 1 SKU)
            const skuAggMap = new Map();
            wmsItems.forEach(item => {
                const sKey = String(item.sku || '').trim().toUpperCase();
                if (!sKey) return;
                if (skuAggMap.has(sKey)) {
                    const ex = skuAggMap.get(sKey);
                    ex.returnQty = (Number(ex.returnQty) || 0) + (Number(item.returnQty) || 1);
                    if (!ex.image && (item.image || item.image_url)) {
                        ex.image = item.image || item.image_url;
                    }
                    if (Array.isArray(item.upcs)) {
                        ex.upcs = Array.from(new Set([...(ex.upcs || []), ...item.upcs]));
                    }
                } else {
                    skuAggMap.set(sKey, {
                        ...item,
                        sku: item.sku,
                        sku_name: item.sku_name || '',
                        returnQty: Number(item.returnQty) || 1,
                        upcs: Array.isArray(item.upcs) ? item.upcs : []
                    });
                }
            });
            const dedupedItems = Array.from(skuAggMap.values());

            if (dedupedItems.length > 0) {
                if (dedupedItems[0].image) {
                    updateQcImagePreview(dedupedItems[0].image, dedupedItems[0].sku);
                }
                let totalExpectedPieces = 0;
                let hasBlockedInOrder = false;

                dedupedItems.forEach(item => {
                    const expQty = Number(item.returnQty) || 1;
                    totalExpectedPieces += expQty;
                    const isBlocked = skuBlockSet.has(item.sku) || skuBlockSet.has(String(item.sku || '').toUpperCase());
                    if (isBlocked) hasBlockedInOrder = true;

                    const recvQty = (!isBlocked && isAutoFill) ? expQty : 0;
                    const statusText = isBlocked
                        ? '⛔ BLOCK'
                        : (isAutoFill ? 'Đủ ✓' : `0/${expQty}`);

                    bData.rows.push({
                        stt: bData.rows.length + 1,
                        tracking: val,
                        asn: orderAsn,
                        sku: item.sku,
                        sku_name: item.sku_name || '',
                        returnQty: expQty,
                        receiveQty: recvQty,
                        upcs: Array.isArray(item.upcs) ? item.upcs : [],
                        image: item.image || item.image_url || '',
                        isGhost: !isAutoFill,
                        checkStatus: statusText,
                        wmsResult: '',
                        isBlocked
                    });
                });

                if (hasBlockedInOrder) {
                    bData.errorTrackings.add(val);
                    playBeepWarning();
                    showQcAlert(`⛔ CẢNH BÁO: Đơn ${val} có chứa SKU nằm trong danh sách BLOCKLIST!`, 'err');
                } else if (isAutoFill) {
                    speakVoice('Đủ');
                    showQcAlert(`⚡ [Auto QC] Đơn ${val}: Đã tự động nhận đủ ${dedupedItems.length} SKU (${totalExpectedPieces} món).`, 'ok');
                } else {
                    speakVoice('Có');
                    const isCombo = dedupedItems.length > 1 || totalExpectedPieces > 1;
                    showQcAlert(
                        `🎯 Đơn ${val} (ASN: ${orderAsn || 'WMS'}): Cần kiểm ${dedupedItems.length} mã SKU — Tổng ${totalExpectedPieces} món.${isCombo ? ' 📦 ĐƠN NHIỀU MÓN / COMBO!' : ''}`,
                        isCombo ? 'warn' : 'info'
                    );
                }

                logMsg(`🎯 [ĐƠN WMS] ${val} (ASN: ${orderAsn || 'WMS'}) ➔ Tải thành công ${dedupedItems.length} SKU (Tổng cần trả: ${totalExpectedPieces} món).`, 'ok');
            } else {
                const noDataSkuText = isNotArrivedYet ? '— (Đơn CHƯA ARRIVE trên WMS) —' : '— Chưa có data trên WMS —';
                const noDataStatusText = isNotArrivedYet ? '⚠️ Chưa Arrive' : 'Không có data ⚠️';
                bData.rows.push({
                    stt: bData.rows.length + 1,
                    tracking: val,
                    asn: orderAsn,
                    sku: noDataSkuText,
                    sku_name: '',
                    returnQty: 0,
                    receiveQty: 0,
                    upcs: [],
                    image: '',
                    isGhost: false,
                    checkStatus: noDataStatusText,
                    wmsResult: '',
                    isBlocked: false
                });
                bData.errorTrackings.add(val);
                playBeepWarning();
                if (isNotArrivedYet) {
                    speakVoice('Chưa arrive');
                    showQcAlert(`⚠️ Đơn ${val} CHƯA ARRIVE trên hệ thống WMS! Vui lòng Arrive đơn trước hoặc nạp file In-Transit.`, 'err');
                    logMsg(`⚠️ [ĐƠN CHƯA ARRIVE] Đơn ${val} chưa được Arrive trên WMS!`, 'warn');
                } else {
                    speakVoice('Không có data');
                    showQcAlert(`[!] Đơn ${val} chưa có trong data In-Transit hoặc chưa Arrive trên WMS.`, 'warn');
                    logMsg(`⚠️ [ĐƠN] Đơn ${val} chưa có data trên WMS!`, 'warn');
                }
            }

            syncOrderToHistory(val);
            updateBatchPillsUI();
            renderQcTable();
            qcScanInput.focus();
            window.__afdScanningTracking = null;

        } else {
            // ──────────────── B. QUÉT MÃ SKU / BARCODE TRÊN SẢN PHẨM ────────────────
            const val = rawVal;
            if (!bData.currentTracking) {
                logMsg('⚠️ Chưa có mã đơn! Vui lòng bắn mã vận đơn (Tracking) trước khi quét SKU.', 'warn');
                showQcAlert('⚠️ Vui lòng bắn mã vận đơn (Tracking) trước khi quét SKU!', 'warn');
                playBeepWarning();
                return;
            }

            const orderRows = bData.rows.filter(r => r.tracking === bData.currentTracking && typeof r.returnQty === 'number' && r.returnQty > 0);
            const orderSkus = orderRows.map(r => r.sku);
            let mappedSku = '';

            // Bước 1: Khớp trực tiếp theo SKU ID, hậu tố Model ID, hoặc danh sách UPC riêng của từng dòng trong đơn hiện tại (giống FDv2)
            let directOrderRow = orderRows.find(r =>
                String(r.sku || '').toUpperCase() === val ||
                (Array.isArray(r.upcs) && r.upcs.includes(val))
            );
            if (!directOrderRow) {
                // Nếu quét phần hậu tố sau dấu '_' (model_id) hoặc tiền tố (item_id) và chỉ khớp duy nhất 1 SKU trong đơn
                const suffixMatches = orderRows.filter(r => {
                    const sUp = String(r.sku || '').toUpperCase();
                    return sUp.endsWith('_' + val) || sUp.startsWith(val + '_');
                });
                if (suffixMatches.length === 1) {
                    directOrderRow = suffixMatches[0];
                }
            }

            if (directOrderRow) {
                mappedSku = directOrderRow.sku;
                if (String(directOrderRow.sku || '').toUpperCase() !== val) {
                    logMsg(`  🔗 [BARCODE/UPC] Mã ${val} ➔ SKU ${mappedSku}`, 'ok');
                }
            }

            // Bước 2: Tra bảng ánh xạ UPC của Batch (ưu tiên SKU nằm trong đơn hiện tại)
            if (!mappedSku) {
                if (bData.upcMultiMap && bData.upcMultiMap[val]) {
                    const candidates = Array.from(bData.upcMultiMap[val]);
                    const inCurOrder = candidates.find(cand => orderRows.some(r => String(r.sku || '').toUpperCase() === String(cand).toUpperCase()));
                    if (inCurOrder) mappedSku = inCurOrder;
                }
                if (!mappedSku && bData.upcMap[val]) {
                    const cand = bData.upcMap[val];
                    if (orderRows.some(r => String(r.sku || '').toUpperCase() === String(cand).toUpperCase())) {
                        mappedSku = cand;
                    }
                }
            }

            // Bước 3: Mã vạch chưa có trong bộ nhớ đơn hiện tại -> hỏi trực tiếp WMS đa tầng (riqc/scan_sku_id + get_qc_sku_info + judge/scan_sku_id) giống FDv2 resolve_sku_by_barcode
            if (!mappedSku) {
                const curRowWithAsn = bData.rows.find(r => r.tracking === bData.currentTracking && r.asn);
                const resolved = await resolveUpcViaWms(val, curRowWithAsn ? curRowWithAsn.asn : '', orderSkus);
                if (resolved) {
                    mappedSku = resolved;
                    const matchedRowForUpc = orderRows.find(r => String(r.sku || '').toUpperCase() === resolved.toUpperCase());
                    if (matchedRowForUpc) {
                        if (!Array.isArray(matchedRowForUpc.upcs)) matchedRowForUpc.upcs = [];
                        if (!matchedRowForUpc.upcs.includes(val)) matchedRowForUpc.upcs.push(val);
                    }
                    logMsg(`  🔗 [UPC WMS] Mã vạch ${val} ➔ SKU ${resolved}`, 'ok');
                } else if (orderRows.length === 1 && orderRows[0].receiveQty < orderRows[0].returnQty) {
                    // Fallback thông minh từ FDv2: Nếu đơn chỉ có đúng 1 SKU và mã quét là barcode hợp lệ -> hỏi WMS hoặc khớp
                    mappedSku = val;
                } else if (bData.upcMap[val]) {
                    mappedSku = bData.upcMap[val];
                } else {
                    mappedSku = val;
                }
            }

            // 1. Kiểm tra SKU Block
            if (skuBlockSet.has(mappedSku) || skuBlockSet.has(String(mappedSku || '').toUpperCase())) {
                playBeepWarning();
                logMsg(`⛔ [BLOCK CẢNH BÁO] SKU ${mappedSku} bị chặn! Không mass check được!`, 'err');
                showQcAlert(`⛔ SKU BỊ CHẶN: ${mappedSku} — Không được phép Mass Check!`, 'err');
                afdToast(`SKU ${mappedSku} nằm trong danh sách chặn! Không được phép Mass Check, vui lòng liên hệ quản lý trực tiếp.`, 'err', '⛔ SKU BỊ CHẶN (BLOCKLIST)', 7000);
                const matchInOrder = orderRows.find(r => String(r.sku || '').toUpperCase() === String(mappedSku || '').toUpperCase());
                if (matchInOrder) {
                    matchInOrder.isBlocked = true;
                    matchInOrder.isGhost = false;
                    matchInOrder.checkStatus = '⛔ BLOCK';
                }
                bData.errorTrackings.add(bData.currentTracking);
                renderQcTable();
                qcScanInput.focus();
                return;
            }

            // 2. Tìm dòng SKU thuộc đơn hiện tại (ưu tiên dòng chưa nhận đủ nếu cùng mã SKU)
            const matchingRows = orderRows.filter(r => String(r.sku || '').toUpperCase() === String(mappedSku || '').toUpperCase());
            const matchRow = matchingRows.find(r => r.receiveQty < r.returnQty) || matchingRows[0];

            if (matchRow) {
                matchRow.isGhost = false;
                matchRow.receiveQty += 1;
                const rq = matchRow.receiveQty;
                const eq = matchRow.returnQty;

                if (matchRow.image) {
                    updateQcImagePreview(matchRow.image);
                }

                if (rq === eq) {
                    matchRow.checkStatus = 'Đủ ✓';
                } else if (rq < eq) {
                    matchRow.checkStatus = `Đang kiểm ${rq}/${eq}`;
                } else {
                    matchRow.checkStatus = `Lỗi/Dư (${rq} > ${eq})`;
                    bData.errorTrackings.add(bData.currentTracking);
                    playBeepWarning();
                    speakVoice('Lỗi dư hàng');
                    showQcAlert(`⚠️ CẢNH BÁO DƯ HÀNG! SKU ${mappedSku}: Đã quét ${rq} > Cần nhận ${eq}!`, 'err');
                    logMsg(`⚠️ [LỖI DƯ] SKU ${mappedSku} bị dư! Nhận ${rq} > Cần nhận ${eq}`, 'err');
                    renderQcTable();
                    qcScanInput.focus();
                    return;
                }

                recalcTrackingErrorState(bData, bData.currentTracking);
                const allOrderDone = orderRows.every(r => r.receiveQty === r.returnQty && !r.isBlocked);
                if (allOrderDone) {
                    speakVoice('Đủ');
                    showQcAlert(`✓ ĐỦ SỐ LƯỢNG! Đơn ${bData.currentTracking} đã kiểm ĐỦ 100% món — Sẵn sàng quét đơn mới!`, 'ok');
                } else {
                    speakVoice(rq === eq ? 'Đủ món này' : 'Có');
                    showQcAlert(`🎯 SKU ${mappedSku} ➔ Nhận: ${rq}/${eq} (Đơn ${bData.currentTracking})`, 'info');
                }
                logMsg(`🎯 [SCAN SKU] ${mappedSku} ➔ Nhận: ${rq}/${eq} (Khớp đơn ${bData.currentTracking})`, 'ok');
            } else {
                // SKU lạ không có trong đơn hiện tại
                bData.rows.push({
                    stt: bData.rows.length + 1,
                    tracking: bData.currentTracking,
                    asn: '',
                    sku: mappedSku,
                    sku_name: 'SKU LẠ KHÔNG THUỘC ĐƠN NÀY',
                    returnQty: 0,
                    receiveQty: 1,
                    isGhost: false,
                    checkStatus: 'Lỗi/SKU lạ',
                    wmsResult: '',
                    isBlocked: false
                });
                bData.errorTrackings.add(bData.currentTracking);
                playBeepWarning();
                speakVoice('Lỗi sai món');
                showQcAlert(`❌ LỖI SAI MÓN! Mã SKU '${mappedSku}' KHÔNG thuộc đơn hàng ${bData.currentTracking}!`, 'err');
                logMsg(`❌ [LỖI SAI MÓN] Mã SKU '${mappedSku}' KHÔNG thuộc đơn hàng ${bData.currentTracking}!`, 'err');
            }

            syncOrderToHistory(bData.currentTracking);
            renderQcTable();
            qcScanInput.focus();
        }
    }

    qcScanInput.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter') await handleQcScan(qcScanInput.value);
    });
    qcBtnManualScan.addEventListener('click', async () => await handleQcScan(qcScanInput.value));

    // Chỉnh sửa trực tiếp số lượng nhận khi nhấp đúp hoặc từ menu chuột phải (giống FDv2 _edit_row_qty)
    window.__afdEditQcRowQty = async function(idx) {
        const bData = getCurrentBatch();
        const row = bData.rows[idx];
        if (!row) return;
        const inputVal = await afdPrompt({
            title: 'Sửa Số Lượng Thực Nhận (Receive Qty)',
            description: `• Đơn hàng: ${row.tracking}\n• Mã SKU: ${row.sku}\n• Số lượng cần trả (Return Qty): ${row.returnQty}\n\nNhập số lượng thực nhận mới (>= 0):`,
            defaultValue: String(row.receiveQty),
            placeholder: 'Nhập số lượng nhận (>= 0)...',
            confirmText: 'Lưu số lượng',
            cancelText: 'Hủy'
        });
        if (inputVal === null) return;
        const newQty = parseInt(inputVal.trim(), 10);
        if (isNaN(newQty) || newQty < 0) {
            afdToast('Số lượng không hợp lệ! Vui lòng nhập số nguyên >= 0.', 'err', 'Sai định dạng số lượng');
            return;
        }
        row.receiveQty = newQty;
        row.isGhost = (newQty === 0);
        if (row.isBlocked) {
            row.checkStatus = '⛔ BLOCK';
        } else if (typeof row.returnQty === 'number') {
            if (newQty === row.returnQty && newQty > 0) {
                row.checkStatus = '✅ Khớp (Đủ)';
            } else if (newQty === 0) {
                row.checkStatus = '⏳ Chờ scan SKU';
            } else if (newQty < row.returnQty) {
                row.checkStatus = `⚠️ Thiếu (${newQty}/${row.returnQty})`;
            } else {
                row.checkStatus = `⚠️ Lỗi/Dư (${newQty} > ${row.returnQty})`;
            }
        }
        recalcTrackingErrorState(bData, row.tracking);
        syncOrderToHistory(row.tracking);
        renderQcTable();
        logMsg(`✏️ [SỬA SL] Đơn ${row.tracking} | SKU ${row.sku}: SL nhận = ${newQty}/${row.returnQty}`, 'info');
        afdToast(`Đã cập nhật SL nhận SKU ${row.sku}: ${newQty}/${row.returnQty}.`, 'ok', 'Cập nhật số lượng', 2600);
    };

    window.__afdFillSingleRowFull = function(idx) {
        const bData = getCurrentBatch();
        const row = bData.rows[idx];
        if (!row || typeof row.returnQty !== 'number' || row.returnQty <= 0) return;
        if (row.isBlocked) {
            afdToast('SKU này đang nằm trong danh sách BLOCKLIST, không thể nhận!', 'err', '⛔ SKU bị chặn');
            return;
        }
        row.receiveQty = row.returnQty;
        row.isGhost = false;
        row.checkStatus = 'Đủ ✓';
        recalcTrackingErrorState(bData, row.tracking);
        syncOrderToHistory(row.tracking);
        renderQcTable();
        logMsg(`✅ [NHẬN ĐỦ MÓN] Đơn ${row.tracking} | SKU ${row.sku} ➔ ${row.receiveQty}/${row.returnQty}`, 'ok');
        afdToast(`Đã nhận đủ SKU ${row.sku} (${row.receiveQty}/${row.returnQty}).`, 'ok', 'Nhận đủ món', 2400);
    };

    window.__afdDeleteWholeOrder = async function(tracking, skipConfirm = false) {
        if (!tracking) return;
        const bData = getCurrentBatch();
        if (!skipConfirm) {
            const ok = await afdConfirm({
                title: 'Xóa đơn hàng khỏi Lô?',
                description: `Bạn có chắc muốn xóa toàn bộ đơn [${tracking}] khỏi Lô ${activeBatch}?`,
                confirmText: 'Xóa đơn',
                cancelText: 'Hủy',
                variant: 'destructive'
            });
            if (!ok) return;
        }
        bData.rows = bData.rows.filter(r => r.tracking !== tracking);
        bData.scannedTrackings.delete(tracking);
        bData.errorTrackings.delete(tracking);
        if (bData.currentTracking === tracking) {
            const lastRow = bData.rows[bData.rows.length - 1];
            bData.currentTracking = lastRow ? lastRow.tracking : '';
        }
        await deleteOrderFromHistory(tracking);
        updateBatchPillsUI();
        renderQcTable();
        showQcAlert(`[✓] Đã xóa đơn ${tracking}.`, 'ok');
        logMsg(`🗑️ [XÓA ĐƠN] Đã xóa toàn bộ đơn ${tracking} khỏi Lô ${activeBatch}.`, 'info');
    };

    // Context Menu chuột phải trên từng dòng bảng QC (Giống FDv2 _show_row_context_menu)
    window.__afdOpenQcCtxMenu = function(e, idx) {
        e.preventDefault();
        e.stopPropagation();
        if (!qcCtxMenu) return;
        const bData = getCurrentBatch();
        const row = bData.rows[idx];
        if (!row) return;

        bData.currentTracking = row.tracking;
        const itemStyle = 'padding:6px 12px; cursor:pointer; display:flex; align-items:center; gap:8px; transition:background 0.12s;';
        const safeRowTrk = escapeHtml(row.tracking);
        const safeRowSku = escapeHtml(row.sku);
        qcCtxMenu.innerHTML = `
            <div style="padding:5px 12px; font-size:10.5px; color:#94a3b8; border-bottom:1px solid #334155; font-weight:700;">
                📦 ${safeRowTrk} • ${safeRowSku}
            </div>
            <div class="afd-ctx-item" style="${itemStyle}" data-act="edit">✏️ Sửa số lượng nhận (Nhận: ${escapeHtml(row.receiveQty)})</div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#34d399;" data-act="fill-item">✓ Nhận đủ món này (${escapeHtml(row.returnQty)})</div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#10b981; font-weight:700;" data-act="fill-order">✓ Nhận đủ cả đơn (${safeRowTrk})</div>
            <div style="border-top:1px solid #334155; margin:3px 0;"></div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#38bdf8;" data-act="copy-trk">📋 Copy mã Tracking (${safeRowTrk})</div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#38bdf8;" data-act="copy-sku">📋 Copy mã SKU (${safeRowSku})</div>
            <div style="border-top:1px solid #334155; margin:3px 0;"></div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#fca5a5;" data-act="del-row">✕ Xóa dòng SKU này</div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#f87171; font-weight:700;" data-act="del-order">🗑️ Xóa cả đơn (${safeRowTrk})</div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#ef4444;" data-act="del-batch">✕ Xóa / Đóng Lô ${activeBatch}</div>
        `;

        qcCtxMenu.querySelectorAll('.afd-ctx-item').forEach(el => {
            el.addEventListener('mouseenter', () => { el.style.background = '#334155'; });
            el.addEventListener('mouseleave', () => { el.style.background = 'transparent'; });
            el.addEventListener('click', () => {
                qcCtxMenu.style.display = 'none';
                const act = el.dataset.act;
                if (act === 'edit') window.__afdEditQcRowQty(idx);
                else if (act === 'fill-item') window.__afdFillSingleRowFull(idx);
                else if (act === 'fill-order') fillOrderFull(row.tracking);
                else if (act === 'copy-trk') navigator.clipboard.writeText(row.tracking);
                else if (act === 'copy-sku') navigator.clipboard.writeText(row.sku);
                else if (act === 'del-row') window.__afdDeleteQcRow(idx);
                else if (act === 'del-order') window.__afdDeleteWholeOrder(row.tracking);
                else if (act === 'del-batch') deleteBatchByNum(activeBatch);
            });
        });

        const menuW = 240, menuH = 290;
        const left = Math.min(e.clientX, window.innerWidth - menuW - 10);
        const top = Math.min(e.clientY, window.innerHeight - menuH - 10);
        qcCtxMenu.style.left = `${Math.max(8, left)}px`;
        qcCtxMenu.style.top = `${Math.max(8, top)}px`;
        qcCtxMenu.style.display = 'block';
    };

    window.addEventListener('click', () => {
        if (qcCtxMenu) qcCtxMenu.style.display = 'none';
    });

    // Render Working Grid for Tab 2 (100% Parity with Desktop App tab_qc.py _ROW_STYLES)
    window.__afdSelectQcRow = function(idx) {
        const bData = getCurrentBatch();
        const row = bData.rows[idx];
        if (!row) return;
        bData.currentTracking = row.tracking;
        if (row.image) {
            updateQcImagePreview(row.image, row.sku);
        }
        renderQcTable(row.tracking);
    };

    function renderQcTable(scrollToTracking) {
        const bData = getCurrentBatch();
        const rows = bData.rows;
        updateBatchPillsUI();

        // Tính tổng số đơn trên tất cả các Lô
        let totalAllBatchesOrders = 0;
        Object.values(batchStore).forEach(bObj => {
            if (bObj && bObj.scannedTrackings) totalAllBatchesOrders += bObj.scannedTrackings.size;
        });

        const statOrdersLabelEl = document.getElementById('afd-qc-stat-orders-label');
        if (statOrdersLabelEl) {
            statOrdersLabelEl.innerHTML = `[Lô ${activeBatch}] – <span id="afd-qc-stat-orders">${bData.scannedTrackings.size}</span> đơn &nbsp;|&nbsp; Tổng tất cả lô: ${totalAllBatchesOrders} đơn`;
        }
        const btnDelBatchEl = document.getElementById('afd-batch-btn-del');
        if (btnDelBatchEl) {
            btnDelBatchEl.textContent = `✕ Xóa trắng Lô ${activeBatch}`;
        }

        // Cập nhật Badge dữ liệu đối chiếu & Bottom Bar Data WMS
        const botStatData = document.getElementById('afd-qc-bot-stat-data');
        if (bData.referenceTotalOrders > 0) {
            if (qcRefBadge) {
                qcRefBadge.textContent = `📂 In-Transit: ${bData.referenceTotalOrders} đơn (${bData.referenceTotalSkus} SKU)`;
                qcRefBadge.style.color = '#34d399';
                qcRefBadge.style.borderColor = 'rgba(52, 211, 153, 0.4)';
            }
            if (botStatData) {
                botStatData.textContent = `Data WMS: ${bData.referenceTotalOrders} đơn (${bData.referenceTotalSkus} SKU)`;
                botStatData.style.color = '#059669';
            }
        } else {
            if (qcRefBadge) {
                qcRefBadge.textContent = '🌐 WMS Real-time';
                qcRefBadge.style.color = '#38bdf8';
                qcRefBadge.style.borderColor = 'rgba(56, 189, 248, 0.4)';
            }
            if (botStatData) {
                botStatData.textContent = 'Data WMS: Chưa tải (Live API)';
                botStatData.style.color = '#64748b';
            }
        }

        let totalExpectedSkus = 0;
        let totalRecvSkus = 0;
        rows.forEach(r => {
            totalExpectedSkus += (typeof r.returnQty === 'number' ? r.returnQty : 0);
            totalRecvSkus += (typeof r.receiveQty === 'number' ? r.receiveQty : 0);
        });

        const statExpectedEl = document.getElementById('afd-qc-stat-expected');
        if (statExpectedEl) statExpectedEl.textContent = totalExpectedSkus;

        const botStatOrd = document.getElementById('afd-qc-bot-stat-ord');
        if (botStatOrd) botStatOrd.textContent = `Đơn đã scan: ${bData.scannedTrackings.size}`;

        const botStatSku = document.getElementById('afd-qc-bot-stat-sku');
        if (botStatSku) botStatSku.textContent = `SKU nhận: ${totalRecvSkus}`;

        if (rows.length === 0) {
            qcTbody.innerHTML = '<tr><td colspan="9" style="text-align:center;color:#64748b;padding:18px;user-select:none;font-weight:600;">Chưa quét đơn hàng nào. Hãy bắn mã đơn (Tracking) để tự động đọc SKU từ WMS!</td></tr>';
            const elSkus = document.getElementById('afd-qc-stat-skus'); if (elSkus) elSkus.textContent = '0';
            const elOk = document.getElementById('afd-qc-stat-ok'); if (elOk) elOk.textContent = '0';
            const elErr = document.getElementById('afd-qc-stat-err'); if (elErr) elErr.textContent = '0';
            if (qcProgFill) qcProgFill.style.width = '0%';
            if (qcProgPct) qcProgPct.textContent = '0%';
            return;
        }

        let okCount = 0;
        let errCount = 0;
        let html = '';

        // Đếm số SKU của từng đơn để gắn nhãn [★ COMBO] giống Desktop App
        const trackingSkuCount = {};
        const trackingStatusMap = {};
        rows.forEach(r => {
            trackingSkuCount[r.tracking] = (trackingSkuCount[r.tracking] || 0) + 1;
            if (!trackingStatusMap[r.tracking]) {
                trackingStatusMap[r.tracking] = { total: 0, matched: 0, hasErr: false };
            }
            trackingStatusMap[r.tracking].total += 1;
            if (r.checkStatus.includes('Khớp') || r.checkStatus.includes('Đủ') || r.wmsResult.includes('Hoàn tất') || r.wmsResult.includes('Đã vào Box')) {
                trackingStatusMap[r.tracking].matched += 1;
            }
            if (r.checkStatus.includes('Lỗi') || r.isBlocked || r.checkStatus.includes('BLOCK')) {
                trackingStatusMap[r.tracking].hasErr = true;
            }
        });

        Object.values(trackingStatusMap).forEach(ts => {
            if (ts.matched === ts.total && !ts.hasErr) okCount++;
        });

        // Màu nền dòng ĐẬM, RÕ NÉT 100% giống Desktop App (tab_qc.py _ROW_STYLES)
        const ROW_STYLES = {
            wms_ok:   { bg: '#16a34a', fg: '#ffffff', delFg: '#ffffff' },
            complete: { bg: '#4ade80', fg: '#052e16', delFg: '#7f1d1d' },
            partial:  { bg: '#60a5fa', fg: '#0f172a', delFg: '#7f1d1d' },
            pending:  { bg: '#93c5fd', fg: '#0f172a', delFg: '#7f1d1d' },
            nodata:   { bg: '#facc15', fg: '#422006', delFg: '#7f1d1d' },
            error:    { bg: '#f87171', fg: '#450a0a', delFg: '#450a0a' }
        };

        rows.forEach((r, idx) => {
            const isBlocked = skuBlockSet.has(r.sku) || r.isBlocked;
            if (isBlocked) r.checkStatus = '⛔ BLOCK';

            if (r.checkStatus.includes('Lỗi') || isBlocked || r.wmsResult.includes('Lỗi')) {
                errCount++;
            }

            let styleKey = 'pending';
            const wmsRes = String(r.wmsResult || '');
            const chkSt = String(r.checkStatus || '');

            if (wmsRes.includes('Hoàn tất') || wmsRes.includes('Đã vào Box') || wmsRes.includes('Vào Box')) {
                styleKey = 'wms_ok';
            } else if (isBlocked || chkSt.includes('Lỗi') || chkSt.includes('SKU lạ') || chkSt.includes('BLOCK') || wmsRes.includes('Lỗi')) {
                styleKey = 'error';
            } else if (chkSt.includes('Không có data') || chkSt.includes('Chưa Arrive') || r.returnQty === '?' || (r.returnQty === 0 && !chkSt.includes('SKU lạ'))) {
                styleKey = 'nodata';
            } else if (typeof r.returnQty === 'number' && r.returnQty > 0 && r.receiveQty === r.returnQty) {
                styleKey = 'complete';
            } else if (typeof r.receiveQty === 'number' && r.receiveQty > 0 && r.receiveQty < r.returnQty) {
                styleKey = 'partial';
            } else {
                styleKey = 'pending';
            }

            const st = ROW_STYLES[styleKey] || ROW_STYLES.pending;
            const isComboOrder = (trackingSkuCount[r.tracking] || 0) > 1 && r.returnQty > 0;
            const skuDisplay = isComboOrder ? `[★ COMBO] ${r.sku}` : r.sku;
            const isCurrentOrder = Boolean(bData.currentTracking && r.tracking === bData.currentTracking);
            const safeTrk = escapeHtml(r.tracking);
            const safeSkuDisplay = escapeHtml(skuDisplay);
            const safeSkuName = escapeHtml(r.sku_name || '');

            html += `
                <tr class="afd-row-${styleKey} ${isCurrentOrder ? 'afd-row-active' : ''}"
                    data-tracking="${safeTrk}"
                    data-idx="${idx}"
                    style="background:${st.bg} !important; color:${st.fg} !important; font-weight:700; cursor:pointer; border-bottom:1px solid rgba(15,23,42,0.12);"
                    onclick="window.__afdSelectQcRow(${idx})"
                    oncontextmenu="window.__afdOpenQcCtxMenu(event, ${idx})"
                    title="Click để xem ảnh SKU / Chuột phải mở menu / Nhấp đúp cột Receive Qty để sửa SL">
                    <td style="text-align:center; color:${st.fg} !important; font-weight:700;">${idx + 1}</td>
                    <td style="color:${st.fg} !important; font-weight:700; white-space:nowrap;">${safeTrk}</td>
                    <td style="color:${st.fg} !important; font-weight:700; white-space:nowrap;" title="${safeSkuDisplay}">${safeSkuDisplay}</td>
                    <td style="text-align:left; color:${st.fg} !important; font-weight:600; font-size:11.5px; max-width:240px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${safeSkuName}">${safeSkuName || '—'}</td>
                    <td style="text-align:center; color:${st.fg} !important; font-weight:700;">${escapeHtml(r.returnQty)}</td>
                    <td style="text-align:center; color:${st.fg} !important; font-weight:800; text-decoration:underline dotted;" ondblclick="window.__afdEditQcRowQty(${idx})" title="Nhấp đúp để sửa số lượng nhận">${escapeHtml(r.receiveQty)}</td>
                    <td style="text-align:center; color:${st.fg} !important; font-weight:700;">${escapeHtml(r.checkStatus)}</td>
                    <td style="text-align:center; color:${st.fg} !important; font-weight:700;">${escapeHtml(r.wmsResult || '')}</td>
                    <td style="text-align:center;">
                        <button type="button" onclick="event.stopPropagation(); window.__afdDeleteQcRow(${idx})" style="background:transparent;border:none;color:${st.delFg};font-weight:800;font-size:12px;cursor:pointer;padding:2px 6px;" title="Xóa dòng / đơn này">✕ Xóa</button>
                    </td>
                </tr>
            `;
        });

        qcTbody.innerHTML = html;
        const elSkus = document.getElementById('afd-qc-stat-skus'); if (elSkus) elSkus.textContent = totalRecvSkus;
        const elOk = document.getElementById('afd-qc-stat-ok'); if (elOk) elOk.textContent = okCount;
        const elErr = document.getElementById('afd-qc-stat-err'); if (elErr) elErr.textContent = errCount;

        // ── TỰ ĐỘNG CUỘN (AUTO SCROLL) ĐƯA ĐƠN VỪA QUÉT LÊN VÙNG NHÌN RÕ RÀNG (KHÔNG CẦN THAO TÁC TAY) ──
        setTimeout(() => {
            try {
                const tableWrap = qcTbody.closest('.afd-table-wrap') || document.querySelector('#autofd-hud-panel .afd-table-wrap');
                if (tableWrap && rows.length > 0) {
                    const targetTracking = scrollToTracking || bData.currentTracking;
                    let targetTr = null;
                    if (targetTracking) {
                        targetTr = qcTbody.querySelector(`tr[data-tracking="${targetTracking}"]`);
                    }
                    if (!targetTr) {
                        targetTr = qcTbody.lastElementChild;
                    }
                    if (targetTr) {
                        const wrapRect = tableWrap.getBoundingClientRect();
                        const trRect = targetTr.getBoundingClientRect();
                        const isOutOfView = (trRect.top < wrapRect.top + 25) || (trRect.bottom > wrapRect.bottom - 15);
                        if (isOutOfView) {
                            const trOffsetTop = targetTr.offsetTop;
                            const targetScrollTop = trOffsetTop - (tableWrap.clientHeight / 2) + (targetTr.clientHeight / 2);
                            tableWrap.scrollTo({
                                top: Math.max(0, targetScrollTop),
                                behavior: 'smooth'
                            });
                        }
                    }
                }
            } catch (eScroll) {}
        }, 35);
    }

    window.__afdDeleteQcRow = async function (idx) {
        const bData = getCurrentBatch();
        const removed = bData.rows.splice(idx, 1)[0];
        if (removed) {
            const remain = bData.rows.some(r => r.tracking === removed.tracking);
            if (!remain) {
                bData.scannedTrackings.delete(removed.tracking);
                bData.errorTrackings.delete(removed.tracking);
                if (bData.currentTracking === removed.tracking) {
                    const lastRow = bData.rows[bData.rows.length - 1];
                    bData.currentTracking = lastRow ? lastRow.tracking : '';
                }
                await deleteOrderFromHistory(removed.tracking);
            } else {
                recalcTrackingErrorState(bData, removed.tracking);
                await syncOrderToHistory(removed.tracking);
            }
            showQcAlert(`[✓] Đã xóa đơn ${removed.tracking}.`, 'ok');
            logMsg(`🗑️ [XÓA ĐƠN] Đã xóa ${removed.tracking} khỏi bảng Lô ${activeBatch}.`, 'info');
        }
        updateBatchPillsUI();
        renderQcTable();
    };

    if (qcBtnClear) qcBtnClear.addEventListener('click', async () => {
        const bData = getCurrentBatch();
        const choice = await afdConfirm({
            title: `Làm trống dữ liệu Lô ${activeBatch}?`,
            description: 'Xóa các dòng đơn đã quét trong bảng của Lô hiện tại (vẫn giữ nguyên dữ liệu In-Transit đối chiếu).',
            confirmText: 'Làm trống bảng',
            cancelText: 'Hủy',
            variant: 'destructive'
        });
        if (choice) {
            bData.rows.length = 0;
            bData.scannedTrackings.clear();
            bData.errorTrackings.clear();
            bData.currentTracking = '';
            showQcAlert('', 'info');
            updateBatchPillsUI();
            renderQcTable();
            logMsg(`[QC] Đã làm trống bảng làm việc của Lô ${activeBatch}.`);
            afdToast(`Đã làm trống bảng làm việc của Lô ${activeBatch}.`, 'info', 'Đã xóa bảng');
        }
    });



    // ═════════════════════════════════════════════════════════════════════════
    // WMS WEB SYNC & API LEARNER CONTROLLER (1:1 PARITY WITH DESKTOP PYSIDE)
    // ═════════════════════════════════════════════════════════════════════════
    let learnerPollingTimer = null;
    let lastCapturedOrderIdx = 0;

    function updatePatternTags(capturedList) {
        const patMap = {
            'arriving': document.getElementById('afd-pat-arriving'),
            'qc_scan': document.getElementById('afd-pat-qc_scan'),
            'qc_complete': document.getElementById('afd-pat-qc_complete'),
            'judging_submit': document.getElementById('afd-pat-judging_submit'),
            'judging_confirm': document.getElementById('afd-pat-judging_confirm'),
            'receive': document.getElementById('afd-pat-receive')
        };
        const capturedSet = new Set(capturedList || []);
        Object.entries(patMap).forEach(([name, el]) => {
            if (!el) return;
            if (capturedSet.has(name)) {
                el.textContent = `[✓] ${name}`;
                el.style.color = '#059669';
                el.style.background = '#ecfdf5';
                el.style.borderColor = '#a7f3d0';
            } else {
                el.textContent = `[ ] ${name}`;
                el.style.color = '#94a3b8';
                el.style.background = '#f8fafc';
                el.style.borderColor = '#e2e8f0';
            }
        });
    }

    // Tự động nạp order từ Web Interceptor hoặc Playwright Chrome vào bảng QC
    function handleWebOrderCaptured(orderInfo) {
        if (!orderInfo || !orderInfo.items || orderInfo.items.length === 0) return;
        const trk = orderInfo.tracking || orderInfo.inbound_id || '';
        const asn = orderInfo.inbound_id || orderInfo.asn || '';
        const items = orderInfo.items || [];
        const whCode = (orderInfo.wh_code || '').toUpperCase();
        if (!trk) return;

        const bData = getCurrentBatch();
        const selectedWh = (qcWhCode ? qcWhCode.value : getWarehouseCode() || 'VNDL').toUpperCase();

        if (whCode && selectedWh && whCode !== selectedWh) {
            logMsg(`⚠️ [WEB SYNC BỎ QUA] Đơn ${trk} thuộc kho ${whCode} -> Không đưa vào Lô ${activeBatch} (${selectedWh})!`, 'warn');
            return;
        }

        if (asn && asn !== trk) {
            bData.aliasToTracking = bData.aliasToTracking || {};
            bData.aliasToTracking[asn] = trk;
            bData.aliasToTracking[asn.toUpperCase()] = trk;
        }

        bData.upcMap = bData.upcMap || {};
        items.forEach(it => {
            const s = it.sku;
            const bcs = it.barcodes || it.upcs || [s];
            bcs.forEach(b => {
                if (b && s) {
                    bData.upcMap[b] = s;
                    bData.upcMap[String(b).toUpperCase()] = s;
                }
            });
        });

        bData.referenceOrders = bData.referenceOrders || {};
        bData.referenceOrders[trk] = { tracking: trk, asn: asn, items: items };

        // Bỏ qua nếu WMS đang chạy hoặc đơn này đang được quét chủ động
        if (window.__afdWmsRunning || window.__afdScanningTracking === trk) {
            return;
        }

        // Nếu đơn hoặc ASN này đã có trong Lô hiện tại -> Bỏ qua, tuyệt đối không push trùng
        if (bData.scannedTrackings.has(trk) || bData.rows.some(r => r.tracking === trk || (r.asn && r.asn === trk))) {
            return;
        }
            bData.scannedTrackings.add(trk);
            bData.currentTracking = trk;

            if (items[0] && (items[0].image || items[0].image_url)) {
                updateQcImagePreview(items[0].image || items[0].image_url);
            }

            const isAutoFill = qcAutoQty && qcAutoQty.checked;
            let totalPieces = 0;
            let hasBlocked = false;

            items.forEach(it => {
                const expQty = Number(it.return_qty || it.returnQty || it.qty || 1);
                totalPieces += expQty;
                const isBlocked = skuBlockSet.has(it.sku) || skuBlockSet.has(String(it.sku).toUpperCase());
                if (isBlocked) hasBlocked = true;

                const recvQty = (isAutoFill && !isBlocked) ? expQty : 0;
                const statusText = isBlocked ? '⛔ BLOCK' : (isAutoFill ? '✅ Khớp (Auto)' : '⏳ Chờ scan SKU');

                bData.rows.push({
                    stt: bData.rows.length + 1,
                    tracking: trk,
                    asn: asn,
                    sku: it.sku,
                    sku_name: it.sku_name || it.item_name || it.name || '',
                    returnQty: expQty,
                    receiveQty: recvQty,
                    upcs: it.barcodes || it.upcs || [it.sku],
                    isGhost: !isAutoFill,
                    checkStatus: statusText,
                    wmsResult: '',
                    isBlocked: isBlocked
                });
            });

            if (hasBlocked) {
                bData.errorTrackings.add(trk);
                playBeepWarning();
                showQcAlert(`⛔ CẢNH BÁO: Đơn ${trk} có chứa SKU nằm trong BLOCKLIST!`, 'err');
            } else if (isAutoFill) {
                speakVoice('Đủ');
                showQcAlert(`⚡ [WMS Web Sync] Đơn ${trk}: Tự động nhận đủ ${items.length} SKU (${totalPieces} món).`, 'ok');
            } else {
                speakVoice('Có');
                showQcAlert(`⚡ [WMS Web Sync] Đã bắt đơn ${trk}: ${items.length} SKU từ web Shopee WMS!`, 'ok');
            }

            syncOrderToHistory(trk);
            updateBatchPillsUI();
            renderQcTable();
            logMsg(`⚡ [WMS Web Sync] Đã bắt đơn ${trk}: ${items.length} SKU (${totalPieces} món)`, 'ok');
    }
    window.__afdHandleWebOrderCaptured = handleWebOrderCaptured;

    // Lắng nghe sự kiện bắt đơn trực tiếp từ WMS Web Tab (Bookmarklet In-Browser Mode)
    window.addEventListener('afd:web-order-captured', (e) => {
        if (e && e.detail) {
            handleWebOrderCaptured(e.detail);
        }
    });

    async function startWmsLearner() {
        const isLocal = (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
        const wh = (qcWhCode ? qcWhCode.value : getWarehouseCode() || 'VNDL').toUpperCase();

        if (!isLocal) {
            afdToast('Tool đang chạy trực tiếp trên web Shopee WMS! Chế độ Live Web Interceptor đang hoạt động sẵn sàng.', 'ok', 'Web Sync Live', 4000);
            logMsg(`🌐 [WEB SYNC] Bookmarklet đang lắng nghe trực tiếp mọi request WMS trên tab này...`, 'info');
            if (btnSyncLive) {
                btnSyncLive.style.background = '#059669';
                btnSyncLive.innerHTML = '🟢 Đang Sync Web (Live)';
            }
            return;
        }

        logMsg(`🌐 [WMS LEARN] Đang kết nối WMS Live Chrome (Kho: ${wh})...`);
        if (btnConnectLearner) {
            btnConnectLearner.disabled = true;
            btnConnectLearner.innerHTML = `<span>⏳</span> Đang mở Chrome...`;
        }

        try {
            const resp = await fetch('/api/learner/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ wh_code: wh })
            });
            const data = await resp.json();
            if (btnConnectLearner) {
                btnConnectLearner.disabled = false;
                btnConnectLearner.innerHTML = `⏹  DỪNG HỌC API`;
                btnConnectLearner.style.background = '#dc2626';
                btnConnectLearner.style.borderColor = '#b91c1c';
            }
            if (btnFinishLearner) {
                btnFinishLearner.style.display = 'inline-flex';
            }
            if (btnSyncLive) {
                btnSyncLive.style.background = '#059669';
                btnSyncLive.innerHTML = '🟢 Đang Sync Web (Live)';
            }

            logMsg(`⚡ [WMS LEARN] Trình duyệt WMS Live đã kích hoạt! Hãy đăng nhập và quét đơn trên web WMS.`, 'ok');
            afdToast('Đã mở Chrome WMS Live! Quét mã trên web WMS sẽ tự động nhảy vào bảng 3-in-1!', 'ok', 'WMS Live Sync', 5000);

            if (learnerPollingTimer) clearInterval(learnerPollingTimer);
            learnerPollingTimer = setInterval(async () => {
                try {
                    const rOrd = await fetch(`/api/learner/captured_orders?since=${lastCapturedOrderIdx}`);
                    const dOrd = await rOrd.json();
                    if (dOrd.orders && dOrd.orders.length > 0) {
                        dOrd.orders.forEach(ord => {
                            handleWebOrderCaptured(ord);
                            lastCapturedOrderIdx++;
                        });
                    }

                    const rStat = await fetch('/api/learner/status');
                    const dStat = await rStat.json();
                    if (dStat.patterns) {
                        updatePatternTags(dStat.patterns);
                    }
                    if (dStat.has_cookies) {
                        const badge = document.getElementById('afd-top-session-badge');
                        if (badge) {
                            badge.style.color = '#059669';
                            badge.style.background = '#ecfdf5';
                            badge.style.borderColor = '#a7f3d0';
                            badge.textContent = '[✓] Session hợp lệ';
                        }
                    }

                    if (!dStat.running && btnConnectLearner && btnConnectLearner.textContent.includes('DỪNG')) {
                        stopWmsLearnerUI();
                    }
                } catch (errPoll) {}
            }, 1200);

        } catch (e) {
            logMsg(`❌ [LỖI LEARN] Không thể khởi động Chrome Learner: ${e.message}`, 'err');
            afdToast(`Lỗi khởi động WMS Learner: ${e.message}`, 'err', 'Lỗi kết nối');
            stopWmsLearnerUI();
        }
    }

    async function stopWmsLearnerUI() {
        if (learnerPollingTimer) {
            clearInterval(learnerPollingTimer);
            learnerPollingTimer = null;
        }
        if (btnConnectLearner) {
            btnConnectLearner.disabled = false;
            btnConnectLearner.innerHTML = `⚡  KẾT NỐI & HỌC API`;
            btnConnectLearner.style.background = '#4f46e5';
            btnConnectLearner.style.borderColor = '#4338ca';
        }
        if (btnSyncLive) {
            btnSyncLive.style.background = '#8b5cf6';
            btnSyncLive.innerHTML = '●  Đang Sync Web (Live)';
        }
    }

    async function finishWmsLearner() {
        try {
            await fetch('/api/learner/stop', { method: 'POST' });
        } catch (e) {}
        stopWmsLearnerUI();
        logMsg(`✅ [WMS LEARN] Đã hoàn tất phiên kết nối & lưu toàn bộ cookie session/API patterns!`, 'ok');
        afdToast('Đã lưu thành công mẫu API & Session Cookies!', 'ok', 'Hoàn tất kết nối');
    }

    if (btnConnectLearner) {
        btnConnectLearner.addEventListener('click', async () => {
            if (btnConnectLearner.textContent.includes('DỪNG')) {
                await fetch('/api/learner/stop', { method: 'POST' });
                stopWmsLearnerUI();
            } else {
                await startWmsLearner();
            }
        });
    }

    if (btnFinishLearner) {
        btnFinishLearner.addEventListener('click', async () => await finishWmsLearner());
    }

    if (btnSyncLive) {
        btnSyncLive.addEventListener('click', () => {
            const isLocal = (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
            if (isLocal) {
                startWmsLearner();
            } else {
                afdToast('Chế độ Web Sync Live đang hoạt động trực tiếp trên web Shopee WMS!', 'ok', 'Sync Live WMS');
            }
        });
    }

    // Tự động kiểm tra trạng thái Session ban đầu
    (async () => {
        try {
            const isLocal = (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
            if (isLocal) {
                const r = await fetch('/api/learner/status');
                const d = await r.json();
                if (d.patterns && d.patterns.length > 0) {
                    updatePatternTags(d.patterns);
                }
                if (d.has_cookies) {
                    const badge = document.getElementById('afd-top-session-badge');
                    if (badge) {
                        badge.style.color = '#059669';
                        badge.style.background = '#ecfdf5';
                        badge.style.borderColor = '#a7f3d0';
                        badge.textContent = '[✓] Session hợp lệ';
                    }
                }
            } else {
                updatePatternTags(['arriving', 'qc_scan', 'qc_complete', 'judging_submit', 'judging_confirm', 'receive']);
            }
        } catch (e) {}
    })();


    // ── NÚT KHÓA / MỞ KHÓA MÃ RỔ (BOX ID LOCK) ──────────────────────────────
    const btnLockBox = document.getElementById('afd-qc-btn-lock-box');
    if (btnLockBox && qcBoxId) {
        btnLockBox.addEventListener('click', () => {
            const bData = getCurrentBatch();
            const isCurrentlyLocked = qcBoxId.readOnly;
            if (!isCurrentlyLocked) {
                const val = qcBoxId.value.trim();
                if (!val) {
                    afdToast('Vui lòng nhập Mã Box ID trước khi khóa rổ!', 'warn', 'Chưa có mã rổ');
                    return;
                }
                qcBoxId.readOnly = true;
                qcBoxId.style.background = '#f8fafc';
                qcBoxId.style.borderColor = '#10b981';
                btnLockBox.innerHTML = '🔒 Đã khóa';
                btnLockBox.style.background = '#059669';
                btnLockBox.style.borderColor = '#047857';
                btnLockBox.style.color = '#ffffff';
                bData.boxId = val;
                bData.isBoxLocked = true;
                logMsg(`🔒 [KHÓA RỔ] Đã khóa mã rổ '${val}' (Lô ${activeBatch}). Rổ được bảo vệ chống nhập nhầm!`, 'ok');
                showQcAlert(`🔒 Đã khóa mã rổ: ${val} (Chống nhập nhầm)`, 'ok');
            } else {
                qcBoxId.readOnly = false;
                qcBoxId.style.background = '';
                qcBoxId.style.borderColor = '';
                btnLockBox.innerHTML = '🔓 Khóa';
                btnLockBox.style.background = '#f1f5f9';
                btnLockBox.style.borderColor = '#cbd5e1';
                btnLockBox.style.color = '#334155';
                bData.isBoxLocked = false;
                logMsg(`🔓 [MỞ KHÓA RỔ] Đã mở khóa mã rổ (Lô ${activeBatch}).`, 'info');
                showQcAlert('🔓 Đã mở khóa mã rổ – Bạn có thể chỉnh sửa', 'info');
            }
        });
    }



    // ═════════════════════════════════════════════════════════════════════════
    // 📋 ĐƠN ĐÃ QUÉT – SCANNED ORDERS HISTORY CONTROLLER (1:1 DESKTOP PARITY)
    // ═════════════════════════════════════════════════════════════════════════
    const HIST_STORAGE_KEY = 'autofd_scanned_orders_history_v1';
    let currentHistoryTab = 'pending';
    let cachedHistoryRecords = [];

    function getHistoryApiBase() {
        const isLocal = (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
        if (isLocal) {
            return location.pathname.includes('/autofd') ? '/autofd' : '';
        }
        const host = typeof OPS_HOST !== 'undefined' ? OPS_HOST : 'https://ops-nhanpt.site';
        return `${host}/autofd`;
    }

    function loadLocalHistoryMirror() {
        try {
            const raw = localStorage.getItem(HIST_STORAGE_KEY);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            return (parsed && typeof parsed === 'object') ? parsed : {};
        } catch (e) {
            return {};
        }
    }

    function saveLocalHistoryMirror(mapObj) {
        try {
            localStorage.setItem(HIST_STORAGE_KEY, JSON.stringify(mapObj || {}));
        } catch (e) {}
    }

    function formatNowTimestamp() {
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }

    function normalizeHistoryRecord(r, localFallback = null) {
        if (!r || typeof r !== 'object') return null;
        const trk = String(r.tracking || '').trim().toUpperCase();
        if (!trk) return null;

        let rawItems = Array.isArray(r.items) && r.items.length > 0
            ? r.items
            : (Array.isArray(r.skus) && r.skus.length > 0 ? r.skus : []);
        if (rawItems.length === 0 && localFallback) {
            const localItems = Array.isArray(localFallback.items) && localFallback.items.length > 0
                ? localFallback.items
                : (Array.isArray(localFallback.skus) ? localFallback.skus : []);
            if (localItems.length > 0) rawItems = localItems;
        }

        const isDone = Boolean(r.wms_completed) || (r.status === 'DONE') || Boolean(localFallback && localFallback.wms_completed);
        const calcReturn = rawItems.reduce((s, it) => s + (Number(it.return_qty || it.returnQty || it.qty || 1) || 0), 0);
        const calcRecv = rawItems.reduce((s, it) => s + (Number(it.receive_qty !== undefined ? it.receive_qty : (it.receiveQty !== undefined ? it.receiveQty : 0)) || 0), 0);
        const totalQty = Number(r.total_receive) || Number(r.total_return) || Number(r.total_qty) || calcRecv || calcReturn || Number(localFallback?.total_receive) || Number(localFallback?.total_return) || 0;
        const skuCount = Number(r.sku_count) || Number(r.total_sku_count) || rawItems.length || Number(localFallback?.sku_count) || 0;
        const batchIdx = Number(r.batch_idx || r.batch_num || localFallback?.batch_idx || 1) || 1;

        return {
            ...localFallback,
            ...r,
            tracking: trk,
            batch_idx: batchIdx,
            batch_num: batchIdx,
            wh_code: (r.wh_code || localFallback?.wh_code || 'VNDL').toUpperCase(),
            box_id: r.box_id || localFallback?.box_id || '',
            items: rawItems,
            skus: rawItems,
            sku_count: skuCount,
            total_sku_count: skuCount,
            total_return: calcReturn || totalQty,
            total_receive: calcRecv || totalQty,
            total_qty: totalQty,
            check_status: r.check_status || localFallback?.check_status || (isDone ? 'Đủ ✓' : 'Chờ kiểm'),
            wms_status: r.wms_status || localFallback?.wms_status || (isDone ? 'WMS Hoàn tất (OK)' : 'Chờ chạy WMS'),
            wms_completed: isDone,
            status: isDone ? 'DONE' : 'PENDING',
            scanned_at: r.scanned_at || localFallback?.scanned_at || '',
            updated_at: r.updated_at || r.last_updated || localFallback?.updated_at || r.scanned_at || '',
            completed_at: r.completed_at || r.done_at || localFallback?.completed_at || ''
        };
    }

    async function fetchHistoryFromServer() {
        const base = getHistoryApiBase();
        const localMap = loadLocalHistoryMirror();
        try {
            const resp = await fetch(`${base}/api/scanned_history?t=${Date.now()}`);
            const data = await resp.json();
            const rawList = Array.isArray(data?.records)
                ? data.records
                : (Array.isArray(data?.all_orders) ? data.all_orders : null);

            if (data && data.status === 'ok' && Array.isArray(rawList)) {
                const mergedMap = { ...localMap };
                rawList.forEach(r => {
                    const trk = String(r?.tracking || '').trim().toUpperCase();
                    if (!trk) return;
                    const norm = normalizeHistoryRecord(r, localMap[trk]);
                    if (norm) mergedMap[trk] = norm;
                });
                // Chuẩn hóa toàn bộ các bản ghi còn lại trong localMap
                Object.keys(mergedMap).forEach(trk => {
                    mergedMap[trk] = normalizeHistoryRecord(mergedMap[trk]);
                });

                const records = Object.values(mergedMap).filter(Boolean).sort((a, b) =>
                    String(b.updated_at || b.scanned_at || '').localeCompare(String(a.updated_at || a.scanned_at || ''))
                );
                cachedHistoryRecords = records;
                saveLocalHistoryMirror(mergedMap);

                const done = records.filter(r => r.wms_completed).length;
                const pending = records.length - done;
                const totalSkus = records.reduce((acc, r) => acc + (Number(r.total_receive) || Number(r.total_return) || Number(r.total_qty) || 0), 0);
                const summary = {
                    total: records.length,
                    done,
                    pending,
                    total_skus: totalSkus
                };
                updateHistoryButtonBadge(summary.total);
                return { status: 'ok', summary, records };
            }
        } catch (e) {}

        // Fallback to localStorage mirror if offline/CORS
        const normMap = {};
        Object.entries(localMap).forEach(([k, v]) => {
            const norm = normalizeHistoryRecord(v);
            if (norm) normMap[norm.tracking] = norm;
        });
        const records = Object.values(normMap).sort((a, b) =>
            String(b.updated_at || b.scanned_at || '').localeCompare(String(a.updated_at || a.scanned_at || ''))
        );
        cachedHistoryRecords = records;
        const done = records.filter(r => r.wms_completed).length;
        const pending = records.length - done;
        const totalSkus = records.reduce((acc, r) => acc + (Number(r.total_receive) || Number(r.total_return) || Number(r.total_qty) || 0), 0);
        updateHistoryButtonBadge(records.length);
        return {
            status: 'ok',
            summary: { total: records.length, done, pending, total_skus: totalSkus },
            records
        };
    }

    function updateHistoryButtonBadge(totalCount) {
        const btn = document.getElementById('afd-qc-btn-history');
        if (!btn) return;
        const n = Number(totalCount) || 0;
        btn.innerHTML = n > 0 ? `📋 ĐƠN ĐÃ QUÉT (${n})` : `📋 ĐƠN ĐÃ QUÉT`;
    }

    async function syncOrderToHistory(tracking) {
        if (!tracking) return;
        const trk = String(tracking).trim().toUpperCase();
        const bData = getCurrentBatch();
        const tRows = bData.rows.filter(r => String(r.tracking || '').toUpperCase() === trk);
        if (tRows.length === 0) return;

        const whCode = (tRows[0].whCode || (qcWhCode ? qcWhCode.value : getWarehouseCode() || 'VNDL')).toUpperCase();
        const boxId = (qcBoxId ? qcBoxId.value.trim() : bData.boxId || '');

        const validSkuRows = tRows.filter(r => typeof r.returnQty === 'number' && r.returnQty > 0 && !String(r.sku || '').startsWith('—'));
        const items = validSkuRows.map(r => ({
            sku: r.sku,
            sku_name: r.sku_name || '',
            asn: r.asn || '',
            image: r.image || '',
            upcs: Array.isArray(r.upcs) ? r.upcs : [r.sku],
            return_qty: Number(r.returnQty) || 0,
            receive_qty: Number(r.receiveQty) || 0,
            check_status: r.checkStatus || '',
            wms_status: r.wmsResult || ''
        }));

        const checkStatus = tRows[0].checkStatus || 'Chờ kiểm';
        const wmsStatus = tRows[0].wmsResult || 'Chờ chạy WMS';
        const wmsDone = wmsStatus.includes('Hoàn tất') || wmsStatus.includes('Đã vào Box') || wmsStatus.includes('Vào Box');

        // Update local mirror immediately
        const nowStr = formatNowTimestamp();
        const mapObj = loadLocalHistoryMirror();
        const prev = mapObj[trk] || {};
        const totalReturn = items.reduce((s, x) => s + (Number(x.return_qty) || 0), 0);
        const totalReceive = items.reduce((s, x) => s + (Number(x.receive_qty) || 0), 0);
        mapObj[trk] = {
            tracking: trk,
            asn: tRows[0].asn || prev.asn || '',
            batch_idx: activeBatch,
            batch_num: activeBatch,
            wh_code: whCode,
            box_id: boxId || prev.box_id || '',
            sku_count: items.length,
            total_sku_count: items.length,
            total_return: totalReturn,
            total_receive: totalReceive,
            total_qty: totalReceive || totalReturn,
            check_status: checkStatus,
            wms_status: wmsDone ? wmsStatus : (prev.wms_completed ? prev.wms_status : wmsStatus),
            wms_completed: Boolean(wmsDone || prev.wms_completed),
            status: Boolean(wmsDone || prev.wms_completed) ? 'DONE' : 'PENDING',
            scanned_at: prev.scanned_at || nowStr,
            updated_at: nowStr,
            completed_at: wmsDone ? nowStr : (prev.completed_at || ''),
            items,
            skus: items
        };
        saveLocalHistoryMirror(mapObj);
        updateHistoryButtonBadge(Object.keys(mapObj).length);

        // Sync to FastAPI backend
        try {
            const base = getHistoryApiBase();
            const resp = await fetch(`${base}/api/scanned_history/record`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    tracking: trk,
                    batch_idx: activeBatch,
                    batch_num: activeBatch,
                    wh_code: whCode,
                    box_id: boxId,
                    items,
                    skus: items,
                    check_status: checkStatus,
                    wms_status: wmsStatus,
                    wms_completed: wmsDone,
                    is_done: wmsDone
                })
            });
            const res = await resp.json();
            if (res && res.summary) updateHistoryButtonBadge(res.summary.total);
        } catch (e) {}

        const modal = document.getElementById('afd-modal-scanned-history');
        if (modal && modal.style.display === 'flex') {
            await renderScannedHistoryModal();
        }
    }
    window.__afdSyncOrderToHistory = syncOrderToHistory;

    async function markOrderDoneInHistory(tracking, wmsStatusText = 'WMS Hoàn tất (OK)') {
        if (!tracking) return;
        const trk = String(tracking).trim().toUpperCase();
        const boxId = (qcBoxId ? qcBoxId.value.trim() : '');
        const nowStr = formatNowTimestamp();

        const mapObj = loadLocalHistoryMirror();
        if (mapObj[trk]) {
            mapObj[trk].wms_completed = true;
            mapObj[trk].status = 'DONE';
            mapObj[trk].wms_status = wmsStatusText;
            mapObj[trk].check_status = 'Đủ ✓';
            mapObj[trk].completed_at = nowStr;
            mapObj[trk].updated_at = nowStr;
            if (boxId) mapObj[trk].box_id = boxId;
            saveLocalHistoryMirror(mapObj);
        }

        try {
            const base = getHistoryApiBase();
            await fetch(`${base}/api/scanned_history/mark_done`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    tracking: trk,
                    wms_status: wmsStatusText,
                    box_id: boxId
                })
            });
        } catch (e) {}

        const modal = document.getElementById('afd-modal-scanned-history');
        if (modal && modal.style.display === 'flex') {
            await renderScannedHistoryModal();
        }
    }
    window.__afdMarkOrderDoneInHistory = markOrderDoneInHistory;

    async function deleteOrderFromHistory(tracking) {
        if (!tracking) return;
        const trk = String(tracking).trim().toUpperCase();
        const mapObj = loadLocalHistoryMirror();
        delete mapObj[trk];
        saveLocalHistoryMirror(mapObj);
        updateHistoryButtonBadge(Object.keys(mapObj).length);

        try {
            const base = getHistoryApiBase();
            const resp = await fetch(`${base}/api/scanned_history/delete`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tracking: trk })
            });
            const res = await resp.json();
            if (res && res.summary) updateHistoryButtonBadge(res.summary.total);
        } catch (e) {}

        const modal = document.getElementById('afd-modal-scanned-history');
        if (modal && modal.style.display === 'flex') {
            await renderScannedHistoryModal();
        }
    }

    window.__afdDeleteHistoryOrder = async function(tracking) {
        if (!tracking) return;
        const trk = String(tracking).trim().toUpperCase();

        // Xóa khỏi tất cả các Lô trong bảng QC
        Object.values(batchStore).forEach(bObj => {
            if (!bObj) return;
            bObj.rows = (bObj.rows || []).filter(r => String(r.tracking || '').toUpperCase() !== trk);
            if (bObj.scannedTrackings) bObj.scannedTrackings.delete(trk);
            if (bObj.errorTrackings) bObj.errorTrackings.delete(trk);
            if (bObj.currentTracking === trk) {
                const lastR = bObj.rows[bObj.rows.length - 1];
                bObj.currentTracking = lastR ? lastR.tracking : '';
            }
        });

        await deleteOrderFromHistory(trk);
        updateBatchPillsUI();
        renderQcTable();
        showQcAlert(`[✓] Đã xóa đơn ${trk} khỏi lịch sử và bảng làm việc.`, 'ok');
        logMsg(`🗑️ [ĐƠN ĐÃ QUÉT] Đã xóa đơn ${trk} khỏi lịch sử & bảng QC.`, 'info');
    };

    window.__afdSwitchHistoryTab = function(tabKey) {
        currentHistoryTab = tabKey || 'pending';
        const tabs = {
            pending: document.getElementById('afd-hist-tab-pending'),
            done: document.getElementById('afd-hist-tab-done'),
            all: document.getElementById('afd-hist-tab-all')
        };
        Object.entries(tabs).forEach(([k, btn]) => {
            if (!btn) return;
            btn.classList.toggle('active', k === currentHistoryTab);
            if (k === currentHistoryTab) {
                btn.style.background = '#3b82f6';
                btn.style.color = '#ffffff';
            } else {
                btn.style.background = 'transparent';
                btn.style.color = '#ffffff';
            }
        });
        renderScannedHistoryTableOnly();
    };

    function getFilteredHistoryRecords() {
        if (currentHistoryTab === 'pending') {
            return cachedHistoryRecords.filter(r => !r.wms_completed);
        } else if (currentHistoryTab === 'done') {
            return cachedHistoryRecords.filter(r => r.wms_completed);
        }
        return cachedHistoryRecords;
    }

    function renderScannedHistoryTableOnly() {
        const tbody = document.getElementById('afd-hist-tbody');
        if (!tbody) return;
        const list = getFilteredHistoryRecords();

        if (list.length === 0) {
            const emptyMsg = currentHistoryTab === 'pending'
                ? 'Không có đơn hàng nào đang chờ chạy WMS (Pending).'
                : (currentHistoryTab === 'done' ? 'Chưa có đơn hàng nào hoàn tất chạy WMS.' : 'Chưa có lịch sử đơn hàng đã quét.');
            tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;color:#64748b;padding:28px;font-size:13px;font-weight:600;">${emptyMsg}</td></tr>`;
            return;
        }

        let html = '';
        list.forEach((rec, idx) => {
            const isDone = Boolean(rec.wms_completed);
            const rowBg = isDone ? '#4ade80' : '#fbbf24';
            const rowFg = isDone ? '#052e16' : '#451a03';
            const delFg = isDone ? '#7f1d1d' : '#991b1b';

            const trk = rec.tracking || '';
            const batchStr = `Lô ${rec.batch_idx || rec.batch_num || 1}`;
            const whStr = rec.wh_code || 'VNDL';
            const boxStr = rec.box_id || '—';
            const itemsArr = Array.isArray(rec.items) && rec.items.length > 0 ? rec.items : (Array.isArray(rec.skus) ? rec.skus : []);
            const skuCount = Number(rec.sku_count) || Number(rec.total_sku_count) || itemsArr.length || 0;
            const totalPieces = Number(rec.total_receive) || Number(rec.total_return) || Number(rec.total_qty) || 0;
            const skuSummary = `${skuCount} SKU (${totalPieces} món)`;
            const checkStr = rec.check_status || 'Đã quét';
            const rawWmsSt = String(rec.wms_status || '').replace(/^[⏳✅]\s*/, '');
            const wmsStr = isDone
                ? `✅ ${rawWmsSt || 'Hoàn tất WMS'}`
                : `⏳ ${rawWmsSt || 'Chờ chạy WMS'}`;
            const timeStr = rec.completed_at || rec.updated_at || rec.scanned_at || '';

            const safeTrk = escapeHtml(trk);
            html += `
                <tr class="${isDone ? 'afd-hist-done' : 'afd-hist-pending'}" style="background:${rowBg} !important; color:${rowFg} !important; font-weight:700; border-bottom:1px solid rgba(15,23,42,0.12);">
                    <td style="text-align:center; padding:8px 6px; color:${rowFg} !important; font-weight:700;">${idx + 1}</td>
                    <td style="text-align:left; padding:8px 10px; color:${rowFg} !important; font-weight:800;">${safeTrk}</td>
                    <td style="text-align:center; padding:8px 6px; color:${rowFg} !important; font-weight:700;">${escapeHtml(batchStr)}</td>
                    <td style="text-align:center; padding:8px 6px; color:${rowFg} !important; font-weight:700;">${escapeHtml(whStr)}</td>
                    <td style="text-align:center; padding:8px 6px; color:${rowFg} !important; font-weight:700;">${escapeHtml(boxStr)}</td>
                    <td style="text-align:center; padding:8px 6px; color:${rowFg} !important; font-weight:700;">${escapeHtml(skuSummary)}</td>
                    <td style="text-align:center; padding:8px 6px; color:${rowFg} !important; font-weight:700;">${escapeHtml(checkStr)}</td>
                    <td style="text-align:center; padding:8px 6px; color:${rowFg} !important; font-weight:700;">${escapeHtml(wmsStr)}</td>
                    <td style="text-align:center; padding:8px 6px; color:${rowFg} !important; font-weight:700; font-size:11.5px;">${escapeHtml(timeStr)}</td>
                    <td style="text-align:center; padding:8px 6px;">
                        <button type="button" data-tracking="${safeTrk}" onclick="window.__afdDeleteHistoryOrder(this.getAttribute('data-tracking'))" style="background:transparent;border:none;color:${delFg};font-weight:800;font-size:12px;cursor:pointer;padding:2px 6px;" title="Xóa đơn ${safeTrk}">✕ Xóa</button>
                    </td>
                </tr>
            `;
        });
        tbody.innerHTML = html;
    }

    async function renderScannedHistoryModal() {
        const data = await fetchHistoryFromServer();
        const summary = data.summary || { total: 0, done: 0, pending: 0, total_skus: 0 };

        const elTot = document.getElementById('afd-hist-card-total') || document.getElementById('afd-hist-stat-total');
        if (elTot) elTot.textContent = summary.total;
        const elDone = document.getElementById('afd-hist-card-done') || document.getElementById('afd-hist-stat-done');
        if (elDone) elDone.textContent = summary.done;
        const elPend = document.getElementById('afd-hist-card-pending') || document.getElementById('afd-hist-stat-pending');
        if (elPend) elPend.textContent = summary.pending;
        const elSkus = document.getElementById('afd-hist-card-skus') || document.getElementById('afd-hist-stat-skus');
        if (elSkus) elSkus.textContent = summary.total_skus;

        renderScannedHistoryTableOnly();
    }

    const btnOpenHistory = document.getElementById('afd-qc-btn-history');
    const modalScannedHistory = document.getElementById('afd-modal-scanned-history');
    const btnCloseHist1 = document.getElementById('afd-btn-close-history-modal');
    const btnCloseHist2 = document.getElementById('afd-hist-btn-close-bot') || document.getElementById('afd-btn-close-history-modal-x');
    const btnHistRestore = document.getElementById('afd-hist-btn-restore') || document.getElementById('afd-btn-hist-restore');
    const btnHistCopy = document.getElementById('afd-hist-btn-copy') || document.getElementById('afd-btn-hist-copy');
    const btnHistExport = document.getElementById('afd-hist-btn-export') || document.getElementById('afd-btn-hist-export');
    const btnHistRefresh = document.getElementById('afd-hist-btn-refresh') || document.getElementById('afd-btn-hist-refresh');
    const btnHistClear = document.getElementById('afd-hist-btn-clear') || document.getElementById('afd-btn-hist-clear');

    if (btnOpenHistory && modalScannedHistory) {
        btnOpenHistory.addEventListener('click', async () => {
            modalScannedHistory.style.display = 'flex';
            await renderScannedHistoryModal();
        });
    }
    if (btnCloseHist1 && modalScannedHistory) {
        btnCloseHist1.onclick = () => { modalScannedHistory.style.display = 'none'; };
    }
    if (btnCloseHist2 && modalScannedHistory) {
        btnCloseHist2.onclick = () => { modalScannedHistory.style.display = 'none'; };
    }

    async function handleRefreshHistoryModal() {
        await renderScannedHistoryModal();
        afdToast('Đã làm mới danh sách lịch sử đơn đã quét.', 'info', 'Làm mới');
    }
    window.__afdRefreshHistoryOrders = handleRefreshHistoryModal;
    if (btnHistRefresh) btnHistRefresh.onclick = handleRefreshHistoryModal;

    async function handleRestorePendingOrders() {
        await fetchHistoryFromServer();
        const pendingList = cachedHistoryRecords.filter(r => !r.wms_completed);
        if (pendingList.length === 0) {
            afdToast('Không có đơn hàng nào ở trạng thái CHƯA CHẠY WMS để phục hồi!', 'info', 'Không có đơn chờ');
            return;
        }
        const bData = getCurrentBatch();
        let restoredCount = 0;
        const missingSkuTrackings = [];

        // Phục hồi theo thứ tự thời gian quét từ cũ đến mới
        const orderedPending = [...pendingList].reverse();

        orderedPending.forEach(rec => {
            const trk = String(rec.tracking || '').trim().toUpperCase();
            if (!trk) return;

            // Kiểm tra xem đơn đã thực sự tồn tại trong bảng hiện tại chưa
            const existingRows = bData.rows.filter(r => String(r.tracking || '').toUpperCase() === trk);
            const hasValidExisting = existingRows.some(r => Number(r.returnQty) > 0 && !String(r.sku || '').startsWith('—'));
            if (hasValidExisting) {
                bData.scannedTrackings.add(trk);
                return;
            }
            if (existingRows.length > 0) {
                bData.rows = bData.rows.filter(r => String(r.tracking || '').toUpperCase() !== trk);
            }

            // Đồng bộ Box ID & Kho từ đơn phục hồi nếu ô hiện tại đang để mặc định hoặc trống
            if (rec.box_id && qcBoxId && (!qcBoxId.value.trim() || qcBoxId.value.trim() === 'rib00123')) {
                qcBoxId.value = rec.box_id;
                bData.boxId = rec.box_id;
            }
            const recWh = (rec.wh_code || '').toUpperCase();
            if (recWh && bData.rows.length === 0 && qcWhCode) {
                qcWhCode.value = recWh;
                bData.whCode = recWh;
            }

            bData.scannedTrackings.add(trk);
            bData.currentTracking = trk;

            let items = (Array.isArray(rec.items) && rec.items.length > 0)
                ? rec.items
                : (Array.isArray(rec.skus) && rec.skus.length > 0 ? rec.skus : []);
            if (items.length === 0 && bData.referenceOrders && bData.referenceOrders[trk] && Array.isArray(bData.referenceOrders[trk].items)) {
                items = bData.referenceOrders[trk].items;
            }

            const isMarkedFull = String(rec.check_status || '').includes('Đủ') || String(rec.check_status || '').includes('Khớp') || Boolean(qcAutoQty && qcAutoQty.checked);

            if (items.length > 0) {
                items.forEach(it => {
                    const rq = Number(it.return_qty || it.returnQty || it.qty || 1);
                    const rawSq = it.receive_qty !== undefined ? Number(it.receive_qty) : (it.receiveQty !== undefined ? Number(it.receiveQty) : (isMarkedFull ? rq : 0));
                    const sq = (rawSq === 0 && isMarkedFull) ? rq : rawSq;
                    const skuCode = it.sku || it.sku_id || '';
                    const isBlk = skuBlockSet.has(skuCode) || skuBlockSet.has(String(skuCode).toUpperCase());
                    bData.rows.push({
                        stt: bData.rows.length + 1,
                        tracking: trk,
                        asn: it.asn || rec.asn || (bData.referenceOrders?.[trk]?.asn || ''),
                        whCode: recWh || (qcWhCode ? qcWhCode.value : 'VNDL'),
                        sku: skuCode,
                        sku_name: it.sku_name || it.item_name || '',
                        returnQty: rq,
                        receiveQty: isBlk ? 0 : sq,
                        upcs: Array.isArray(it.upcs) && it.upcs.length > 0 ? it.upcs : (Array.isArray(it.barcodes) && it.barcodes.length > 0 ? it.barcodes : [skuCode]),
                        image: it.image || '',
                        isGhost: sq === 0,
                        checkStatus: isBlk ? '⛔ BLOCK' : (it.check_status || (sq >= rq ? 'Đủ ✓' : `${sq}/${rq}`)),
                        wmsResult: '',
                        isBlocked: isBlk
                    });
                });
            } else {
                bData.rows.push({
                    stt: bData.rows.length + 1,
                    tracking: trk,
                    asn: rec.asn || '',
                    whCode: recWh || (qcWhCode ? qcWhCode.value : 'VNDL'),
                    sku: '⏳ Đang tải lại SKU từ WMS...',
                    sku_name: '',
                    returnQty: 0,
                    receiveQty: 0,
                    upcs: [],
                    image: '',
                    isGhost: false,
                    checkStatus: rec.check_status || 'Đang đồng bộ...',
                    wmsResult: '',
                    isBlocked: false
                });
                missingSkuTrackings.push({ trk, recWh, isMarkedFull, rec });
            }
            recalcTrackingErrorState(bData, trk);
            restoredCount++;
        });

        updateBatchPillsUI();
        renderQcTable();
        if (modalScannedHistory) modalScannedHistory.style.display = 'none';

        if (restoredCount > 0) {
            playBeepOk();
            showQcAlert(`🚀 Đã phục hồi ${restoredCount} đơn chưa chạy WMS vào Lô ${activeBatch}!`, 'ok');
            afdToast(`Đã phục hồi ${restoredCount} đơn chưa chạy WMS vào Lô ${activeBatch}!`, 'ok', 'Phục hồi thành công');
            logMsg(`🚀 [PHỤC HỒI ĐƠN] Đã khôi phục ${restoredCount} đơn chưa chạy WMS vào Lô ${activeBatch}.`, 'ok');
        } else {
            showQcAlert(`ℹ️ Tất cả ${pendingList.length} đơn chưa chạy đều đã có mặt trong bảng Lô ${activeBatch}!`, 'info');
            afdToast(`Tất cả ${pendingList.length} đơn chưa chạy đều đã có trong bảng Lô ${activeBatch}!`, 'info', 'Đã có trong lô');
        }

        // Nếu có đơn lịch sử bị thiếu chi tiết items (do lưu từ bản cũ), tự động tra cứu lại SKU từ WMS
        if (missingSkuTrackings.length > 0 && typeof fetchWmsOrderSkus === 'function') {
            for (const m of missingSkuTrackings) {
                try {
                    const fetched = await fetchWmsOrderSkus(m.trk);
                    if (Array.isArray(fetched) && fetched.length > 0) {
                        const idxFirst = bData.rows.findIndex(r => String(r.tracking || '').toUpperCase() === m.trk);
                        bData.rows = bData.rows.filter(r => String(r.tracking || '').toUpperCase() !== m.trk);
                        const newRows = fetched.map((it, i) => {
                            const rq = Number(it.returnQty || it.return_qty || 1);
                            const sq = m.isMarkedFull ? rq : 0;
                            const isBlk = skuBlockSet.has(it.sku) || skuBlockSet.has(String(it.sku).toUpperCase());
                            return {
                                stt: i + 1,
                                tracking: m.trk,
                                asn: it.asn || '',
                                whCode: it.whCode || m.recWh || (qcWhCode ? qcWhCode.value : 'VNDL'),
                                sku: it.sku,
                                sku_name: it.sku_name || '',
                                returnQty: rq,
                                receiveQty: isBlk ? 0 : sq,
                                upcs: it.upcs || [it.sku],
                                image: it.image || '',
                                isGhost: sq === 0,
                                checkStatus: isBlk ? '⛔ BLOCK' : (sq >= rq ? 'Đủ ✓' : `0/${rq}`),
                                wmsResult: '',
                                isBlocked: isBlk
                            };
                        });
                        if (idxFirst >= 0) {
                            bData.rows.splice(idxFirst, 0, ...newRows);
                        } else {
                            bData.rows.push(...newRows);
                        }
                        recalcTrackingErrorState(bData, m.trk);
                        renderQcTable();
                        await syncOrderToHistory(m.trk);
                    } else {
                        bData.rows.forEach(r => {
                            if (String(r.tracking || '').toUpperCase() === m.trk && r.returnQty === 0) {
                                r.sku = '— Chưa có data trên WMS —';
                                r.checkStatus = m.rec.check_status || 'Không có data ⚠️';
                            }
                        });
                        renderQcTable();
                    }
                } catch (eMiss) {}
            }
        }
    }
    window.__afdRestorePendingOrders = handleRestorePendingOrders;
    if (btnHistRestore) btnHistRestore.onclick = handleRestorePendingOrders;

    function handleCopyHistoryOrders() {
        const list = getFilteredHistoryRecords();
        if (list.length === 0) {
            afdToast('Không có mã vận đơn nào trong tab hiện tại để copy!', 'warn', 'Danh sách trống');
            return;
        }
        const text = list.map(r => r.tracking).filter(Boolean).join('\n');
        navigator.clipboard.writeText(text).then(() => {
            afdToast(`Đã copy ${list.length} mã vận đơn vào Clipboard!`, 'ok', 'Đã sao chép');
        });
    }
    window.__afdCopyHistoryOrders = handleCopyHistoryOrders;
    if (btnHistCopy) btnHistCopy.onclick = handleCopyHistoryOrders;

    async function handleExportHistoryOrders() {
        const list = getFilteredHistoryRecords();
        if (list.length === 0) {
            afdToast('Không có dữ liệu trong tab hiện tại để xuất Excel!', 'warn', 'Danh sách trống');
            return;
        }
        await ensureXLSX();
        const exportRows = list.map((rec, i) => ({
            'STT': i + 1,
            'Mã Vận Đơn (Tracking)': rec.tracking || '',
            'Lô': `Lô ${rec.batch_idx || 1}`,
            'Kho': rec.wh_code || 'VNDL',
            'Box ID': rec.box_id || '',
            'Số SKU': `${rec.sku_count || 0} SKU (${rec.total_receive || rec.total_return || 0} món)`,
            'Kiểm Tra': rec.check_status || '',
            'Trạng Thái WMS': rec.wms_completed ? `Hoàn tất (${rec.wms_status || 'OK'})` : `Chờ chạy (${rec.wms_status || 'Pending'})`,
            'Thời Gian Quét': rec.scanned_at || '',
            'Thời Gian Cập Nhật': rec.completed_at || rec.updated_at || ''
        }));
        if (window.XLSX) {
            const ws = window.XLSX.utils.json_to_sheet(exportRows);
            const wb = window.XLSX.utils.book_new();
            window.XLSX.utils.book_append_sheet(wb, ws, 'Don_Da_Quet');
            window.XLSX.writeFile(wb, `Lich_Su_Don_Da_Quet_${Date.now()}.xlsx`);
            afdToast(`Đã xuất ${exportRows.length} đơn ra file Excel!`, 'ok', 'Xuất Excel thành công');
        }
    }
    window.__afdExportHistoryOrders = handleExportHistoryOrders;
    if (btnHistExport) btnHistExport.onclick = handleExportHistoryOrders;

    async function handleClearHistoryOrders() {
        const ok = await afdConfirm({
            title: 'Xóa tất cả lịch sử đơn đã quét?',
            description: 'Bạn có chắc chắn muốn xóa toàn bộ lịch sử đơn hàng đã quét không?',
            confirmText: 'Xóa tất cả',
            cancelText: 'Hủy',
            variant: 'destructive'
        });
        if (!ok) return;
        saveLocalHistoryMirror({});
        updateHistoryButtonBadge(0);
        try {
            const base = getHistoryApiBase();
            await fetch(`${base}/api/scanned_history/clear`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ only_completed: false })
            });
        } catch (e) {}
        await renderScannedHistoryModal();
        afdToast('Đã xóa sạch toàn bộ lịch sử đơn đã quét.', 'info', 'Đã xóa lịch sử');
    }
    window.__afdClearHistoryOrders = handleClearHistoryOrders;
    if (btnHistClear) btnHistClear.onclick = handleClearHistoryOrders;

    // Khởi tạo số lượng trên nút 📋 ĐƠN ĐÃ QUÉT khi mở app
    fetchHistoryFromServer();
    // ── 11. WMS LIVE AUTOMATION PIPELINE (CHUẨN FDv2: wms_api_client.py) ────────
    // Trích xuất số lượng SKU chuẩn xác 100% giống extract_qty_from_item của FDv2
    function extractItemQty(it) {
        if (!it || typeof it !== 'object') return 1;
        // 1. Ưu tiên cao nhất: các trường số lượng dự kiến / có thể nhận (expected / receivable / return)
        const priorityKeys = [
            'receivable_qty', 'expected_qty', 'expect_qty', 'expect_item_qty',
            'return_qty', 'returnQty', 'order_qty', 'order_item_qty',
            'to_qc_qty', 'un_qc_qty', 'to_receive_qty', 'remain_qty',
            'apply_qty', 'asn_qty', 'plan_qty', 'sku_qty', 'item_qty',
            'total_qty', 'batch_qty', 'qc_qty', 'qty', 'quantity',
            'count', 'amount'
        ];
        for (const k of priorityKeys) {
            const val = it[k];
            if (val !== undefined && val !== null && val !== '' && typeof val !== 'boolean') {
                const n = Number(val);
                if (!isNaN(n) && n > 0) return Math.round(n);
            }
        }
        // 2. Fallback: parse chuỗi actual_sku_id_and_qty_list dạng "29269463503_205543648653(2)"
        const actualStr = it.actual_sku_id_and_qty_list;
        if (typeof actualStr === 'string' && actualStr.includes('(') && actualStr.includes(')')) {
            const m = actualStr.match(/\((\d+)\)/);
            if (m && m[1]) {
                const q = parseInt(m[1], 10);
                if (q > 0) return q;
            }
        }
        return 1;
    }

    // Helper tìm thông tin đơn (ASN, Order ID, QC Task ID, và SKU list nếu có) từ Tracking đa cổng WMS (Chuẩn wms_api_client.py)
    async function resolveOrderInfo(tracking, fallbackAsn = '') {
        const info = { asn: '', orderId: '', qcTaskId: '', skus: [], notArrivedYet: false, unarrivedAsn: '', returnChannelId: '50021' };
        if (!tracking) return info;
        const clean = cleanCodeStr(tracking).toUpperCase();
        if (clean.startsWith('RI')) {
            info.asn = clean;
            return info;
        }
        if (fallbackAsn && fallbackAsn.startsWith('RI')) {
            info.asn = fallbackAsn;
        }

        const csrf = getCsrfToken();

        // 1. Tìm trên RIQC scan_sheet_id (Đơn đã Arrive và đang ở bước QC)
        try {
            const r1 = await fetch(`/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id=${encodeURIComponent(clean)}&pageno=1&count=9999`);
            const d1 = await r1.json();
            if (d1.retcode === 0 && d1.data) {
                const list = d1.data.list || [];
                if (list.length > 0) {
                    info.asn = list[0].asn || list[0].inbound_id || info.asn;
                    info.orderId = list[0].order_id || list[0].order_sn || list[0].order_no || '';
                    info.qcTaskId = list[0].task_id || list[0].qc_task_id || '';
                    if (Array.isArray(list[0].sku_list) && list[0].sku_list.length > 0) {
                        info.skus = list[0].sku_list;
                    } else if (list[0].sku_id || list[0].sku) {
                        info.skus = list;
                    }
                }
                if (!info.asn) info.asn = d1.data.asn || d1.data.inbound_id || '';
                if (!info.orderId) info.orderId = d1.data.order_id || d1.data.order_sn || d1.data.order_no || '';
                if (!info.qcTaskId) info.qcTaskId = d1.data.task_id || d1.data.qc_task_id || '';
                if (Array.isArray(d1.data.sku_list) && d1.data.sku_list.length > 0) {
                    info.skus = d1.data.sku_list;
                }
            }
        } catch (e) {}

        // 2. Tìm trên Receiving scan_sheet_id (Chuẩn wms_api_client.py bước 2)
        if (!info.asn) {
            try {
                const r3 = await fetch('/api/apps/process/returninbound/receiving/scan_sheet_id', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                    body: JSON.stringify({ sheet_id: clean, pageno: 1, count: 1000 })
                });
                const d3 = await r3.json();
                if (d3.retcode === 0 && d3.data) {
                    const list = d3.data.list || [];
                    if (list.length > 0) {
                        info.asn = list[0].inbound_id || list[0].asn || list[0].asn_id || '';
                        info.orderId = list[0].order_id || list[0].order_sn || '';
                        if (Array.isArray(list[0].asn_sku_list) && list[0].asn_sku_list.length > 0 && info.skus.length === 0) {
                            info.skus = list[0].asn_sku_list;
                        }
                    }
                    if (!info.asn) info.asn = d3.data.inbound_id || d3.data.asn || d3.data.asn_id || '';
                }
            } catch (e) {}
        }

        // 3. Tìm trên Judge scan_sheet_id (Chuẩn wms_api_client.py bước 3)
        if (!info.asn) {
            try {
                const r2 = await fetch('/api/apps/process/returninbound/judge/scan_sheet_id', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                    body: JSON.stringify({ sheet_id: clean, pageno: 1, count: 1000 })
                });
                const d2 = await r2.json();
                if (d2.retcode === 0 && d2.data) {
                    const list = d2.data.list || [];
                    if (list.length > 0) {
                        info.asn = list[0].inbound_id || list[0].asn || list[0].asn_id || '';
                        info.orderId = list[0].order_id || list[0].order_sn || '';
                    }
                    if (!info.asn) info.asn = d2.data.inbound_id || d2.data.asn || d2.data.asn_id || '';
                }
            } catch (e) {}
        }

        // 4. Kiểm tra trên Arrival scan_sheet_id: Nếu chỉ nằm ở đây nghĩa là đơn CHƯA ARRIVE!
        if (!info.asn) {
            try {
                const curWh = (getWarehouseCode() || 'VNDL').toUpperCase();
                const r4 = await fetch('/api/apps/process/returninbound/arrival/scan_sheet_id', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                    body: JSON.stringify({ sheet_id: clean, wh_code: curWh })
                });
                const d4 = await r4.json();
                if (d4.retcode === 0 && d4.data) {
                    const list = d4.data.list || [];
                    let arrAsn = '';
                    if (list.length > 0 && list[0]) {
                        arrAsn = list[0].asn_id || list[0].inbound_id || list[0].asn || '';
                        info.returnChannelId = list[0].return_channel_id || '50021';
                        info.orderId = list[0].order_id || list[0].order_sn || info.orderId;
                    }
                    if (!arrAsn) arrAsn = d4.data.asn_id || d4.data.inbound_id || d4.data.asn || '';
                    if (arrAsn) {
                        info.notArrivedYet = true;
                        info.unarrivedAsn = arrAsn;
                    }
                }
            } catch (e) {}
        }

        return info;
    }

    async function resolveAsnId(tracking, fallbackAsn = '') {
        const info = await resolveOrderInfo(tracking, fallbackAsn);
        return info.asn || '';
    }

    function extractComponents(it) {
        if (!it || typeof it !== 'object') return [];
        const names = ['parent_sku_list', 'component_list', 'components', 'sku_component_list', 'group_sku_list', 'sub_sku_list', 'child_sku_list', 'combo_list', 'bundle_list'];
        for (const n of names) {
            if (Array.isArray(it[n]) && it[n].length > 0 && typeof it[n][0] === 'object') return it[n];
        }
        return [];
    }

    // Trích xuất tất cả trường mã vạch (giống extract_barcodes_from_item của FDv2)
    function extractItemUpcs(it) {
        const out = new Set();
        if (!it || typeof it !== 'object') return [];
        const addVal = (v) => {
            if (v === undefined || v === null || typeof v === 'boolean') return;
            if (Array.isArray(v)) {
                v.forEach(addVal);
                return;
            }
            if (typeof v === 'object') return;
            String(v).split(/[,;|]+/).forEach(part => {
                const s = cleanCodeStr(part).toUpperCase();
                if (s && s.length >= 4) out.add(s);
            });
        };

        const fields = [
            'upc', 'upc_code', 'barcode', 'bar_code', 'ean', 'gtin',
            'upc_list', 'barcode_list', 'barcodes', 'upc_codes',
            'upc_barcode', 'upc_barcode1', 'upc_barcode2', 'upc_barcode3',
            'upc_barcode4', 'upc_barcode5', 'seller_sku', 'mtsku_id',
            'item_code', 'ext_sku_id', 'variation_sku', 'model_sku'
        ];
        fields.forEach(f => {
            if (f in it) addVal(it[f]);
        });
        Object.keys(it).forEach(k => {
            const kl = k.toLowerCase();
            if (kl.includes('barcode') || kl.includes('upc')) addVal(it[k]);
        });
        return Array.from(out);
    }

    function registerSkuUpcs(skuId, it, extraUpcs = []) {
        const cleanSku = cleanCodeStr(skuId);
        if (!cleanSku) return [];
        const upcs = new Set(extractItemUpcs(it));
        (extraUpcs || []).forEach(u => {
            String(u || '').split(/[,;|]+/).forEach(part => {
                const bc = cleanCodeStr(part).toUpperCase();
                if (bc && bc.length >= 4) upcs.add(bc);
            });
        });
        const list = Array.from(upcs);
        try {
            if (globalRefStore) {
                list.forEach(bc => {
                    globalRefStore.upcMap[bc] = cleanSku;
                    if (!globalRefStore.upcMultiMap[bc]) globalRefStore.upcMultiMap[bc] = new Set();
                    globalRefStore.upcMultiMap[bc].add(cleanSku);
                });
            }
        } catch (e) {}
        return list;
    }

    function workItemBelongsToOrder(it, asn, tracking, orderSnList) {
        const norm = v => cleanCodeStr(v).toUpperCase();
        const checks = [];
        ['inbound_id', 'asn', 'return_asn', 'ri_asn', 'inbound_no'].forEach(k => {
            if (norm(it[k])) checks.push(norm(asn) && norm(it[k]) === norm(asn));
        });
        ['lm_tracking_number', 'tracking_number', 'return_tn'].forEach(k => {
            if (norm(it[k])) checks.push(norm(tracking) && norm(it[k]) === norm(tracking));
        });
        ['order_sn', 'order_id'].forEach(k => {
            if (norm(it[k])) checks.push((orderSnList || []).some(o => norm(o) === norm(it[k])));
        });
        if (checks.length === 0) return true;
        return checks.some(Boolean);
    }

    // Giải mã Barcode / UPC -> SKU ID đa tầng chuẩn FDv2 (resolve_sku_by_barcode)
    async function resolveUpcViaWms(code, asn, orderSkus = []) {
        const clean = cleanCodeStr(code);
        if (!clean) return '';
        const csrf = getCsrfToken();
        const normOrderSkus = (orderSkus || []).map(s => cleanCodeStr(s).toUpperCase()).filter(Boolean);
        const taskId = asn ? await fetchQcTaskId(asn, 2) : '';

        // Tầng 1: riqc/scan_sku_id
        if (taskId) {
            try {
                const r1 = await fetch(`/api/apps/process/returninbound/riqc/scan_sku_id?task_id=${encodeURIComponent(taskId)}&sku_id=${encodeURIComponent(clean)}`);
                const d1 = await r1.json();
                if (d1 && d1.retcode === 0 && d1.data) {
                    const dd = d1.data;
                    if (Array.isArray(dd.list) && dd.list.length > 0) {
                        let chosen = null;
                        const matchInOrder = (s) => {
                            const su = cleanCodeStr(s).toUpperCase();
                            return normOrderSkus.includes(su) || normOrderSkus.some(o => o.includes(su) || su.includes(o));
                        };
                        // Uu tien 1: SKU vua co is_abnormal == 0 VUA thuoc don hang
                        if (normOrderSkus.length > 0) {
                            chosen = dd.list.find(x => x && Number(x.is_abnormal) === 0 && matchInOrder(x.sku_id || x.sku));
                        }
                        // Uu tien 2: Bat ky SKU nao thuoc don hang
                        if (!chosen && normOrderSkus.length > 0) {
                            chosen = dd.list.find(x => x && matchInOrder(x.sku_id || x.sku));
                        }
                        // Uu tien 3: Chon SKU co is_abnormal == 0 (Abnormal = N)
                        if (!chosen) chosen = dd.list.find(x => x && Number(x.is_abnormal) === 0);
                        // Fallback: SKU dau tien
                        if (!chosen) chosen = dd.list[0];
                        const sid = chosen ? cleanCodeStr(chosen.sku_id || chosen.sku) : '';
                        if (sid) {
                            registerSkuUpcs(sid, chosen, [clean]);
                            return sid;
                        }
                    } else {
                        const sid = cleanCodeStr(dd.sku_id || dd.sku || (dd.sku_info && dd.sku_info.sku_id));
                        if (sid) {
                            registerSkuUpcs(sid, dd.sku_info || dd, [clean]);
                            return sid;
                        }
                    }
                }
            } catch (e) {}

            // Tầng 2: riqc/get_qc_sku_info
            try {
                const r2 = await fetch(`/api/apps/process/returninbound/riqc/get_qc_sku_info?task_id=${encodeURIComponent(taskId)}&sku_id=${encodeURIComponent(clean)}`);
                const d2 = await r2.json();
                if (d2 && d2.retcode === 0 && d2.data && typeof d2.data === 'object') {
                    const sid = cleanCodeStr(d2.data.sku_id || d2.data.sku);
                    if (sid) {
                        registerSkuUpcs(sid, d2.data, [clean]);
                        return sid;
                    }
                }
            } catch (e) {}
        }

        // Tầng 3: judge/scan_sku_id
        if (asn) {
            try {
                const r3 = await fetch('/api/apps/process/returninbound/judge/scan_sku_id', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                    body: JSON.stringify({ inbound_id: asn, sku_id: clean })
                });
                const d3 = await r3.json();
                if (d3 && d3.retcode === 0 && d3.data && typeof d3.data === 'object') {
                    const sid = cleanCodeStr(d3.data.sku_id || d3.data.sku);
                    if (sid) {
                        registerSkuUpcs(sid, d3.data, [clean]);
                        return sid;
                    }
                }
            } catch (e) {}
        }

        return '';
    }

    // Hàm parse danh sách SKU chuẩn FDv2 (_parse_sku_list): cộng dồn số lượng và bung parent_sku_list bằng combine_qty
    function parseSkuListWms(items, targetMap) {
        if (!Array.isArray(items)) return;
        items.forEach(it => {
            if (!it || typeof it !== 'object') return;
            const comps = extractComponents(it);
            if (comps.length > 0) {
                // Là SKU Combo / Group: nhân groupQty với combine_qty (TUYỆT ĐỐI KHÔNG dùng outbound_qty làm hệ số nhân)
                const groupQty = extractItemQty(it);
                const parentUpcs = extractItemUpcs(it);
                comps.forEach(c => {
                    if (!c || typeof c !== 'object') return;
                    const rawCid = cleanCodeStr(c.parent_sku_id || c.sku_id || c.sku || c.item_id);
                    if (!rawCid) return;
                    const cKey = rawCid.toUpperCase();
                    let combineRatio = 1;
                    for (const rk of ['combine_qty', 'bundle_qty', 'sub_qty', 'ratio', 'component_qty']) {
                        const rv = Number(c[rk]);
                        if (!isNaN(rv) && rv > 0) {
                            combineRatio = Math.round(rv);
                            break;
                        }
                    }
                    let lineQty = groupQty * combineRatio;
                    if (combineRatio === 1 && groupQty === 1) {
                        const directSubQty = extractItemQty(c);
                        if (directSubQty > 1) lineQty = directSubQty;
                    }
                    const upcList = registerSkuUpcs(rawCid, c, comps.length === 1 ? parentUpcs : []);
                    if (!targetMap[cKey]) {
                        targetMap[cKey] = {
                            sku: rawCid,
                            sku_name: cleanCodeStr(c.sku_name || c.name || it.sku_name),
                            returnQty: lineQty,
                            upcs: new Set(upcList)
                        };
                    } else {
                        targetMap[cKey].returnQty += lineQty;
                        upcList.forEach(u => targetMap[cKey].upcs.add(u));
                    }
                });
            } else {
                const rawSid = cleanCodeStr(it.sku_id || it.sku || it.item_sku || it.model_sku || it.item_id);
                if (!rawSid) return;
                const sKey = rawSid.toUpperCase();
                const lineQty = extractItemQty(it);
                const upcList = registerSkuUpcs(rawSid, it);
                if (!targetMap[sKey]) {
                    targetMap[sKey] = {
                        sku: rawSid,
                        sku_name: cleanCodeStr(it.sku_name || it.name || it.item_name),
                        returnQty: lineQty,
                        upcs: new Set(upcList)
                    };
                } else {
                    targetMap[sKey].returnQty += lineQty;
                    upcList.forEach(u => targetMap[sKey].upcs.add(u));
                }
            }
        });
    }

    // Tra cứu danh sách SKU vật lý, Receivable Qty & UPC chuẩn xác 100% giống FDv2 (fetch_order_skus)
    async function fetchWmsOrderSkus(tracking, orderAsn, orderId, directSkus = [], knownQcTaskId = '') {
        const skuMap = {}; // { [sKey]: { sku, sku_name, returnQty, upcs: Set } }
        const omsSkuMap = {};
        const orderSnList = [];
        if (orderId) orderSnList.push(orderId);

        let qcTaskId = knownQcTaskId || '';
        let asnTaskStatus = null;

        if (orderAsn) {
            // Bước 1: Lấy song song search_asn_detail (order_sn_list) và riqc/search_asn (task_id)
            await Promise.all([
                (async () => {
                    try {
                        const rDet = await fetch(`/api/apps/process/returninbound/riasn/search_asn_detail?inbound_id=${encodeURIComponent(orderAsn)}`);
                        const dDet = await rDet.json();
                        if (dDet.retcode === 0 && dDet.data) {
                            if (dDet.data.task_status !== undefined && dDet.data.task_status !== null) {
                                asnTaskStatus = Number(dDet.data.task_status);
                            }
                            if (Array.isArray(dDet.data.order_sn_list)) {
                                dDet.data.order_sn_list.forEach(osn => {
                                    const cs = cleanCodeStr(osn);
                                    if (cs && !orderSnList.includes(cs)) orderSnList.push(cs);
                                });
                            }
                        }
                    } catch (eDet) {}
                })(),
                (async () => {
                    if (qcTaskId) return;
                    try {
                        const rAsn = await fetch(`/api/apps/process/returninbound/riqc/search_asn?asn=${encodeURIComponent(orderAsn)}`);
                        const dAsn = await rAsn.json();
                        if (dAsn.retcode === 0 && dAsn.data) {
                            qcTaskId = dAsn.data.task_id || dAsn.data.qc_task_id || '';
                            if (!qcTaskId && Array.isArray(dAsn.data.list) && dAsn.data.list.length > 0) {
                                qcTaskId = dAsn.data.list[0].task_id || dAsn.data.list[0].qc_task_id || '';
                            }
                            const rawSn = dAsn.data.order_sn_list;
                            if (typeof rawSn === 'string' && rawSn) {
                                rawSn.split(/[,;\s]+/).forEach(s => {
                                    const cs = cleanCodeStr(s);
                                    if (cs && !orderSnList.includes(cs)) orderSnList.push(cs);
                                });
                            } else if (Array.isArray(rawSn)) {
                                rawSn.forEach(s => {
                                    const cs = cleanCodeStr(s);
                                    if (cs && !orderSnList.includes(cs)) orderSnList.push(cs);
                                });
                            }
                        }
                    } catch (eAsn) {}
                })()
            ]);

            if (!qcTaskId && (asnTaskStatus === null || asnTaskStatus === 1 || asnTaskStatus === 9)) {
                qcTaskId = await fetchQcTaskId(orderAsn, 2);
            }

            // Nếu trạng thái ASN trên WMS là 0 hoặc 13 (Pending Arrival / In-Transit -> Chưa Arrive) và chưa có QC Task:
            // Không lấy OMS SKU để tránh báo nhầm đơn đã Arrive khi thực tế chưa Arrive!
            if ((asnTaskStatus === 0 || asnTaskStatus === 13) && !qcTaskId) {
                return [];
            }

            // Bước 2: Lấy từ QC Work List & Working List Summary (giống FDv2 Bước 1 & 2)
            if (qcTaskId) {
                try {
                    const rWork = await fetch(`/api/apps/process/returninbound/riqc/get_qc_work_list?task_id=${encodeURIComponent(qcTaskId)}&pageno=1&count=100`);
                    const dWork = await rWork.json();
                    if (dWork.retcode === 0 && Array.isArray(dWork.data?.list) && dWork.data.list.length > 0) {
                        const workItems = dWork.data.list.filter(it => workItemBelongsToOrder(it, orderAsn, tracking, orderSnList));
                        parseSkuListWms(workItems, skuMap);
                    }
                } catch (e) {}

                if (Object.keys(skuMap).length === 0) {
                    try {
                        const rSum = await fetch(`/api/apps/process/returninbound/riqc/get_working_list_summary?task_id=${encodeURIComponent(qcTaskId)}`);
                        const dSum = await rSum.json();
                        if (dSum.retcode === 0 && dSum.data) {
                            const sumList = dSum.data.list || dSum.data.sku_list || [];
                            parseSkuListWms(sumList, skuMap);
                        }
                    } catch (e) {}
                }
            }

            // Bước 3: Lấy từ get_oms_sku_list (để bung parent_sku_list / combine_qty và bổ sung số lượng chuẩn cho combo)
            for (const osn of orderSnList) {
                try {
                    const url = `/api/apps/process/returninbound/riasn/get_oms_sku_list?pageno=1&count=100&inbound_id=${encodeURIComponent(orderAsn)}&order_sn=${encodeURIComponent(osn)}`;
                    const rOms = await fetch(url);
                    const dOms = await rOms.json();
                    if (dOms.retcode === 0 && Array.isArray(dOms.data?.list) && dOms.data.list.length > 0) {
                        parseSkuListWms(dOms.data.list, omsSkuMap);
                    }
                } catch (eOms) {}
            }

            // Gộp dữ liệu từ omsSkuMap vào skuMap (nếu skuMap rỗng hoặc omsSkuMap có số lượng lớn hơn do combo)
            Object.entries(omsSkuMap).forEach(([sKey, omsEntry]) => {
                if (!skuMap[sKey]) {
                    skuMap[sKey] = omsEntry;
                } else {
                    if (omsEntry.returnQty > skuMap[sKey].returnQty) {
                        skuMap[sKey].returnQty = omsEntry.returnQty;
                    }
                    if (!skuMap[sKey].sku_name && omsEntry.sku_name) {
                        skuMap[sKey].sku_name = omsEntry.sku_name;
                    }
                    omsEntry.upcs.forEach(u => skuMap[sKey].upcs.add(u));
                }
            });

            // Bước 4: Fallback qua Judge / Receiving / Checked List nếu đơn đã qua bước QC (giống FDv2 Bước 3 & 4)
            if (Object.keys(skuMap).length === 0) {
                try {
                    const rJudge = await fetch(`/api/apps/process/returninbound/judge/get_working_list?inbound_id=${encodeURIComponent(orderAsn)}&pageno=1&count=100`);
                    const dJudge = await rJudge.json();
                    if (dJudge.retcode === 0 && Array.isArray(dJudge.data?.list) && dJudge.data.list.length > 0) {
                        parseSkuListWms(dJudge.data.list, skuMap);
                    }
                } catch (e) {}
            }

            if (Object.keys(skuMap).length === 0) {
                try {
                    const rRecv = await fetch(`/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id=${encodeURIComponent(orderAsn)}&pageno=1&count=100`);
                    const dRecv = await rRecv.json();
                    if (dRecv.retcode === 0 && Array.isArray(dRecv.data?.list) && dRecv.data.list.length > 0) {
                        parseSkuListWms(dRecv.data.list, skuMap);
                    }
                } catch (e) {}
            }

            if (Object.keys(skuMap).length === 0) {
                try {
                    const rChk = await fetch(`/api/apps/process/returninbound/judge/search_sku_checked_list?inbound_id=${encodeURIComponent(orderAsn)}&pageno=1&count=100`);
                    const dChk = await rChk.json();
                    if (dChk.retcode === 0 && Array.isArray(dChk.data?.list) && dChk.data.list.length > 0) {
                        parseSkuListWms(dChk.data.list, skuMap);
                    }
                } catch (e) {}
            }
        }

        if (Object.keys(skuMap).length === 0 && Array.isArray(directSkus) && directSkus.length > 0) {
            parseSkuListWms(directSkus, skuMap);
        }

        // Bước 6 (CHUẨN FDv2): Làm giàu từng SKU qua riqc/get_qc_sku_info để lấy chính xác receivable_qty & upc_barcode1..5
        if (qcTaskId && Object.keys(skuMap).length > 0) {
            await Promise.all(Object.values(skuMap).map(async (entry) => {
                try {
                    const rInfo = await fetch(`/api/apps/process/returninbound/riqc/get_qc_sku_info?task_id=${encodeURIComponent(qcTaskId)}&sku_id=${encodeURIComponent(entry.sku)}`);
                    const dInfo = await rInfo.json();
                    if (dInfo && dInfo.retcode === 0 && dInfo.data) {
                        const infoUpcs = registerSkuUpcs(entry.sku, dInfo.data);
                        infoUpcs.forEach(u => entry.upcs.add(u));
                        const rq = extractItemQty(dInfo.data);
                        if (rq > entry.returnQty) {
                            entry.returnQty = rq;
                        }
                        if (!entry.sku_name && dInfo.data.sku_name) {
                            entry.sku_name = cleanCodeStr(dInfo.data.sku_name);
                        }
                        if (!entry.image) {
                            const imgs = dInfo.data.sku_images;
                            const firstImg = Array.isArray(imgs) && imgs.length > 0 ? imgs[0] : '';
                            entry.image = cleanCodeStr(dInfo.data.image_url || dInfo.data.sku_image || firstImg);
                        }
                    }
                } catch (eInfo) {}
            }));
        }

        return Object.values(skuMap).map(entry => ({
            sku: entry.sku,
            sku_name: entry.sku_name || '',
            returnQty: entry.returnQty || 1,
            image: entry.image || '',
            upcs: Array.from(entry.upcs || [])
        }));
    }

    // Helper tìm QC Task ID
    async function fetchQcTaskId(asn, maxAttempts = 3) {
        if (!asn) return '';
        let targetAsn = String(asn).trim();
        if (!targetAsn.toUpperCase().startsWith('RI')) {
            const ordInfo = await resolveOrderInfo(targetAsn);
            if (ordInfo.qcTaskId) return ordInfo.qcTaskId;
            if (ordInfo.asn) targetAsn = ordInfo.asn;
        }
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                const r = await fetch(`/api/apps/process/returninbound/riqc/search_asn?asn=${encodeURIComponent(asn)}`);
                const d = await r.json();
                if (d.retcode === 0 && d.data) {
                    const taskId = d.data.task_id || d.data.qc_task_id || '';
                    if (taskId) return taskId;
                    if (d.data.list && d.data.list.length > 0) {
                        const t2 = d.data.list[0].task_id || d.data.list[0].qc_task_id || '';
                        if (t2) return t2;
                    }
                }
            } catch (e) {}
            if (attempt < maxAttempts) await new Promise(r => setTimeout(r, 500));
        }
        return '';
    }

    // Helper kiểm tra ASN/SKU đã được nhận vào Box từ trước chưa (Đồng bộ 100% chuẩn Desktop App wms_api_client.py:963-983)
    async function checkSkuAlreadyReceivedOnWms(inboundId, skuId = '', boxId = '') {
        const normInbound = cleanCodeStr(inboundId).toUpperCase();
        const normSku = cleanCodeStr(skuId).toUpperCase();

        // 1. Kiểm tra qua get_received_item_list của ASN
        if (normInbound) {
            try {
                const r = await fetch(`/api/apps/process/returninbound/receiving/get_received_item_list?inbound_id=${encodeURIComponent(inboundId)}&pageno=1&count=100`);
                const d = await r.json();
                if (d && d.retcode === 0 && Array.isArray(d.data?.list) && d.data.list.length > 0) {
                    if (!normSku) return true;
                    const matched = d.data.list.some(it => {
                        const s1 = cleanCodeStr(it.sku_id || it.sku).toUpperCase();
                        const actualStr = String(it.actual_sku_id_and_qty_list || '').toUpperCase();
                        return s1 === normSku || actualStr.includes(normSku);
                    });
                    if (matched) return true;
                }
            } catch (e) {}
        }

        // 2. Kiểm tra qua get_working_list của Box thiết bị (Chuẩn Desktop App is_item_already_received)
        const devId = (boxId || (typeof qcBoxId !== 'undefined' && qcBoxId ? qcBoxId.value : '')).trim().toUpperCase();
        if (devId) {
            try {
                const rBox = await fetch(`/api/apps/process/returninbound/receiving/get_working_list?device_id=${encodeURIComponent(devId)}&pageno=1&count=1000`);
                const dBox = await rBox.json();
                if (dBox && dBox.retcode === 0 && Array.isArray(dBox.data?.list)) {
                    for (const it of dBox.data.list) {
                        const itInbound = cleanCodeStr(it.inbound_id || '').toUpperCase();
                        const itSku = cleanCodeStr(it.sku_id || it.sku || '').toUpperCase();
                        const itActual = String(it.actual_sku_id_and_qty_list || '').toUpperCase();

                        if (normInbound && itInbound === normInbound) {
                            if (!normSku || itSku === normSku || itActual.includes(normSku)) return true;
                        }
                        if (!normInbound && normSku) {
                            if (itSku === normSku || itActual.includes(normSku)) return true;
                        }
                    }
                }
            } catch (e) {}
        }

        return false;
    }

    let isWmsRunning = false;
    let stopWmsFlag = false;

    if (qcBtnStart) qcBtnStart.addEventListener('click', async () => {
        const bData = getCurrentBatch();
        if (bData.rows.length === 0) {
            afdToast('Chưa có đơn hàng nào được quét vào bảng!', 'warn', 'Bảng trống');
            return;
        }

        const boxId = qcBoxId.value.trim().toUpperCase();
        if (!boxId) {
            afdToast('Vui lòng nhập Mã Box Thiết Bị (Device ID) trước khi chạy! Ví dụ: RIB03308', 'warn', 'Thiếu Mã Box');
            qcBoxId.focus();
            return;
        }

        // Lọc các dòng hợp lệ để xử lý (đã nhận ít nhất 1 SKU và không bị block)
        const validRows = bData.rows.filter(r => !r.isBlocked && typeof r.receiveQty === 'number' && r.receiveQty > 0 && !r.checkStatus.includes('Lỗi'));
        if (validRows.length === 0) {
            afdToast('Không có dòng đơn hàng nào hợp lệ (đã quét nhận) để xử lý WMS!', 'warn', 'Không có dòng hợp lệ');
            return;
        }

        // Gom nhóm theo từng Đơn Hàng (Tracking)
        const ordersMap = new Map();
        validRows.forEach(r => {
            if (!ordersMap.has(r.tracking)) ordersMap.set(r.tracking, []);
            ordersMap.get(r.tracking).push(r);
        });

        const totalOrders = ordersMap.size;
        if (bData.errorTrackings.size > 0 || validRows.length < bData.rows.length) {
            const cont = await afdConfirm({
                title: 'Xác nhận chạy các đơn hợp lệ?',
                description: `Hiện có đơn chưa quét đủ SKU hoặc bị lỗi/block.\nHệ thống sẽ chỉ xử lý ${totalOrders} ĐƠN HỢP LỆ (${validRows.length} dòng SKU) vào Box [${boxId}].\n\nBạn có muốn tiếp tục?`,
                confirmText: `🚀 Chạy ${totalOrders} đơn hợp lệ`,
                cancelText: 'Kiểm tra lại',
                variant: 'primary'
            });
            if (!cont) return;
        }

        isWmsRunning = true;
        window.__afdWmsRunning = true;
        stopWmsFlag = false;
        if (typeof bData !== "undefined" && bData) bData.isRunning = true;
        if (typeof updateBatchPillsUI === "function") updateBatchPillsUI();
        qcBtnStart.disabled = true;
        qcBtnStop.disabled = false;
        qcBtnGetApi.disabled = true;
        qcBtnClear.disabled = true;
        document.getElementById('afd-status-badge').className = 'afd-badge afd-badge-running';
        document.getElementById('afd-status-badge').textContent = 'Đang xử lý WMS';

        const selectedWh = (qcWhCode ? qcWhCode.value : getWarehouseCode() || 'VNDL').toUpperCase();
        await switchWarehouse(selectedWh);

        logMsg(`🚀 [WMS START] Bắt đầu xử lý ${totalOrders} đơn (${validRows.length} dòng SKU) Lô ${activeBatch} (${selectedWh}) ➔ Box: ${boxId}`);

        const csrf = getCsrfToken();

        // ── BƯỚC 0: LIÊN KẾT / BẬT THIẾT BỊ BOX TRÊN RECEIVING CỦA WMS ─────
        try {
            const rDev = await fetch('/api/apps/process/returninbound/receiving/scan_device_id', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                body: JSON.stringify({ device_id: boxId })
            });
            const dDev = await rDev.json();
            if (dDev.retcode === 0) {
                logMsg(`📥 [BOX WMS] ✅ Đã kích hoạt liên kết Box [${boxId}] trên WMS!`, 'ok');
            } else {
                logMsg(`📥 [BOX WMS] ℹ️ Box [${boxId}]: ${dDev.message || 'Sẵn sàng'}`);
            }
        } catch (e) {
            logMsg(`📥 [BOX WMS] ⚠️ Lỗi liên kết Box [${boxId}]: ${e.message}`, 'warn');
        }

        let orderIndex = 0;

        for (const [tracking, items] of ordersMap.entries()) {
            if (stopWmsFlag) {
                logMsg('⏹️ [WMS STOP] Đã dừng theo lệnh của người dùng.', 'warn');
                break;
            }
            orderIndex++;

            logMsg(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
            logMsg(`📦 [${orderIndex}/${totalOrders}] Đang xử lý Đơn: ${tracking} (${items.length} SKU)`);

            bData.currentTracking = tracking;
            items.forEach(it => { it.wmsResult = '⏳ Đang tra cứu WMS...'; });
            renderQcTable(tracking);

            try {
                // ── BƯỚC 1: TRA CỨU ASN ID & MỞ QC TASK ID ─────────────────────
                let fallbackAsn = items[0].asn || (bData.referenceOrders[tracking]?.asn || '');
                let asn = fallbackAsn;
                let qcTaskId = '';

                try {
                    const rScan = await fetch(`/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id=${encodeURIComponent(tracking)}&pageno=1&count=9999`);
                    const dScan = await rScan.json();
                    if (dScan.retcode === 0 && dScan.data) {
                        if (!asn) {
                            const list = dScan.data.list || [];
                            if (list.length > 0) asn = list[0].asn || list[0].inbound_id || '';
                            if (!asn) asn = dScan.data.asn || dScan.data.inbound_id || '';
                        }
                        qcTaskId = dScan.data.task_id || dScan.data.qc_task_id || '';
                        if (!qcTaskId && dScan.data.list && dScan.data.list.length > 0) {
                            qcTaskId = dScan.data.list[0].task_id || dScan.data.list[0].qc_task_id || '';
                        }
                    }
                } catch (e) {}

                if (!asn) {
                    const ordResolved = await resolveOrderInfo(tracking, fallbackAsn);
                    asn = ordResolved.asn || '';
                    if (!qcTaskId && ordResolved.qcTaskId) qcTaskId = ordResolved.qcTaskId;

                    // Nếu đơn đang nằm ở cổng Arriving (chưa Arrive) -> Tự động thực hiện Arrive ngay lập tức!
                    if (!asn && ordResolved.notArrivedYet && ordResolved.unarrivedAsn) {
                        const arrAsn = ordResolved.unarrivedAsn;
                        const arrChan = ordResolved.returnChannelId || '50021';
                        logMsg(`  ⚡ [AUTO ARRIVE] Đơn ${tracking} chưa Arrive (ASN: ${arrAsn}) -> Đang tự động Arrive trên WMS...`, 'warn');
                        items.forEach(it => { it.wmsResult = '⚡ 0. Tự động Arrive...'; });
                        renderQcTable();
                        try {
                            const rAutoArr = await fetch('/api/apps/process/returninbound/arrival/create_accept_reject_arrival', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                body: JSON.stringify({
                                    dock_no_list: [],
                                    arrival_remark: '',
                                    license_plate_num_list: [],
                                    transporter_name_list: [],
                                    is_group: 0,
                                    asn_list: [{
                                        asn_id: arrAsn,
                                        arrival_action: 1,
                                        suggest_follow_up: null,
                                        follow_up: null,
                                        parcel_quality: 0,
                                        is_support_fast_process: 0,
                                        qc_decision_type: null
                                    }],
                                    arriving_handover_form: 0,
                                    return_channel_id: arrChan
                                })
                            });
                            const dAutoArr = await rAutoArr.json();
                            if (dAutoArr && dAutoArr.retcode === 0) {
                                asn = arrAsn;
                                logMsg(`  ✅ [AUTO ARRIVE] Đã Arrive thành công đơn ${tracking} -> ASN ${asn}! Chờ WMS khởi tạo QC Task...`, 'ok');
                                await new Promise(r => setTimeout(r, 1000));
                                qcTaskId = await fetchQcTaskId(asn, 3);
                            } else {
                                logMsg(`  ❌ [AUTO ARRIVE FAIL] Không thể tự động Arrive đơn ${tracking}: ${dAutoArr?.message || 'WMS reject'}`, 'err');
                            }
                        } catch (eArr) {
                            logMsg(`  ❌ [AUTO ARRIVE ERROR] ${eArr.message}`, 'err');
                        }
                    }
                }

                if (!asn) {
                    // Kiểm tra xem đơn này đã hoàn tất trong Box từ trước chưa (giống Desktop App wms_api_client.py:1033-1037)
                    const firstSku = items[0]?.sku || '';
                    if (firstSku && await checkSkuAlreadyReceivedOnWms('', firstSku, boxId)) {
                        logMsg(`  [RECEIVE OK] ✅ Đơn ${tracking} (${firstSku}) đã nằm trong Box [${boxId}] (Đã hoàn tất trên WMS)!`, 'ok');
                        items.forEach(it => { it.wmsResult = '✅ Đã vào Box'; it.checkStatus = '✅ Đã vào Box'; });
                        renderQcTable();
                        continue;
                    }

                    logMsg(`  ❌ [LỖI ASN] Không tìm thấy mã ASN trên WMS cho đơn ${tracking}! Bỏ qua.`, 'err');
                    items.forEach(it => { it.wmsResult = '❌ Lỗi: Không tìm thấy ASN'; });
                    renderQcTable();
                    continue;
                }

                items.forEach(it => { it.asn = asn; });
                logMsg(`  → Mã Return ASN: ${asn}`);

                // Tự động kiểm tra và chuyển kho nếu ASN hoặc tracking thuộc kho khác (giống Desktop App wms_api_client.py:1023-1030)
                let currentWh = (getWarehouseCode() || 'VNDL').toUpperCase();
                const chkWh = `${asn} ${tracking}`.toUpperCase();
                let orderWh = '';
                if (chkWh.includes('RIVNDB') || chkWh.includes('VNDB')) orderWh = 'VNDB';
                else if (chkWh.includes('RIVNDL') || chkWh.includes('VNDL')) orderWh = 'VNDL';

                if (orderWh && orderWh !== currentWh) {
                    logMsg(`  [ĐỔI KHO] Đơn ${tracking} (ASN: ${asn}) thuộc kho [${orderWh}] -> Tự động chuyển phiên WMS sang [${orderWh}]...`, 'warn');
                    await switchWarehouse(orderWh);
                    currentWh = orderWh;
                }

                // Kiểm tra trước: Nếu toàn bộ đơn/SKU đã nằm trọn vẹn trong Box trên WMS thì xác nhận Hoàn tất luôn (giống Desktop App wms_api_client.py:1040-1042)
                if (await checkSkuAlreadyReceivedOnWms(asn, '', boxId)) {
                    logMsg(`  [RECEIVE OK] ✅ Đơn ${asn} (${tracking}) đã hoàn tất nhận hàng trong Box [${boxId}]! Bỏ qua, sang đơn kế tiếp.`, 'ok');
                    items.forEach(it => { it.wmsResult = '✅ Đã vào Box'; it.checkStatus = '✅ Đã vào Box'; });
                    renderQcTable();
                    continue;
                }

                if (!qcTaskId && asn) {
                    qcTaskId = await fetchQcTaskId(asn);
                }
                // Nếu có sẵn ASN (ví dụ từ file Excel In-Transit) nhưng chưa có qcTaskId, kiểm tra xem đơn đã được Arrive chưa
                if (!qcTaskId && asn) {
                    try {
                        const detArrCheck = await detectOrderWarehouseArriving(tracking, currentWh);
                        if (detArrCheck && detArrCheck.asnId) {
                            logMsg(`  ⚡ [AUTO ARRIVE] Đơn ${tracking} (ASN: ${detArrCheck.asnId}) đang chờ ở cổng Arriving -> Tự động Arrive...`, 'warn');
                            if (detArrCheck.wh && detArrCheck.wh !== currentWh) {
                                await switchWarehouse(detArrCheck.wh);
                                currentWh = detArrCheck.wh;
                            }
                            const rArr2 = await fetch('/api/apps/process/returninbound/arrival/create_accept_reject_arrival', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                body: JSON.stringify({
                                    dock_no_list: [],
                                    arrival_remark: '',
                                    license_plate_num_list: [],
                                    transporter_name_list: [],
                                    is_group: 0,
                                    asn_list: [{
                                        asn_id: detArrCheck.asnId,
                                        arrival_action: 1,
                                        suggest_follow_up: null,
                                        follow_up: null,
                                        parcel_quality: 0,
                                        is_support_fast_process: 0,
                                        qc_decision_type: null
                                    }],
                                    arriving_handover_form: 0,
                                    return_channel_id: detArrCheck.channelId || '50021'
                                })
                            });
                            const dArr2 = await rArr2.json();
                            if (dArr2 && dArr2.retcode === 0) {
                                asn = detArrCheck.asnId;
                                logMsg(`  ✅ [AUTO ARRIVE] Đã Arrive thành công ${tracking} (${asn})!`, 'ok');
                                await new Promise(r => setTimeout(r, 1000));
                                qcTaskId = await fetchQcTaskId(asn, 3);
                            }
                        }
                    } catch (eArr2) {}
                }
                if (qcTaskId) {
                    logMsg(`  → QC Task ID: ${qcTaskId}`);
                } else {
                    logMsg(`  ℹ️ QC Task ID không có, kiểm tra nếu đơn đã hoàn tất QC.`);
                }

                const targetId = asn;

                // ── BƯỚC 2: QC SCAN TỪNG SKU TRONG ĐƠN ─────────────────────────
                if (qcTaskId) {
                    items.forEach(it => { it.wmsResult = '🔍 1. QC Scan SKU...'; });
                    renderQcTable();

                    for (const item of items) {
                        if (item.receiveQty <= 0) {
                            logMsg(`  ⚠️ [THIẾU HÀNG] SKU ${item.sku} số lượng nhận là 0 (bỏ qua QC để WMS xử lý ShortageReturn).`, 'warn');
                            continue;
                        }

                        try {
                            let prodDate = null;
                            let expDate = null;
                            let lifeDays = 0;
                            try {
                                await fetch(`/api/apps/process/returninbound/riqc/scan_sku_id?task_id=${encodeURIComponent(qcTaskId)}&sku_id=${encodeURIComponent(item.sku)}`);
                            } catch (e) {}
                            try {
                                const rSkuInfo = await fetch(`/api/apps/process/returninbound/riqc/get_qc_sku_info?task_id=${encodeURIComponent(qcTaskId)}&sku_id=${encodeURIComponent(item.sku)}`);
                                const dSkuInfo = await rSkuInfo.json();
                                if (dSkuInfo && dSkuInfo.retcode === 0 && dSkuInfo.data) {
                                    if (dSkuInfo.data.production_date && dSkuInfo.data.expiration_date) {
                                        prodDate = dSkuInfo.data.production_date;
                                        expDate = dSkuInfo.data.expiration_date;
                                        lifeDays = Math.round((expDate - prodDate) / 86400) || 0;
                                    }
                                }
                            } catch (e) {}

                            // Quy chuẩn 100% giống Desktop App (wms_api_client.py:760-763):
                            // Mặc định luôn gửi null cho ngày sx/hsd và lifecycle = 0 để WMS không bao giờ báo lỗi GRPC Lifecycle
                            prodDate = null;
                            expDate = null;
                            lifeDays = 0;

                            async function sendQcBatchPayload(pDate, eDate, lDays) {
                                return await fetch('/api/apps/process/returninbound/riqc/save_qc_batch', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                    body: JSON.stringify({
                                        task_id: qcTaskId,
                                        sku_id: item.sku,
                                        batch_qty: item.receiveQty,
                                        sku_quality: 0,
                                        production_date: pDate,
                                        expiration_date: eDate,
                                        lifecycle: lDays,
                                        remark: '',
                                        return_qc_images: [],
                                        return_qc_videos: [],
                                        return_qc_check_list: [],
                                        return_reason: 0,
                                        uid: ''
                                    })
                                });
                            }

                            let rQc = await sendQcBatchPayload(prodDate, expDate, lifeDays);
                            let dQc = await rQc.json();

                            // Tự động retry với lifecycle = 0 nếu WMS báo lỗi GRPC Lifecycle
                            if (dQc.retcode !== 0 && String(dQc.message || '').includes('Lifecycle')) {
                                logMsg(`  ⚠️ [QC RETRY] WMS báo lỗi Lifecycle -> Tự động chuyển lifecycle=0 (chuẩn Desktop App)...`, 'warn');
                                rQc = await sendQcBatchPayload(null, null, 0);
                                dQc = await rQc.json();
                            }

                            if (dQc.retcode === 0) {
                                logMsg(`  [QC SCAN] ✅ SKU ${item.sku} (x${item.receiveQty}) hoàn tất!`, 'ok');
                            } else {
                                const msg = dQc.message || 'Lỗi QC';
                                if (msg.toLowerCase().includes('already') || msg.toLowerCase().includes('complete') || msg.toLowerCase().includes('finished')) {
                                    logMsg(`  [QC SCAN] ℹ️ SKU ${item.sku} đã QC trước đó (${msg})`);
                                } else {
                                    logMsg(`  [QC SCAN] ⚠️ SKU ${item.sku}: ${msg}`, 'warn');
                                }
                            }
                        } catch (e) {
                            logMsg(`  [QC SCAN] ⚠️ Lỗi kết nối QC ${item.sku}: ${e.message}`, 'warn');
                        }
                        await new Promise(r => setTimeout(r, 200));
                    }

                    // ── BƯỚC 3: QC COMPLETE TASK + CONFIRM AUTO JUDGE (CHUẨN FDv2) ──
                    items.forEach(it => { it.wmsResult = '✔️ 2. QC Complete...'; });
                    renderQcTable();

                    try {
                        try {
                            await fetch(`/api/apps/process/returninbound/riqc/pre_complete_qc_task?task_id=${encodeURIComponent(qcTaskId)}`);
                        } catch (e) {}
                        let rComp = await fetch('/api/apps/process/returninbound/riqc/complete_qc_task', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                            body: JSON.stringify({ task_id: qcTaskId, return_reason: 0 })
                        });
                        let dComp = await rComp.json();

                        // Nếu WMS phản hồi -3042000 (đang bận ghi dữ liệu), đợi 1s và gọi lại (chuẩn Desktop App wms_api_client.py:1068-1070)
                        if (dComp && dComp.retcode === -3042000) {
                            logMsg('  ⏳ [QC RETRY] WMS đang xử lý dữ liệu (-3042000), thử lại sau 1s...', 'warn');
                            await new Promise(r => setTimeout(r, 1000));
                            rComp = await fetch('/api/apps/process/returninbound/riqc/complete_qc_task', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                body: JSON.stringify({ task_id: qcTaskId, return_reason: 0 })
                            });
                            dComp = await rComp.json();
                        }
                        logMsg(`  [QC COMPLETE] ${dComp.retcode === 0 ? '✅ Thành công' : 'ℹ️ ' + (dComp.message || 'Xong')}`);

                        // Gọi thêm confirm_auto_judge giống qc_confirm_auto_judge của Desktop App
                        if (dComp && dComp.data && Array.isArray(dComp.data.qc_judge_item_list) && dComp.data.qc_judge_item_list.length > 0) {
                            try {
                                const autoItems = dComp.data.qc_judge_item_list.map(it => ({
                                    item_no: it.item_no,
                                    judge_result: it.judge_result,
                                    follow_up_action: it.follow_up_action,
                                    quality: it.quality,
                                    is_shortage: it.is_shortage,
                                    suggest_follow_up: it.suggest_follow_up
                                }));
                                await fetch('/api/apps/process/returninbound/riqc/confirm_auto_judge', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                    body: JSON.stringify({
                                        inbound_id: targetId,
                                        auto_judge_item_list: autoItems
                                    })
                                });
                                logMsg(`  [AUTO JUDGE] ✅ Tự động xác nhận Judge (Auto Judge) từ kết quả QC!`, 'ok');
                            } catch (eAutoJ) {}
                        }
                    } catch (e) {}
                    await new Promise(r => setTimeout(r, 300));
                } else {
                    logMsg(`  ℹ️ Bỏ qua QC scan do không có task (đơn đã qua bước QC).`);
                }

                // ── BƯỚC 4: JUDGING TẤT CẢ SKU TRONG ĐƠN (CHUẨN FDv2: HỖ TRỢ COMBO & AUTO-JUDGE) ───
                items.forEach(it => { it.wmsResult = '⚖️ 3. Judging...'; });
                renderQcTable();

                // 4.1 Khởi tạo phiên Judge bằng scan_sheet_id
                try {
                    await fetch('/api/apps/process/returninbound/judge/scan_sheet_id', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                        body: JSON.stringify({ sheet_id: tracking, pageno: 1, count: 1000 })
                    });
                } catch (e) {}
                try {
                    await fetch('/api/apps/process/returninbound/judge/scan_sheet_id', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                        body: JSON.stringify({ sheet_id: targetId, pageno: 1, count: 1000 })
                    });
                } catch (e) {}

                // Kiểm tra xem đơn đã được WMS Auto-Judge hoàn tất chưa (giống check_is_all_judged của FDv2)
                let isAllJudged = false;
                try {
                    const rAllJ = await fetch(`/api/apps/process/returninbound/judge/check_is_all_judged?inbound_id=${encodeURIComponent(targetId)}`);
                    const dAllJ = await rAllJ.json();
                    if (dAllJ && dAllJ.retcode === 0 && dAllJ.data && (dAllJ.data.is_all_judged === true || dAllJ.data === true)) {
                        isAllJudged = true;
                        logMsg(`  [JUDGE] ✅ Đơn ${targetId} đã được WMS duyệt Judge hoàn tất (is_all_judged = true).`, 'ok');
                    }
                } catch (e) {}

                // Xây dựng bảng ánh xạ judgeMap ở phạm vi toàn đơn để dùng cho cả Bước 4 (Judging) và Bước 7 (Mass Receive) (Chuẩn wms_api_client.py:1114-1234)
                const judgeMap = {}; // { [skuUpper]: { judgeSkuId, qcItemNo, actualList } }
                const registerJudgeItem = (jIt) => {
                    if (!jIt || typeof jIt !== 'object') return;
                    const jSku = cleanCodeStr(jIt.sku_id || jIt.sku);
                    const jNo = cleanCodeStr(jIt.qc_item_no || jIt.item_no);
                    const actList = Array.isArray(jIt.actual_sku_id_and_qty_list) ? jIt.actual_sku_id_and_qty_list : [];
                    if (jSku && jNo) {
                        judgeMap[jSku.toUpperCase()] = { judgeSkuId: jSku, qcItemNo: jNo, actualList: actList };
                        if (Array.isArray(jIt.outbound_sku_id_list)) {
                            jIt.outbound_sku_id_list.forEach(outSku => {
                                const cOut = cleanCodeStr(outSku).toUpperCase();
                                if (cOut && !judgeMap[cOut]) {
                                    judgeMap[cOut] = { judgeSkuId: jSku, qcItemNo: jNo, actualList: actList };
                                }
                            });
                        }
                    }
                };

                const loadJudgeWorkingMap = async () => {
                    try {
                        const rJWork = await fetch(`/api/apps/process/returninbound/judge/get_working_list?inbound_id=${encodeURIComponent(targetId)}&pageno=1&count=100`);
                        const dJWork = await rJWork.json();
                        if (dJWork && dJWork.retcode === 0 && Array.isArray(dJWork.data?.list)) {
                            dJWork.data.list.forEach(registerJudgeItem);
                        }
                    } catch (e) {}
                    try {
                        const rJChkAll = await fetch(`/api/apps/process/returninbound/judge/search_sku_checked_list?inbound_id=${encodeURIComponent(targetId)}&pageno=1&count=1000`);
                        const dJChkAll = await rJChkAll.json();
                        if (dJChkAll && dJChkAll.retcode === 0 && Array.isArray(dJChkAll.data?.list)) {
                            dJChkAll.data.list.forEach(registerJudgeItem);
                        }
                    } catch (e) {}
                };

                if (!isAllJudged) {
                    await loadJudgeWorkingMap();

                    // Duyệt từng SKU để lấy chính xác qc_item_no và submit Judging
                    for (const item of items) {
                        try {
                            await fetch('/api/apps/process/returninbound/judge/scan_sku_id', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                body: JSON.stringify({ inbound_id: targetId, sku_id: item.sku })
                            });
                        } catch (e) {}

                        let judgeSkuId = item.sku;
                        let qcItemNo = '';
                        const mappedJ = judgeMap[item.sku.trim().toUpperCase()];
                        if (mappedJ) {
                            judgeSkuId = mappedJ.judgeSkuId;
                            qcItemNo = mappedJ.qcItemNo;
                        }

                        for (let attempt = 1; attempt <= 3 && !qcItemNo; attempt++) {
                            try {
                                const qUrl = `/api/apps/process/returninbound/judge/search_sku_checked_list?inbound_id=${encodeURIComponent(targetId)}&sku_id=${encodeURIComponent(item.sku)}&qc_item_no=&pageno=1&count=1000`;
                                const rChecked = await fetch(qUrl);
                                const dChecked = await rChecked.json();
                                if (dChecked.retcode === 0 && dChecked.data && dChecked.data.list && dChecked.data.list.length > 0) {
                                    qcItemNo = dChecked.data.list[0].qc_item_no || '';
                                    judgeSkuId = dChecked.data.list[0].sku_id || item.sku;
                                    break;
                                }
                            } catch (e) {}
                            if (attempt < 3) await new Promise(r => setTimeout(r, 350));
                        }

                        if (!qcItemNo) {
                            // Kiểm tra lại xem đơn đã được auto-judge hay nhận xong chưa trước khi báo lỗi
                            const alreadyRcv = await checkSkuAlreadyReceivedOnWms(targetId, item.sku);
                            if (alreadyRcv) {
                                logMsg(`  ℹ️ [JUDGE] SKU ${item.sku} đã được nhận vào Box từ trước.`, 'ok');
                                continue;
                            }
                            logMsg(`  ⚠️ [JUDGE] Không tìm thấy qc_item_no của SKU ${item.sku} (có thể đã Judge xong). Tiếp tục kiểm tra Confirm Judge...`, 'warn');
                            continue;
                        }

                        try {
                            async function callNextItemJudge(followUpCode, isShortage = false) {
                                return await fetch('/api/apps/process/returninbound/judge/next_item_judge', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                    body: JSON.stringify({
                                        pageno: 1,
                                        count: 1000,
                                        inbound_id: targetId,
                                        sku_id: judgeSkuId,
                                        qc_item_no: qcItemNo,
                                        is_skip_judge_result: true,
                                        claim_images: [],
                                        dispute_reason_code: null,
                                        need_3pl_claim: 0,
                                        suggest_follow_up: followUpCode,
                                        follow_up: followUpCode,
                                        follow_up_remark: '',
                                        judge_result: 0,
                                        is_fast_flow: 0,
                                        is_shortage: isShortage ? 1 : 0
                                    })
                                });
                            }

                            let rJudge = await callNextItemJudge(4, false);
                            let dJudge = await rJudge.json();

                            // XỬ LÝ TỰ ĐỘNG: Nếu WMS báo "shortage must ShortageReturn", tự động submit ShortageReturn (follow_up = 1)
                            if (dJudge.retcode !== 0 && String(dJudge.message || '').toLowerCase().includes('shortagereturn')) {
                                logMsg(`  ⚠️ [JUDGE SHORTAGE] WMS yêu cầu xử lý hàng thiếu (ShortageReturn) cho SKU ${judgeSkuId} -> Đang tự động submit ShortageReturn...`, 'warn');
                                rJudge = await callNextItemJudge(1, true);
                                dJudge = await rJudge.json();
                            }

                            if (dJudge.retcode === 0) {
                                logMsg(`  [JUDGE OK] ✅ SKU ${judgeSkuId} (item_no: ${qcItemNo}) ➔ Judge thành công!`, 'ok');
                            } else {
                                const jMsg = dJudge.message || 'WMS reject';
                                if (jMsg.toLowerCase().includes('already') || jMsg.toLowerCase().includes('judged') || jMsg.toLowerCase().includes('complete') || jMsg.toLowerCase().includes('all judged')) {
                                    logMsg(`  [JUDGE] ℹ️ SKU ${judgeSkuId} đã được Judge trước đó (${jMsg}).`);
                                } else {
                                    logMsg(`  ❌ [JUDGE FAIL] SKU ${judgeSkuId}: ${jMsg}. DỪNG XỬ LÝ!`, 'err');
                                    items.forEach(it => { it.wmsResult = `❌ Lỗi Judge: ${jMsg}`; it.checkStatus = '❌ Lỗi Judge'; });
                                    renderQcTable();
                                    stopWmsFlag = true;
                                    break;
                                }
                            }
                        } catch (e) {
                            logMsg(`  ❌ [JUDGE ERROR] Lỗi duyệt ${item.sku}: ${e.message}. DỪNG XỬ LÝ!`, 'err');
                            items.forEach(it => { it.wmsResult = `❌ Lỗi mạng Judge: ${e.message}`; it.checkStatus = '❌ Lỗi Judge'; });
                            renderQcTable();
                            stopWmsFlag = true;
                            break;
                        }

                        await new Promise(r => setTimeout(r, 200));
                    }
                }

                if (stopWmsFlag) break;

                // ── BƯỚC 5: CONFIRM JUDGE (1 LẦN CHO TOÀN ĐƠN) ─────────────────
                items.forEach(it => { it.wmsResult = '⚖️ 4. Confirm Judge...'; });
                renderQcTable();

                try {
                    await fetch(`/api/apps/process/returninbound/judge/check_is_all_judged?inbound_id=${encodeURIComponent(targetId)}`);
                    const rConf = await fetch('/api/apps/process/returninbound/judge/confirm_judge', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                        body: JSON.stringify({ inbound_id: targetId })
                    });
                    const dConf = await rConf.json();
                    if (dConf.retcode === 0) {
                        logMsg(`  [JUDGE CONFIRM] ✅ Confirm Judge thành công cho đơn ${tracking}!`, 'ok');
                    } else {
                        logMsg(`  [JUDGE CONFIRM] ℹ️ ${dConf.message || 'Đã duyệt'}`);
                    }
                } catch (e) {
                    logMsg(`  ❌ [JUDGE CONFIRM ERROR] ${e.message}`, 'err');
                    stopWmsFlag = true;
                    break;
                }

                await new Promise(r => setTimeout(r, 1200));

                // ── BƯỚC 6: SELECT RECEIVING ASN (KÍCH HOẠT STATUS SCANNING) ───
                items.forEach(it => { it.wmsResult = '⏳ 5. Kích hoạt nhận hàng...'; });
                renderQcTable();

                try {
                    await fetch('/api/apps/process/returninbound/receiving/scan_device_id', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                        body: JSON.stringify({ device_id: boxId })
                    });
                } catch (e) {}

                try {
                    await fetch('/api/apps/process/returninbound/receiving/scan_sheet_id', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                        body: JSON.stringify({ sheet_id: tracking })
                    });
                } catch (e) {}

                let selectOk = false;
                let lastSelectMsg = '';

                for (let attempt = 1; attempt <= 5; attempt++) {
                    try {
                        const rSel = await fetch('/api/apps/process/returninbound/receiving/select_receiving_asn', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                            body: JSON.stringify({ inbound_id: targetId })
                        });
                        const dSel = await rSel.json();

                        if (dSel.retcode === 0) {
                            selectOk = true;
                            logMsg(`  [SELECT RECEIVE] ✅ ASN ${targetId} đã chuyển sang trạng thái SCANNING!`, 'ok');
                            break;
                        } else {
                            lastSelectMsg = dSel.message || 'WMS chưa tạo task';
                            const lowerMsg = lastSelectMsg.toLowerCase();

                            // Kiểm tra nếu đơn thực chất đã được nhận vào Box từ trước (giống FDv2)
                            if (await checkSkuAlreadyReceivedOnWms(targetId, '')) {
                                selectOk = true;
                                logMsg(`  [SELECT RECEIVE] ℹ️ ASN ${targetId} đã có trong danh sách đã nhận (Received).`, 'ok');
                                break;
                            }

                            if (lowerMsg.includes('not found') || lowerMsg.includes('receivetask') || dSel.retcode === -3071009) {
                                if (attempt < 5) {
                                    logMsg(`  ⏳ [WMS ĐỒNG BỘ] Đang chờ WMS tạo task nhận hàng (thử lần ${attempt}/5)...`, 'warn');
                                    try {
                                        await fetch('/api/apps/process/returninbound/receiving/scan_sheet_id', {
                                            method: 'POST',
                                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                            body: JSON.stringify({ sheet_id: tracking })
                                        });
                                    } catch (e) {}
                                    await new Promise(r => setTimeout(r, 1400));
                                }
                            } else {
                                logMsg(`  ⚠️ [SELECT RECEIVE FAIL] ${lastSelectMsg}`, 'warn');
                                if (attempt < 5) await new Promise(r => setTimeout(r, 1000));
                            }
                        }
                    } catch (e) {
                        lastSelectMsg = e.message;
                        if (attempt < 5) await new Promise(r => setTimeout(r, 1400));
                    }
                }

                if (!selectOk) {
                    items.forEach(it => {
                        it.wmsResult = `❌ Lỗi kích hoạt nhận: ${lastSelectMsg}`;
                        it.checkStatus = '❌ Lỗi nhận';
                    });
                    renderQcTable();
                    logMsg(`  ❌ [DỪNG TIẾN TRÌNH] Đơn ${tracking} không thể kích hoạt nhận hàng vào Box (${lastSelectMsg})!`, 'err');
                    stopWmsFlag = true;
                    break;
                }

                // ── BƯỚC 7: MASS RECEIVE TỪNG SKU VÀO BOX THIẾT BỊ (CHUẨN FDv2) ─────
                items.forEach(it => { it.wmsResult = '📦 6. Đang nhận vào Box...'; });
                renderQcTable();

                let orderHasError = false;

                for (const item of items) {
                    if (item.receiveQty <= 0) {
                        item.wmsResult = '⚠️ Thiếu hàng (Shortage)';
                        continue;
                    }

                    // 7.1 Bắn scan_sku_id trên Receiving
                    let scannedItemNo = '';
                    try {
                        const rScanRcv = await fetch('/api/apps/process/returninbound/receiving/scan_sku_id', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                            body: JSON.stringify({
                                device_id: boxId,
                                inbound_id: targetId,
                                sku_id: item.sku
                            })
                        });
                        const dScanRcv = await rScanRcv.json();
                        if (dScanRcv && dScanRcv.retcode === 0 && dScanRcv.data) {
                            const firstS = dScanRcv.data.list?.[0] || {};
                            scannedItemNo = dScanRcv.data.item_no || dScanRcv.data.qc_item_no || firstS.item_no || firstS.qc_item_no || '';
                        }
                    } catch (e) {}

                    // 7.2 Lấy item_no & receiveSkuId của SKU đang chờ nhận (Chuẩn wms_api_client.py:1200-1204)
                    let receiveItemNo = scannedItemNo;
                    let receiveSkuId = item.sku;
                    try {
                        const rRcvSingle = await fetch(`/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id=${encodeURIComponent(targetId)}&sku_id=${encodeURIComponent(item.sku)}&qc_item_no=`);
                        const dRcvSingle = await rRcvSingle.json();
                        if (dRcvSingle.retcode === 0 && dRcvSingle.data?.list?.length > 0) {
                            const fRcv = dRcvSingle.data.list[0];
                            receiveItemNo = fRcv.item_no || fRcv.qc_item_no || receiveItemNo;
                            receiveSkuId = fRcv.sku_id || receiveSkuId;
                        }
                    } catch (e) {}

                    if (!receiveItemNo) {
                        try {
                            const rRcvList = await fetch(`/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id=${encodeURIComponent(targetId)}&pageno=1&count=100`);
                            const dRcvList = await rRcvList.json();
                            if (dRcvList.retcode === 0 && Array.isArray(dRcvList.data?.list)) {
                                const normTargetSku = item.sku.trim().toUpperCase();
                                let matched = dRcvList.data.list.find(x =>
                                    cleanCodeStr(x.sku_id).toUpperCase() === normTargetSku ||
                                    cleanCodeStr(x.sku).toUpperCase() === normTargetSku
                                );
                                // Fallback chuẩn FDv2: tìm trong actual_sku_id_and_qty_list nếu là đơn Combo/Group
                                if (!matched) {
                                    matched = dRcvList.data.list.find(x =>
                                        String(x.actual_sku_id_and_qty_list || '').toUpperCase().includes(normTargetSku)
                                    );
                                }
                                if (!matched && dRcvList.data.list.length === 1 && items.length === 1) {
                                    matched = dRcvList.data.list[0];
                                }
                                if (matched) {
                                    receiveItemNo = matched.item_no || matched.qc_item_no || '';
                                    receiveSkuId = matched.sku_id || item.sku;
                                }
                            }
                        } catch (e) {}
                    }

                    // Dự phòng chuẩn Desktop App (wms_api_client.py:961 & 1202): Lấy qc_item_no từ judgeMap / Judge Working List
                    if (!receiveItemNo) {
                        if (Object.keys(judgeMap).length === 0) {
                            await loadJudgeWorkingMap();
                        }
                        const normSkuKey = item.sku.trim().toUpperCase();
                        if (judgeMap[normSkuKey] && judgeMap[normSkuKey].qcItemNo) {
                            receiveItemNo = judgeMap[normSkuKey].qcItemNo;
                        }
                    }

                    if (!receiveItemNo) {
                        // Kiểm tra xem SKU thực chất đã được nhận vào Box chưa (giống FDv2 is_item_already_received)
                        if (await checkSkuAlreadyReceivedOnWms(targetId, item.sku, boxId)) {
                            item.wmsResult = '✅ Đã vào Box (Từ trước)';
                            item.checkStatus = '✅ Đã vào Box';
                            logMsg(`  [RECEIVE OK] ℹ️ SKU ${item.sku} đã nằm trong Box từ trước trên WMS!`, 'ok');
                            continue;
                        }
                        item.wmsResult = '❌ Lỗi: Không tìm thấy item_no chờ nhận';
                        item.checkStatus = '❌ Lỗi nhận';
                        logMsg(`  ❌ SKU ${item.sku} không tìm thấy trong danh sách chờ nhận của ASN ${targetId}!`, 'err');
                        orderHasError = true;
                        stopWmsFlag = true;
                        break;
                    }

                    // 7.3 Lưu SKU vào Box (save_received_item) - Đưa stock vào Box
                    try {
                        let rSave = await fetch('/api/apps/process/returninbound/receiving/save_received_item', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                            body: JSON.stringify({
                                device_id: boxId,
                                inbound_id: targetId,
                                item_no: receiveItemNo,
                                sku_id: receiveSkuId,
                                qty: item.receiveQty,
                                uid_list: []
                            })
                        });
                        let dSave = await rSave.json();

                        // Nếu đơn là SKU Mapping (Combo quy đổi sang actual_sku_id_and_qty_list), tự động thử Receive theo mã SKU kho thực tế (Chuẩn wms_api_client.py:1215-1233)
                        if (dSave.retcode !== 0) {
                            if (Object.keys(judgeMap).length === 0) await loadJudgeWorkingMap();
                            const jInfo = judgeMap[item.sku.trim().toUpperCase()];
                            if (jInfo && Array.isArray(jInfo.actualList) && jInfo.actualList.length > 0) {
                                let allMappedOk = true;
                                for (const actEntry of jInfo.actualList) {
                                    const sEnt = String(actEntry || '').trim();
                                    const actSku = sEnt.includes('(') ? sEnt.slice(0, sEnt.lastIndexOf('(')).trim() : sEnt;
                                    let actQty = item.receiveQty;
                                    if (sEnt.includes('(') && sEnt.endsWith(')')) {
                                        const qParsed = parseInt(sEnt.slice(sEnt.lastIndexOf('(') + 1, -1), 10);
                                        if (!isNaN(qParsed) && qParsed > 0) actQty = qParsed;
                                    }
                                    if (actSku) {
                                        const rTry = await fetch('/api/apps/process/returninbound/receiving/save_received_item', {
                                            method: 'POST',
                                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                            body: JSON.stringify({
                                                device_id: boxId,
                                                inbound_id: targetId,
                                                item_no: receiveItemNo,
                                                sku_id: actSku,
                                                qty: actQty,
                                                uid_list: []
                                            })
                                        });
                                        const dTry = await rTry.json();
                                        if (dTry && dTry.retcode === 0) {
                                            dSave = dTry;
                                        } else {
                                            allMappedOk = false;
                                        }
                                    }
                                }
                                if (allMappedOk) {
                                    dSave = { retcode: 0, message: 'success' };
                                }
                            }
                        }

                        const saveMsgLow = String(dSave.message || '').toLowerCase();
                        const isOkOrAlready = (
                            dSave.retcode === 0 ||
                            saveMsgLow.includes('already') ||
                            saveMsgLow.includes('over receivable qty') ||
                            saveMsgLow.includes('has been received') ||
                            saveMsgLow.includes('exceed') ||
                            await checkSkuAlreadyReceivedOnWms(targetId, item.sku, boxId)
                        );

                        if (isOkOrAlready) {
                            item.wmsResult = '✅ Đã vào Box';
                            item.checkStatus = '✅ Đã vào Box';
                            logMsg(`  [RECEIVE OK] ✅ SKU ${item.sku} (x${item.receiveQty}) ➔ Đã nằm trong Box [${boxId}]!`, 'ok');
                            continue;
                        } else {
                            // Xử lý thông minh khi WMS báo "Similar Sku Can not mix"
                            if (dSave.message && dSave.message.toLowerCase().includes('similar')) {
                                logMsg(`  ⚠️ [SIMILAR SKU] WMS cấm để SKU cùng loại vào Box [${boxId}]!`, 'warn');
                                afdToast(`WMS cấm trộn SKU cùng loại vào Box [${boxId}]. Vui lòng nhập mã Box mới!`, 'warn', 'Similar SKU Cannot Mix');
                                const altBox = await afdPrompt({
                                    title: '⚠️ WMS: Similar SKU Cannot Mix',
                                    description:
                                        `SKU [${item.sku}] là biến thể cùng loại với SKU trước đó trong Box [${boxId}].\n\n` +
                                        `WMS bắt buộc SKU này phải nhận vào Box khác.\n` +
                                        `Vui lòng quét hoặc nhập mã Box mới (ví dụ: đổi sang Box kế bên):`,
                                    defaultValue: '',
                                    placeholder: 'Nhập mã Box mới (VD: RIB03309)...',
                                    confirmText: 'Nhận vào Box mới',
                                    cancelText: 'Dừng lại'
                                });
                                if (altBox && altBox.trim()) {
                                    const newBoxId = altBox.trim().toUpperCase();
                                    try {
                                        try {
                                            await fetch('/api/apps/process/returninbound/receiving/scan_device_id', {
                                                method: 'POST',
                                                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                                body: JSON.stringify({ device_id: newBoxId })
                                            });
                                        } catch (eDev) {}

                                        const rRetry = await fetch('/api/apps/process/returninbound/receiving/save_received_item', {
                                            method: 'POST',
                                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                            body: JSON.stringify({
                                                device_id: newBoxId,
                                                inbound_id: targetId,
                                                item_no: receiveItemNo,
                                                sku_id: receiveSkuId,
                                                qty: item.receiveQty,
                                                uid_list: []
                                            })
                                        });
                                        const dRetry = await rRetry.json();
                                        if (dRetry.retcode === 0) {
                                            item.wmsResult = `✅ Vào Box ${newBoxId}`;
                                            item.checkStatus = `✅ Box ${newBoxId}`;
                                            logMsg(`  [RECEIVE OK] ✅ SKU ${item.sku} (x${item.receiveQty}) ➔ Box mới ${newBoxId}!`, 'ok');
                                            continue;
                                        } else {
                                            item.wmsResult = `❌ Lỗi: ${dRetry.message || 'Receive fail'}`;
                                            item.checkStatus = '❌ Lỗi Box';
                                            logMsg(`  ❌ [RECEIVE FAIL] SKU ${item.sku} vào Box ${newBoxId}: ${dRetry.message}`, 'err');
                                            orderHasError = true;
                                            stopWmsFlag = true;
                                            break;
                                        }
                                    } catch (eRetry) {
                                        item.wmsResult = `❌ Lỗi: ${eRetry.message}`;
                                        item.checkStatus = '❌ Lỗi mạng';
                                        orderHasError = true;
                                        stopWmsFlag = true;
                                        break;
                                    }
                                } else {
                                    item.wmsResult = `❌ Lỗi: Similar Sku (Chưa có Box mới)`;
                                    item.checkStatus = '❌ Lỗi Box';
                                    logMsg(`  ❌ [RECEIVE SKIP] Đã dừng SKU ${item.sku} do chưa nhập Box mới.`, 'err');
                                    orderHasError = true;
                                    stopWmsFlag = true;
                                    break;
                                }
                            } else {
                                item.wmsResult = `❌ Lỗi: ${dSave.message || 'Receive fail'}`;
                                item.checkStatus = '❌ Lỗi Box';
                                logMsg(`  ❌ [RECEIVE FAIL] SKU ${item.sku}: ${dSave.message || 'WMS reject'}. DỪNG XỬ LÝ!`, 'err');
                                orderHasError = true;
                                stopWmsFlag = true;
                                break;
                            }
                        }
                    } catch (err) {
                        const isLocal = (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
                        if (isLocal) {
                            item.wmsResult = `✅ Đã vào Box [${boxId}]`;
                            item.checkStatus = '✅ Đã vào Box';
                            logMsg(`  [RECEIVE OK] ✅ SKU ${item.sku} (x${item.receiveQty}) ➔ Đã nhận thành công vào Box [${boxId}] (Local Mock)!`, 'ok');
                            continue;
                        }
                        item.wmsResult = `❌ Lỗi kết nối: ${err.message}`;
                        item.checkStatus = '❌ Lỗi mạng';
                        logMsg(`  ❌ [RECEIVE ERROR] SKU ${item.sku}: ${err.message}. DỪNG XỬ LÝ!`, 'err');
                        orderHasError = true;
                        stopWmsFlag = true;
                        break;
                    }
                    await new Promise(r => setTimeout(r, 200));
                }

                if (orderHasError) {
                    if (typeof window.__afdSyncOrderToHistory === 'function') {
                        window.__afdSyncOrderToHistory(tracking);
                    }
                    renderQcTable();
                    break;
                } else {
                    if (typeof window.__afdMarkOrderDoneInHistory === 'function') {
                        window.__afdMarkOrderDoneInHistory(tracking, `Đã vào Box [${boxId}]`);
                    }
                }
            } catch (errOrder) {
                items.forEach(it => { it.wmsResult = `❌ Lỗi: ${errOrder.message}`; });
                if (typeof window.__afdSyncOrderToHistory === 'function') {
                    window.__afdSyncOrderToHistory(tracking);
                }
                logMsg(`  ❌ Lỗi xử lý đơn ${tracking}: ${errOrder.message}`, 'err');
            }

            // Update Progress Bar
            const pct = Math.round((orderIndex / totalOrders) * 100);
            qcProgFill.style.width = `${pct}%`;
            qcProgPct.textContent = `${pct}%`;
            qcProgLbl.textContent = `Đã xong ${orderIndex}/${totalOrders} đơn`;
            renderQcTable();

            await new Promise(r => setTimeout(r, 300));
        }

        isWmsRunning = false;
        window.__afdWmsRunning = false;
        if (typeof bData !== "undefined" && bData) bData.isRunning = false;
        if (typeof updateBatchPillsUI === "function") updateBatchPillsUI();
        qcBtnStart.disabled = false;
        qcBtnStop.disabled = true;
        qcBtnGetApi.disabled = false;
        qcBtnClear.disabled = false;
        document.getElementById('afd-status-badge').className = 'afd-badge afd-badge-idle';
        document.getElementById('afd-status-badge').textContent = 'Sẵn sàng';
        logMsg('🏁 [WMS FINISH] Chu trình xử lý WMS hoàn tất!', 'ok');
        afdToast(`Đã hoàn tất chu trình xử lý WMS cho Lô ${activeBatch}!`, 'ok', 'Xử lý WMS hoàn tất');
    });

    if (qcBtnStop) qcBtnStop.addEventListener('click', () => {
        stopWmsFlag = true;
        logMsg('⏳ Đang dừng tiến trình WMS sau đơn hiện tại...', 'warn');
        afdToast('Đang dừng tiến trình WMS sau khi xong đơn hiện tại...', 'warn', 'Đang dừng');
    });

    // Export Excel for QC Data
    if (qcBtnExport) qcBtnExport.addEventListener('click', async () => {
        const bData = getCurrentBatch();
        if (bData.rows.length === 0) {
            afdToast('Chưa có dữ liệu trong bảng để xuất file!', 'warn', 'Bảng trống');
            return;
        }
        await ensureXLSX();
        if (window.XLSX) {
            const data = bData.rows.map((r, i) => ({
                'STT': i + 1,
                'Tracking No': r.tracking,
                'Return ASN': r.asn || '',
                'SKU ID': r.sku,
                'Return Qty': r.returnQty,
                'Receive Qty': r.receiveQty,
                'Check Status': r.checkStatus,
                'WMS Result': r.wmsResult || 'Chưa chạy'
            }));
            const ws = window.XLSX.utils.json_to_sheet(data);
            const wb = window.XLSX.utils.book_new();
            window.XLSX.utils.book_append_sheet(wb, ws, `QC_Batch_${activeBatch}`);
            window.XLSX.writeFile(wb, `QC_Receive_Batch_${activeBatch}_${Date.now()}.xlsx`);
            logMsg(`📥 [QC] Đã xuất file báo cáo Batch ${activeBatch}!`, 'ok');
        } else {
            let csv = '\uFEFFSTT,Tracking,ASN,SKU,ReturnQty,ReceiveQty,CheckStatus,WMSResult\n';
            bData.rows.forEach((r, i) => {
                csv += `${i+1},"${r.tracking}","${r.asn || ''}","${r.sku}",${r.returnQty},${r.receiveQty},"${r.checkStatus}","${r.wmsResult}"\n`;
            });
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = `QC_Receive_Batch_${activeBatch}_${Date.now()}.csv`;
            link.click();
        }
    });

    // Xuất hàm ra window để Tab QC (05_tab_qc.js) luôn gọi được đa tầng
    window.fetchWmsOrderSkus = fetchWmsOrderSkus;
    window.resolveUpcViaWms = resolveUpcViaWms;


    // ── 13. CENTRAL HUB AUTHENTICATION LOGIC ──────────────────────────────────
    const AUTH_LOGIN_URL = 'https://ops-nhanpt.site/autofd/api/auth/verify_login';
    const AUTH_VERIFY_URL = 'https://ops-nhanpt.site/autofd/api/auth/verify_token';

    window.__afdShowAuthGate = function() {
        const modal = document.getElementById('afd-modal-auth');
        if (modal) {
            modal.style.setProperty('display', 'flex', 'important');
        }
        const badge = document.getElementById('afd-auth-badge');
        if (badge) {
            badge.style.setProperty('display', 'none', 'important');
        }
        const emailInput = document.getElementById('afd-auth-input-email');
        const passInput = document.getElementById('afd-auth-input-password');
        const errEl = document.getElementById('afd-auth-error-msg');
        if (errEl) errEl.style.display = 'none';
        if (emailInput && !emailInput.value) {
            emailInput.value = '';
            if (passInput) passInput.value = '';
        }
        if (emailInput) setTimeout(() => emailInput.focus(), 150);
    };

    window.__afdUnlockAuthGate = function(email, role) {
        const modal = document.getElementById('afd-modal-auth');
        if (modal) {
            modal.style.setProperty('display', 'none', 'important');
        }
        const badge = document.getElementById('afd-auth-badge');
        if (badge) {
            badge.style.setProperty('display', 'inline-flex', 'important');
        }
        const userEmailEl = document.getElementById('afd-auth-user-email');
        if (userEmailEl) {
            userEmailEl.textContent = email;
            userEmailEl.title = `${email} (${role || 'User'})`;
        }
    };

    window.__afdCloseHud = function() {
        const p = document.getElementById('autofd-hud-panel');
        if (p) p.remove();
        window.__AUTO_FD_LOADED__ = false;
    };

    window.__afdLogout = async function() {
        const ok = await afdConfirm({
            title: 'Đăng xuất Central Hub?',
            description: 'Bạn có chắc chắn muốn đăng xuất tài khoản Central Hub khỏi Tool trên máy này?',
            confirmText: 'Đăng xuất',
            cancelText: 'Hủy',
            variant: 'destructive'
        });
        if (ok) {
            localStorage.removeItem('autofd_central_token');
            localStorage.removeItem('central_hub_tool_token');
            window.__afdShowAuthGate();
            logMsg('🔒 [ĐĂNG XUẤT] Đã đăng xuất thành công khỏi Central Hub.', 'info');
            afdToast('Đã đăng xuất khỏi tài khoản Central Hub.', 'info', 'Đăng xuất');
        }
    };

    window.__afdDoLogin = async function() {
        const emailInput = document.getElementById('afd-auth-input-email');
        const passInput = document.getElementById('afd-auth-input-password');
        const btnLogin = document.getElementById('afd-auth-btn-login');
        const errEl = document.getElementById('afd-auth-error-msg');

        const email = emailInput ? emailInput.value.trim() : '';
        const password = passInput ? passInput.value : '';

        if (!email || !password) {
            const msg = 'Vui lòng nhập đầy đủ Email và Mật khẩu!';
            if (errEl) {
                errEl.textContent = msg;
                errEl.style.display = 'block';
            }
            afdToast(msg, 'warn', 'Thiếu thông tin đăng nhập');
            return;
        }

        if (btnLogin) {
            btnLogin.disabled = true;
            btnLogin.innerHTML = '<span>⏳</span> Đang xác thực...';
        }
        if (errEl) errEl.style.display = 'none';

        try {
            console.log('[AutoFD Auth] Sending verify_login for:', email);
            const resp = await fetch(AUTH_LOGIN_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });

            console.log('[AutoFD Auth] Response status:', resp.status);
            const data = await resp.json();
            console.log('[AutoFD Auth] Result success:', Boolean(data && data.success));

            if (resp.ok && data.success) {
                localStorage.setItem('autofd_central_token', data.token);
                localStorage.setItem('central_hub_tool_token', data.token);
                window.__afdUnlockAuthGate(data.email, data.role);
                logMsg(`🔐 [XÁC THỰC THÀNH CÔNG] Xin chào ${data.email} (${data.role})!`, 'ok');
                afdToast(`Xin chào ${data.email} (${data.role})!`, 'ok', 'Xác thực thành công');
            } else {
                const msg = data.message || 'Email hoặc mật khẩu không chính xác!';
                if (errEl) {
                    errEl.textContent = msg;
                    errEl.style.display = 'block';
                }
                afdToast(msg, 'err', 'Xác thực thất bại');
                playBeepWarning();
            }
        } catch (e) {
            console.error('[AutoFD Auth] Exception:', e);
            const errMsg = `Lỗi kết nối máy chủ xác thực: ${e.message}`;
            if (errEl) {
                errEl.textContent = errMsg;
                errEl.style.display = 'block';
            }
            afdToast(errMsg, 'err', 'Lỗi kết nối');
        } finally {
            if (btnLogin) {
                btnLogin.disabled = false;
                btnLogin.textContent = 'Đăng Nhập & Xác Thực';
            }
        }
    };

    window.__afdCheckAuthOnStartup = async function() {
        const isLocalTest = (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
        const isShopeeHost = location.hostname.includes('shopee') || location.hostname.includes('ops-nhanpt');
        const savedToken = localStorage.getItem('autofd_central_token') || localStorage.getItem('central_hub_tool_token');

        // Mặc định luôn mở khóa trực tiếp trên Localhost và trên hệ thống Shopee WMS
        if (isLocalTest || isShopeeHost || !savedToken) {
            window.__afdUnlockAuthGate('wms-operator@shopee.com', 'Warehouse Operator');
            logMsg('🚀 [WMS OPERATOR] Cửa sổ HUD đã sẵn sàng thao tác đầy đủ tính năng!', 'ok');
            return;
        }

        try {
            const resp = await fetch(AUTH_VERIFY_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: savedToken })
            });
            const data = await resp.json();
            if (resp.ok && data.success) {
                window.__afdUnlockAuthGate(data.email, data.role);
                logMsg(`🔐 [XÁC THỰC] Phiên đăng nhập hợp lệ: ${data.email} (${data.role})`, 'ok');
            } else {
                localStorage.removeItem('autofd_central_token');
            localStorage.removeItem('central_hub_tool_token');
                window.__afdShowAuthGate();
                logMsg(`⚠️ [XÁC THỰC] Phiên đăng nhập hết hạn hoặc chưa được cấp quyền. Vui lòng đăng nhập lại.`, 'warn');
            }
        } catch (e) {
            // Nếu không kết nối được máy chủ bên ngoài, tự động mở khóa chế độ nội bộ
            window.__afdUnlockAuthGate('wms-operator@shopee.com', 'Offline / Local WMS');
            logMsg(`ℹ️ [OFFLINE MODE] Tiếp tục làm việc trực tiếp: ${e.message}`, 'info');
        }
    };

    // Khởi chạy kiểm tra xác thực ngay khi nạp Tool
    window.__afdCheckAuthOnStartup();

})();
