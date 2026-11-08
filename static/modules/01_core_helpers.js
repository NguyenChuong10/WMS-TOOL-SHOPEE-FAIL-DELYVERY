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

