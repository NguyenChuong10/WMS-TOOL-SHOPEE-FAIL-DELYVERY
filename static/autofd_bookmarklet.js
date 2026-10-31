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

            const response = await origFetch.apply(this, args);

            if (url.includes('/api/apps/process/returninbound/')) {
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

    // Nhận diện kho của đơn cho Arriving và trả về { wh, scanResp } (Chuẩn FDv2)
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
                    if (whList.includes('VNDB') || inb.includes('RIVNDB')) return { wh: 'VNDB', scanResp: resp1 };
                    if (whList.includes('VNDL') || inb.includes('RIVNDL')) return { wh: 'VNDL', scanResp: resp1 };
                    if (whList.length > 0) return { wh: String(whList[0]).toUpperCase(), scanResp: resp1 };
                    return { wh: firstWh, scanResp: resp1 };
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
                    return { wh: 'VNDB', scanResp: await rb.json() };
                } catch (e) {
                    return { wh: 'VNDB', scanResp: resp1 };
                }
            } else if (msg.includes('belongs to vndl')) {
                await switchWarehouse('VNDL');
                try {
                    const rl = await fetch(url, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-csrftoken': getCsrfToken() },
                        body: JSON.stringify({ sheet_id: tracking, wh_code: 'VNDL' })
                    });
                    return { wh: 'VNDL', scanResp: await rl.json() };
                } catch (e) {
                    return { wh: 'VNDL', scanResp: resp1 };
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
                    if (whList2.includes('VNDB') || inb2.includes('RIVNDB')) return { wh: 'VNDB', scanResp: resp2 };
                    if (whList2.includes('VNDL') || inb2.includes('RIVNDL')) return { wh: 'VNDL', scanResp: resp2 };
                    if (whList2.length > 0) return { wh: String(whList2[0]).toUpperCase(), scanResp: resp2 };
                    return { wh: altWh, scanResp: resp2 };
                }
            }
        } catch (e) {}

        return { wh: firstWh, scanResp: resp1 };
    }

    // Nhận diện kho của đơn cho QC / Receiving (Chuẩn FDv2)
    async function detectOrderWarehouse(tracking, knownAsn = '', preferredWh = '') {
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

    // ── 6. TẠO GIAO DIỆN FLOATING HUD PANEL (TAILWIND CSS + SHADCN/UI DESIGN SYSTEM) ──
    const hud = document.createElement('div');
    hud.id = 'autofd-hud-panel';
    hud.innerHTML = `
        <style>
            @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap');

            #autofd-hud-panel {
                --sh-bg: #09090b;
                --sh-card: #121215;
                --sh-popover: #141418;
                --sh-muted: #18181b;
                --sh-accent: #27272a;
                --sh-border: #27272a;
                --sh-border-subtle: #1f1f23;
                --sh-input: #27272a;
                --sh-fg: #fafafa;
                --sh-muted-fg: #a1a1aa;
                --sh-primary: #ea580c;
                --sh-primary-hover: #f97316;
                --sh-ring: rgba(249, 115, 22, 0.35);

                position: fixed;
                top: 20px;
                right: 20px;
                width: 830px;
                min-width: 600px;
                max-width: 98vw;
                height: 660px;
                min-height: 440px;
                max-height: 96vh;
                resize: both;
                overflow: hidden;
                background: var(--sh-bg);
                color: var(--sh-fg);
                border: 1px solid var(--sh-border);
                border-radius: 12px;
                box-shadow: 0 25px 60px -12px rgba(0, 0, 0, 0.82), 0 0 0 1px rgba(255, 255, 255, 0.05);
                font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                font-size: 12.5px;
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
                top: 8px !important;
                left: 8px !important;
                right: 8px !important;
                bottom: 8px !important;
                width: calc(100vw - 16px) !important;
                height: calc(100vh - 16px) !important;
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
                box-shadow: 0 12px 30px rgba(0, 0, 0, 0.75);
                border-radius: 10px !important;
            }
            #autofd-hud-panel.afd-minimized .afd-header {
                border-bottom: none !important;
                border-radius: 9px !important;
            }
            #autofd-hud-panel.afd-minimized .afd-tabs,
            #autofd-hud-panel.afd-minimized #afd-hud-notif-bar,
            #autofd-hud-panel.afd-minimized #afd-body-content,
            #autofd-hud-panel.afd-minimized .afd-log-section,
            #autofd-hud-panel.afd-minimized .afd-modal-overlay {
                display: none !important;
            }

            /* Header (shadcn/ui Top App Bar) */
            #autofd-hud-panel .afd-header {
                background: linear-gradient(180deg, #141418 0%, #0d0d10 100%);
                padding: 9px 14px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                cursor: move;
                font-weight: 700;
                font-size: 13px;
                color: #fafafa;
                border-bottom: 1px solid var(--sh-border);
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-header-title {
                display: flex;
                align-items: center;
                gap: 9px;
            }
            #autofd-hud-panel .afd-brand-icon {
                width: 26px;
                height: 26px;
                border-radius: 7px;
                background: linear-gradient(135deg, #ea580c, #c2410c);
                display: inline-flex;
                align-items: center;
                justify-content: center;
                font-size: 14px;
                box-shadow: 0 2px 8px rgba(234, 88, 12, 0.4);
                border: 1px solid rgba(255, 255, 255, 0.18);
            }
            #autofd-hud-panel .afd-header-actions {
                display: flex;
                align-items: center;
                gap: 4px;
            }
            #autofd-hud-panel .afd-header-actions button {
                background: transparent;
                border: 1px solid transparent;
                color: #a1a1aa;
                cursor: pointer;
                font-size: 13.5px;
                width: 26px;
                height: 26px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                border-radius: 6px;
                transition: all 0.15s ease;
            }
            #autofd-hud-panel .afd-header-actions button:hover {
                background: var(--sh-accent);
                color: #fafafa;
                border-color: #3f3f46;
            }
            #autofd-hud-panel #afd-btn-close:hover {
                background: rgba(239, 68, 68, 0.2);
                color: #fca5a5;
                border-color: rgba(239, 68, 68, 0.4);
            }

            /* shadcn/ui Status Badge */
            #autofd-hud-panel .afd-badge {
                padding: 2px 8px;
                border-radius: 9999px;
                font-size: 10.5px;
                font-weight: 600;
                letter-spacing: 0.02em;
                display: inline-flex;
                align-items: center;
                gap: 5px;
                border: 1px solid transparent;
            }
            #autofd-hud-panel .afd-badge::before {
                content: '';
                width: 6px;
                height: 6px;
                border-radius: 9999px;
                background: currentColor;
            }
            #autofd-hud-panel .afd-badge-idle {
                background: rgba(39, 39, 42, 0.8);
                color: #d4d4d8;
                border-color: #3f3f46;
            }
            #autofd-hud-panel .afd-badge-running {
                background: rgba(16, 185, 129, 0.15);
                color: #34d399;
                border-color: rgba(16, 185, 129, 0.35);
            }
            #autofd-hud-panel .afd-badge-paused {
                background: rgba(245, 158, 11, 0.15);
                color: #fbbf24;
                border-color: rgba(245, 158, 11, 0.35);
            }

            /* Top Navigation Tabs (shadcn/ui Segmented TabsList) */
            #autofd-hud-panel .afd-tabs {
                display: flex;
                gap: 4px;
                background: #121215;
                padding: 4px;
                margin: 8px 14px 2px 14px;
                border-radius: 8px;
                border: 1px solid var(--sh-border);
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-tab-btn {
                flex: 1;
                padding: 6.5px 12px;
                background: transparent;
                border: 1px solid transparent;
                border-radius: 6px;
                color: var(--sh-muted-fg);
                font-size: 12px;
                font-weight: 600;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 6px;
                transition: all 0.15s ease;
            }
            #autofd-hud-panel .afd-tab-btn:hover {
                color: var(--sh-fg);
                background: rgba(255, 255, 255, 0.03);
            }
            #autofd-hud-panel .afd-tab-btn.active {
                color: #fafafa;
                background: #27272a;
                border-color: #3f3f46;
                box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
            }
            #autofd-hud-panel .afd-tab-btn.active span:first-child {
                transform: scale(1.08);
            }

            /* ── SHADCN/UI GLOBAL NOTIFICATION BAR & TOAST STACK ── */
            @keyframes afdSlideDown {
                from { opacity: 0; transform: translateY(-6px); }
                to { opacity: 1; transform: translateY(0); }
            }
            @keyframes afdToastIn {
                from { opacity: 0; transform: translateX(18px) scale(0.96); }
                to { opacity: 1; transform: translateX(0) scale(1); }
            }
            @keyframes afdToastProgress {
                from { width: 100%; }
                to { width: 0%; }
            }
            #autofd-hud-panel #afd-hud-notif-bar {
                display: none;
                margin: 4px 14px 0 14px;
                padding: 7px 11px;
                border-radius: 8px;
                font-size: 11.5px;
                font-weight: 500;
                line-height: 1.4;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                border: 1px solid var(--sh-border);
                background: var(--sh-card);
                animation: afdSlideDown 0.18s ease forwards;
                flex-shrink: 0;
            }
            #autofd-hud-panel #afd-toast-viewport {
                position: absolute;
                top: 48px;
                right: 14px;
                z-index: 10005;
                display: flex;
                flex-direction: column;
                gap: 6px;
                width: 340px;
                max-width: calc(100% - 28px);
                pointer-events: none;
            }
            #autofd-hud-panel .afd-shadcn-toast {
                pointer-events: auto;
                position: relative;
                overflow: hidden;
                background: rgba(20, 20, 24, 0.96);
                backdrop-filter: blur(12px);
                border: 1px solid #3f3f46;
                border-radius: 9px;
                padding: 9px 11px;
                box-shadow: 0 14px 30px -6px rgba(0, 0, 0, 0.7);
                display: flex;
                align-items: flex-start;
                gap: 9px;
                color: #fafafa;
                animation: afdToastIn 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
            }
            #autofd-hud-panel .afd-shadcn-toast-icon {
                width: 20px;
                height: 20px;
                border-radius: 6px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                font-size: 11px;
                font-weight: 800;
                flex-shrink: 0;
                margin-top: 1px;
            }
            #autofd-hud-panel .afd-shadcn-toast-close {
                background: transparent;
                border: none;
                color: #71717a;
                cursor: pointer;
                font-size: 12px;
                padding: 2px 4px;
                border-radius: 4px;
                line-height: 1;
            }
            #autofd-hud-panel .afd-shadcn-toast-close:hover {
                color: #fafafa;
                background: rgba(255, 255, 255, 0.08);
            }

            /* Body & Panels */
            #autofd-hud-panel .afd-body {
                padding: 8px 14px 10px 14px;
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

            /* Control Bars & Inputs (shadcn/ui Input & Select) */
            #autofd-hud-panel .afd-row {
                display: flex;
                gap: 8px;
                align-items: center;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-input {
                background: #121215;
                border: 1px solid var(--sh-input);
                color: var(--sh-fg);
                border-radius: 6px;
                padding: 6px 10px;
                font-size: 12px;
                outline: none;
                flex: 1;
                font-family: inherit;
                box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
                transition: border-color 0.15s ease, box-shadow 0.15s ease;
            }
            #autofd-hud-panel .afd-input::placeholder {
                color: #71717a;
            }
            #autofd-hud-panel .afd-input:focus {
                border-color: var(--sh-primary-hover);
                box-shadow: 0 0 0 2px var(--sh-ring);
            }
            #autofd-hud-panel select.afd-input { cursor: pointer; }

            /* shadcn/ui Button Variants */
            #autofd-hud-panel .afd-btn {
                background: #18181b;
                color: #f4f4f5;
                border: 1px solid #27272a;
                padding: 6px 11px;
                border-radius: 6px;
                font-size: 11.5px;
                font-weight: 600;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 5px;
                transition: all 0.15s ease;
                white-space: nowrap;
                box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
            }
            #autofd-hud-panel .afd-btn:hover:not(:disabled) {
                background: #27272a;
                border-color: #3f3f46;
            }
            #autofd-hud-panel .afd-btn:active:not(:disabled) {
                transform: translateY(0.5px);
            }
            #autofd-hud-panel .afd-btn:disabled { opacity: 0.45; cursor: not-allowed; }
            #autofd-hud-panel .afd-btn-primary {
                background: linear-gradient(180deg, #f97316 0%, #ea580c 100%);
                border-color: #c2410c;
                color: #ffffff;
                box-shadow: 0 1px 3px rgba(234, 88, 12, 0.35);
            }
            #autofd-hud-panel .afd-btn-primary:hover:not(:disabled) {
                background: linear-gradient(180deg, #fb923c 0%, #f97316 100%);
                border-color: #ea580c;
            }
            #autofd-hud-panel .afd-btn-success {
                background: linear-gradient(180deg, #10b981 0%, #059669 100%);
                border-color: #047857;
                color: #ffffff;
                box-shadow: 0 1px 3px rgba(16, 185, 129, 0.3);
            }
            #autofd-hud-panel .afd-btn-success:hover:not(:disabled) {
                background: linear-gradient(180deg, #34d399 0%, #10b981 100%);
            }
            #autofd-hud-panel .afd-btn-danger {
                background: rgba(239, 68, 68, 0.14);
                border-color: rgba(239, 68, 68, 0.35);
                color: #fca5a5;
            }
            #autofd-hud-panel .afd-btn-danger:hover:not(:disabled) {
                background: #dc2626;
                border-color: #b91c1c;
                color: #ffffff;
            }

            /* Stats Counter (shadcn/ui Metric Cards) */
            #autofd-hud-panel .afd-stat-bar {
                display: flex;
                gap: 6px;
                background: #121215;
                padding: 7px 10px;
                border-radius: 8px;
                border: 1px solid var(--sh-border);
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-stat-item {
                flex: 1;
                display: flex;
                flex-direction: column;
                align-items: center;
                padding: 2px 4px;
                border-radius: 6px;
                transition: background 0.15s ease;
            }
            #autofd-hud-panel .afd-stat-item:hover {
                background: rgba(255, 255, 255, 0.03);
            }
            #autofd-hud-panel .afd-stat-val {
                font-size: 16.5px;
                font-weight: 800;
                font-family: 'JetBrains Mono', monospace;
                color: #fb923c;
                line-height: 1.2;
            }
            #autofd-hud-panel .afd-stat-lbl {
                font-size: 10.5px;
                color: var(--sh-muted-fg);
                text-transform: uppercase;
                font-weight: 700;
                letter-spacing: 0.03em;
                margin-top: 2px;
            }

            /* Batch Sub-tabs (shadcn/ui Pills) */
            #autofd-hud-panel .afd-batch-nav {
                display: flex;
                gap: 4px;
                align-items: center;
                background: #121215;
                padding: 3.5px 6px;
                border-radius: 7px;
                border: 1px solid var(--sh-border);
                overflow-x: auto;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-batch-pill {
                padding: 3px 9px;
                font-size: 11px;
                font-weight: 600;
                border-radius: 5px;
                background: transparent;
                border: 1px solid transparent;
                color: var(--sh-muted-fg);
                cursor: pointer;
                transition: all 0.15s ease;
            }
            #autofd-hud-panel .afd-batch-pill:hover {
                color: var(--sh-fg);
                background: rgba(255, 255, 255, 0.04);
            }
            #autofd-hud-panel .afd-batch-pill.active {
                background: var(--sh-primary);
                color: #ffffff;
                border-color: #c2410c;
                box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
            }
            #autofd-hud-panel .afd-batch-pill-add {
                padding: 2.5px 8px;
                font-size: 11px;
                font-weight: 600;
                border-radius: 5px;
                background: #18181b;
                border: 1px dashed #3f3f46;
                color: #d4d4d8;
                cursor: pointer;
                transition: all 0.15s ease;
            }
            #autofd-hud-panel .afd-batch-pill-add:hover { background: #27272a; color: #fff; border-color: #52525b; }

            /* Table Wrap (shadcn/ui Data Table) */
            #autofd-hud-panel .afd-table-wrap {
                flex: 1 1 180px;
                min-height: 140px;
                overflow-y: auto;
                border: 1px solid var(--sh-border);
                border-radius: 8px;
                background: #09090b;
            }
            #autofd-hud-panel table {
                width: 100%;
                border-collapse: collapse;
                font-size: 12px;
            }
            #autofd-hud-panel th {
                background: #141418;
                color: #a1a1aa;
                padding: 7px 8px;
                text-align: left;
                position: sticky;
                top: 0;
                font-weight: 600;
                font-size: 11px;
                text-transform: uppercase;
                letter-spacing: 0.03em;
                border-bottom: 1px solid var(--sh-border);
                z-index: 2;
                user-select: text !important;
            }
            #autofd-hud-panel td {
                padding: 5.5px 8px;
                border-bottom: 1px solid #18181b;
                color: #e4e4e7;
                font-family: 'JetBrains Mono', monospace;
                user-select: text !important;
            }
            #autofd-hud-panel tr:hover td { background: rgba(255, 255, 255, 0.035); }
            #autofd-hud-panel .row-blocked td { background: rgba(239, 68, 68, 0.16) !important; color: #fca5a5 !important; }
            #autofd-hud-panel .row-ok td { background: rgba(16, 185, 129, 0.08) !important; }
            #autofd-hud-panel .row-err td { background: rgba(239, 68, 68, 0.12) !important; }
            #autofd-hud-panel .btn-del-row {
                background: transparent;
                border: none;
                color: #71717a;
                cursor: pointer;
                font-size: 12px;
                padding: 2px 5px;
                border-radius: 4px;
                user-select: none;
                transition: all 0.15s ease;
            }
            #autofd-hud-panel .btn-del-row:hover { background: rgba(239, 68, 68, 0.2); color: #fca5a5; }

            /* Progress Bar */
            #autofd-hud-panel .afd-progress-box {
                display: flex;
                flex-direction: column;
                gap: 4px;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-progress-bar {
                height: 6px;
                background: #18181b;
                border-radius: 9999px;
                overflow: hidden;
                border: 1px solid #27272a;
            }
            #autofd-hud-panel .afd-progress-fill {
                height: 100%;
                width: 0%;
                background: linear-gradient(90deg, #f97316, #10b981);
                transition: width 0.22s ease;
            }

            /* Log Console Section */
            #autofd-hud-panel .afd-log-section {
                display: flex;
                flex-direction: column;
                gap: 4px;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-log-resizer {
                height: 8px;
                cursor: ns-resize;
                display: flex;
                align-items: center;
                justify-content: center;
                margin: 1px 0;
                user-select: none;
                -webkit-user-select: none;
            }
            #autofd-hud-panel .afd-resizer-handle {
                width: 44px;
                height: 3px;
                background: #27272a;
                border-radius: 9999px;
                transition: background 0.15s, width 0.15s;
            }
            #autofd-hud-panel .afd-log-resizer:hover .afd-resizer-handle {
                background: #f97316;
                width: 68px;
            }
            #autofd-hud-panel .afd-log-box {
                background: #050507;
                border: 1px solid var(--sh-border);
                border-radius: 7px;
                padding: 6px 10px;
                height: 92px;
                min-height: 45px;
                max-height: 480px;
                overflow-y: auto;
                resize: vertical;
                font-family: "JetBrains Mono", Consolas, monospace;
                font-size: 11.5px;
                color: #a1a1aa;
                line-height: 1.48;
                user-select: text !important;
            }
            #autofd-hud-panel .afd-log-line { word-break: break-all; }
            #autofd-hud-panel .afd-log-line.ok { color: #34d399; }
            #autofd-hud-panel .afd-log-line.warn { color: #fbbf24; }
            #autofd-hud-panel .afd-log-line.err { color: #f87171; }
            #autofd-hud-panel .afd-log-line.info { color: #38bdf8; }

            /* Modal Overlay & shadcn/ui Dialogs */
            #autofd-hud-panel .afd-modal-overlay {
                position: absolute;
                top: 0;
                left: 0;
                right: 0;
                bottom: 0;
                background: rgba(9, 9, 11, 0.80);
                backdrop-filter: blur(6px);
                z-index: 10000;
                display: flex;
                align-items: center;
                justify-content: center;
                padding: 16px;
            }
            #autofd-hud-panel .afd-modal-dialog {
                background: #09090b;
                border: 1px solid #27272a;
                border-radius: 12px;
                width: 100%;
                max-width: 520px;
                box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.9);
                display: flex;
                flex-direction: column;
                overflow: hidden;
            }
            #autofd-hud-panel .afd-modal-header {
                padding: 12px 16px;
                background: #121215;
                border-bottom: 1px solid #27272a;
                display: flex;
                align-items: center;
                justify-content: space-between;
                font-weight: 700;
                font-size: 13px;
                color: #fafafa;
                user-select: none;
            }
            #autofd-hud-panel .afd-btn-icon {
                background: transparent;
                border: none;
                color: #a1a1aa;
                font-size: 16px;
                cursor: pointer;
                width: 26px;
                height: 26px;
                border-radius: 6px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
            }
            #autofd-hud-panel .afd-btn-icon:hover {
                background: #27272a;
                color: #fafafa;
            }
            #autofd-hud-panel .afd-modal-body {
                padding: 16px;
                display: flex;
                flex-direction: column;
            }
            #autofd-hud-panel .afd-modal-footer {
                padding: 10px 16px;
                background: #121215;
                border-top: 1px solid #27272a;
                display: flex;
                justify-content: space-between;
                align-items: center;
                user-select: none;
            }
            #autofd-hud-panel .afd-textarea {
                width: 100%;
                height: 180px;
                background: #050507;
                border: 1px solid #27272a;
                border-radius: 8px;
                color: #fafafa;
                padding: 10px;
                font-family: "JetBrains Mono", Consolas, monospace;
                font-size: 12px;
                line-height: 1.5;
                resize: vertical;
                outline: none;
                user-select: text !important;
                -webkit-user-select: text !important;
            }
            #autofd-hud-panel .afd-textarea:focus {
                border-color: #f97316;
                box-shadow: 0 0 0 2px rgba(249, 115, 22, 0.25);
            }

            /* Draggable Border Strips */
            #autofd-hud-panel .afd-drag-edge {
                position: absolute;
                z-index: 1000;
                cursor: move;
                transition: background 0.15s ease;
            }
            #autofd-hud-panel .afd-drag-edge-top { top: 0; left: 0; right: 0; height: 6px; }
            #autofd-hud-panel .afd-drag-edge-left { top: 0; left: 0; bottom: 0; width: 6px; }
            #autofd-hud-panel .afd-drag-edge-right { top: 0; right: 0; bottom: 25px; width: 6px; }
            #autofd-hud-panel .afd-drag-edge-bottom { bottom: 0; left: 0; right: 25px; height: 6px; }
            #autofd-hud-panel .afd-drag-edge:hover { background: rgba(249, 115, 22, 0.4); }

            /* Blocklist Chip */
            .afd-block-chip {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                background: rgba(239, 68, 68, 0.15);
                border: 1px solid rgba(239, 68, 68, 0.4);
                color: #fca5a5;
                font-size: 10.5px;
                font-family: 'JetBrains Mono', monospace;
                font-weight: 600;
                padding: 2px 6px;
                border-radius: 5px;
                white-space: nowrap;
                max-width: 100%;
            }
            .afd-block-chip span {
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .afd-block-chip-del {
                background: none;
                border: none;
                color: #f87171;
                cursor: pointer;
                font-size: 11px;
                font-weight: bold;
                padding: 0 2px;
                line-height: 1;
            }
            .afd-block-chip-del:hover { color: #ffffff; }

            /* ── LIGHT THEME STYLES (shadcn/ui Zinc Light) ── */
            #autofd-hud-panel.afd-theme-light {
                --sh-bg: #ffffff;
                --sh-card: #f8fafc;
                --sh-popover: #ffffff;
                --sh-muted: #f4f4f5;
                --sh-accent: #e4e4e7;
                --sh-border: #e4e4e7;
                --sh-input: #cbd5e1;
                --sh-fg: #09090b;
                --sh-muted-fg: #52525b;
                background: #ffffff !important;
                color: #09090b !important;
                border: 1.5px solid #cbd5e1 !important;
                box-shadow: 0 25px 60px rgba(15, 23, 42, 0.22) !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-header {
                background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%) !important;
                color: #09090b !important;
                border-bottom: 1px solid #e2e8f0 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-header-actions button {
                color: #52525b !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-header-actions button:hover {
                background: #f1f5f9 !important;
                color: #09090b !important;
                border-color: #cbd5e1 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-badge-idle {
                background: #f1f5f9 !important;
                color: #334155 !important;
                border-color: #cbd5e1 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-tabs {
                background: #f1f5f9 !important;
                border-color: #e2e8f0 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-tab-btn {
                color: #475569 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-tab-btn:hover {
                color: #09090b !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-tab-btn.active {
                color: #ea580c !important;
                background: #ffffff !important;
                border-color: #cbd5e1 !important;
                box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08) !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-shadcn-toast {
                background: rgba(255, 255, 255, 0.98) !important;
                border-color: #cbd5e1 !important;
                color: #09090b !important;
                box-shadow: 0 15px 30px rgba(15, 23, 42, 0.15) !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-stat-bar {
                background: #f8fafc !important;
                border-color: #e2e8f0 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-stat-lbl {
                color: #475569 !important;
            }
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-total { color: #09090b !important; }
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-spx { color: #047857 !important; }
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-ghn { color: #0369a1 !important; }
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-wh { color: #b45309 !important; }
            #autofd-hud-panel.afd-theme-light #afd-qc-stat-orders { color: #0369a1 !important; }
            #autofd-hud-panel.afd-theme-light #afd-qc-stat-expected { color: #6d28d9 !important; }
            #autofd-hud-panel.afd-theme-light #afd-qc-stat-skus { color: #c2410c !important; }
            #autofd-hud-panel.afd-theme-light #afd-qc-stat-ok { color: #047857 !important; }
            #autofd-hud-panel.afd-theme-light #afd-qc-stat-err { color: #b91c1c !important; }
            #autofd-hud-panel.afd-theme-light .afd-input,
            #autofd-hud-panel.afd-theme-light select.afd-input {
                background: #ffffff !important;
                border: 1px solid #cbd5e1 !important;
                color: #09090b !important;
                font-weight: 600 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn {
                background: #ffffff !important;
                border: 1px solid #cbd5e1 !important;
                color: #0f172a !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn:hover:not(:disabled) {
                background: #f1f5f9 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn-primary {
                background: linear-gradient(180deg, #f97316 0%, #ea580c 100%) !important;
                color: #ffffff !important;
                border-color: #c2410c !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn-success {
                background: linear-gradient(180deg, #10b981 0%, #059669 100%) !important;
                color: #ffffff !important;
                border-color: #047857 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn-danger {
                background: #fee2e2 !important;
                border-color: #fca5a5 !important;
                color: #991b1b !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-table-wrap {
                background: #ffffff !important;
                border-color: #cbd5e1 !important;
            }
            #autofd-hud-panel.afd-theme-light th {
                background: #f1f5f9 !important;
                color: #334155 !important;
                border-bottom: 1px solid #cbd5e1 !important;
            }
            #autofd-hud-panel.afd-theme-light td {
                color: #0f172a !important;
                border-bottom: 1px solid #e2e8f0 !important;
            }
            #autofd-hud-panel.afd-theme-light tr:hover td {
                background: #f8fafc !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-log-box {
                background: #f8fafc !important;
                border-color: #cbd5e1 !important;
                color: #0f172a !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-log-line { color: #334155 !important; }
            #autofd-hud-panel.afd-theme-light .afd-log-line.ok { color: #047857 !important; font-weight: 600 !important; }
            #autofd-hud-panel.afd-theme-light .afd-log-line.warn { color: #b45309 !important; font-weight: 600 !important; }
            #autofd-hud-panel.afd-theme-light .afd-log-line.err { color: #b91c1c !important; font-weight: 600 !important; }
            #autofd-hud-panel.afd-theme-light .afd-modal-dialog {
                background: #ffffff !important;
                border-color: #cbd5e1 !important;
                color: #09090b !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-modal-header,
            #autofd-hud-panel.afd-theme-light .afd-modal-footer {
                background: #f8fafc !important;
                border-color: #e2e8f0 !important;
                color: #09090b !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-textarea {
                background: #ffffff !important;
                border-color: #cbd5e1 !important;
                color: #09090b !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-batch-nav {
                background: #f8fafc !important;
                border-color: #e2e8f0 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-blocklist-inline-box {
                background: #fff1f2 !important;
                border-color: #fecdd3 !important;
            }
            #autofd-hud-panel.afd-theme-light #afd-qc-ctx-menu {
                background: #ffffff !important;
                border-color: #cbd5e1 !important;
                color: #09090b !important;
                box-shadow: 0 12px 28px rgba(15, 23, 42, 0.18) !important;
            }
        </style>

        <!-- 4 Draggable Border Strips -->
        <div class="afd-drag-edge afd-drag-edge-top" title="Kéo để di chuyển cửa sổ (Bấm 📍 hoặc Alt+R để đặt lại vị trí)"></div>
        <div class="afd-drag-edge afd-drag-edge-left" title="Kéo để di chuyển cửa sổ"></div>
        <div class="afd-drag-edge afd-drag-edge-right" title="Kéo để di chuyển cửa sổ"></div>
        <div class="afd-drag-edge afd-drag-edge-bottom" title="Kéo để di chuyển cửa sổ"></div>

        <!-- shadcn/ui Floating Toast Viewport -->
        <div id="afd-toast-viewport"></div>

        <!-- Header (shadcn/ui App Bar) -->
        <div class="afd-header" id="afd-header-drag" title="Giữ và kéo để di chuyển cửa sổ">
            <div class="afd-header-title">
                <span class="afd-brand-icon">📦</span>
                <div style="display:flex; flex-direction:column; line-height:1.15;">
                    <span style="font-weight:700; font-size:13px; letter-spacing:-0.01em;">Auto Fail Delivery</span>
                    <span style="font-size:10px; color:#a1a1aa; font-weight:500;">Shopee WMS Return Hub • FDv2</span>
                </div>
                <span class="afd-badge afd-badge-idle" id="afd-status-badge">Sẵn sàng</span>
            </div>
            <div class="afd-header-actions">
                <div id="afd-auth-badge" style="display:none; align-items:center; gap:5px; font-size:11px; padding:2px 8px; border-radius:9999px; background:rgba(39,39,42,0.8); border:1px solid #3f3f46; color:#e4e4e7; margin-right:4px;">
                    <span style="color:#38bdf8;">👤</span>
                    <span id="afd-auth-user-email" style="font-weight:600; max-width:130px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">User</span>
                    <button id="afd-auth-btn-logout" onclick="if(window.__afdLogout)window.__afdLogout();" title="Đăng xuất tài khoản Central Hub" style="background:none; border:none; color:#f87171; cursor:pointer; font-size:10.5px; width:auto; height:auto; padding:0 3px; font-weight:700;">Thoát</button>
                </div>
                <button id="afd-btn-reset-pos" title="Đặt lại vị trí góc phải trên (Alt+R)">📍</button>
                <button id="afd-btn-theme" title="Đổi giao diện Sáng / Tối">🌙</button>
                <button id="afd-btn-min" title="Thu nhỏ / Hiện lại">−</button>
                <button id="afd-btn-max" title="Phóng to toàn màn hình / Thu nhỏ">🗖</button>
                <button id="afd-btn-close" title="Đóng cửa sổ">✕</button>
            </div>
        </div>

        <!-- Top Navigation Tabs (shadcn/ui Segmented Control) -->
        <div class="afd-tabs">
            <button class="afd-tab-btn active" id="afd-tabbtn-arr" onclick="window.__afdSwitchTab('arr')">
                <span>🚚</span> <span>1. Arriving Auto</span>
            </button>
            <button class="afd-tab-btn" id="afd-tabbtn-qc" onclick="window.__afdSwitchTab('qc')">
                <span>📋</span> <span>2. QC → Judge → Mass Receive</span>
            </button>
        </div>

        <!-- Global Tailwind / shadcn-ui Notification Bar -->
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
            <div class="afd-panel-tab active" id="afd-panel-arr">
                <!-- Bar 1: WHS & ORDER STATUS & RETURN 3PL & ARRIVE MODE & Sound -->
                <div class="afd-row">
                    <div style="flex: 0.9; display:flex; flex-direction:column; gap:3px;">
                        <span style="font-size:10px;color:#a1a1aa;font-weight:700;letter-spacing:0.03em;">WHS</span>
                        <select id="afd-arr-whs" class="afd-input" style="font-weight:700;color:#f97316;">
                            <option value="VNDL">Kho VNDL</option>
                            <option value="VNDB">Kho VNDB</option>
                        </select>
                    </div>
                    <div style="flex: 1; display:flex; flex-direction:column; gap:3px;">
                        <span style="font-size:10px;color:#a1a1aa;font-weight:700;letter-spacing:0.03em;">ORDER STATUS</span>
                        <select id="afd-arr-quality" class="afd-input">
                            <option value="Good">Good (Bình thường)</option>
                            <option value="Damage">Damage (Hư hỏng)</option>
                        </select>
                    </div>
                    <div style="flex: 1.1; display:flex; flex-direction:column; gap:3px;">
                        <span style="font-size:10px;color:#a1a1aa;font-weight:700;letter-spacing:0.03em;">RETURN 3PL</span>
                        <select id="afd-arr-filter-carrier" class="afd-input" style="font-weight:700;color:#34d399;">
                            <option value="ALL">🌐 Tất cả 3PL</option>
                            <option value="SPX">🚚 SPX (Shopee Xpress)</option>
                            <option value="GHN">🚛 GHN (Giao Hàng Nhanh)</option>
                            <option value="WH">🏢 WH (Khác/Kho)</option>
                        </select>
                    </div>
                    <div style="flex: 1.1; display:flex; flex-direction:column; gap:3px;">
                        <span style="font-size:10px;color:#a1a1aa;font-weight:700;letter-spacing:0.03em;">ARRIVE MODE</span>
                        <select id="afd-arr-mode" class="afd-input" style="font-weight:600;color:#38bdf8;">
                            <option value="auto">⚡ Arrive tức thì</option>
                            <option value="batch">📦 Gom đợt (Run)</option>
                        </select>
                    </div>
                    <div style="display:flex; flex-direction:column; gap:3px; justify-content:flex-end;">
                        <span style="font-size:10px;color:#a1a1aa;font-weight:700;letter-spacing:0.03em;">ÂM THANH</span>
                        <button class="afd-btn" id="afd-arr-btn-sound" style="height:31px;font-weight:700;color:#34d399;">🔊 Bật (Ting)</button>
                    </div>
                </div>

                <!-- Bar 2: Scan Input -->
                <div class="afd-row">
                    <input type="text" id="afd-arr-input" class="afd-input" placeholder="🔍 Bắn barcode mã vận đơn / tracking (Enter)..." autocomplete="off" autofocus style="height:34px;">
                    <button class="afd-btn afd-btn-primary" id="afd-arr-btn-scan" style="height:34px; padding:0 16px;">Quét đơn</button>
                </div>

                <!-- Bar 3: Stats -->
                <div class="afd-stat-bar">
                    <div class="afd-stat-item" id="afd-stat-box-total" style="cursor:pointer;" title="Bấm để lọc tất cả ĐVVC">
                        <span class="afd-stat-val" id="afd-arr-stat-total">0</span>
                        <span class="afd-stat-lbl">Tổng scan</span>
                        <span id="afd-arr-stat-total-sub" style="font-size:10px; font-weight:600; color:#a1a1aa; white-space:nowrap; margin-top:1px;">(0 good / 0 damage)</span>
                    </div>
                    <div class="afd-stat-item" id="afd-stat-box-spx" style="cursor:pointer;" title="Bấm để lọc chỉ đơn SPX">
                        <span class="afd-stat-val" style="color:#34d399;" id="afd-arr-stat-spx">0</span>
                        <span class="afd-stat-lbl">SPX</span>
                        <span id="afd-arr-stat-spx-sub" style="font-size:10px; font-weight:600; color:#a1a1aa; white-space:nowrap; margin-top:1px;">(0 good / 0 damage)</span>
                    </div>
                    <div class="afd-stat-item" id="afd-stat-box-ghn" style="cursor:pointer;" title="Bấm để lọc chỉ đơn GHN">
                        <span class="afd-stat-val" style="color:#38bdf8;" id="afd-arr-stat-ghn">0</span>
                        <span class="afd-stat-lbl">GHN</span>
                        <span id="afd-arr-stat-ghn-sub" style="font-size:10px; font-weight:600; color:#a1a1aa; white-space:nowrap; margin-top:1px;">(0 good / 0 damage)</span>
                    </div>
                    <div class="afd-stat-item" id="afd-stat-box-wh" style="cursor:pointer;" title="Bấm để lọc chỉ đơn WH (Khác)">
                        <span class="afd-stat-val" style="color:#f59e0b;" id="afd-arr-stat-wh">0</span>
                        <span class="afd-stat-lbl">WH (Khác)</span>
                        <span id="afd-arr-stat-wh-sub" style="font-size:10px; font-weight:600; color:#a1a1aa; white-space:nowrap; margin-top:1px;">(0 good / 0 damage)</span>
                    </div>
                </div>

                <!-- Table 1: Arrive Data -->
                <div class="afd-table-wrap">
                    <table id="afd-arr-table">
                        <thead>
                            <tr>
                                <th style="width: 28px;">#</th>
                                <th>Mã Vận Đơn</th>
                                <th style="width: 56px; text-align:center;">WHS</th>
                                <th style="width: 56px; text-align:center;">3PL</th>
                                <th style="width: 68px; text-align:center;">Status</th>
                                <th style="width: 64px; text-align:center;">Giờ</th>
                                <th>Kết Quả WMS</th>
                                <th style="width: 32px; text-align:center;">Xóa</th>
                            </tr>
                        </thead>
                        <tbody id="afd-arr-tbody">
                            <tr><td colspan="8" style="text-align:center;color:#71717a;padding:18px;">Chưa có đơn hàng nào được quét</td></tr>
                        </tbody>
                    </table>
                </div>

                <!-- Bar 4: Action Controls -->
                <div class="afd-row">
                    <button class="afd-btn afd-btn-success" id="afd-arr-btn-run" style="flex: 1.8; height:34px;">🚀 Run Arriving WMS</button>
                    <button class="afd-btn afd-btn-danger" id="afd-arr-btn-stop" style="flex: 0.9; height:34px;" disabled>⏹ Stop</button>
                    <button class="afd-btn afd-btn-primary" id="afd-arr-btn-print" style="flex: 1.8; height:34px;" title="Xem trước và in phiếu giao nhận hàng trả / Xuất Excel">🖨️ Export &amp; Print</button>
                    <button class="afd-btn" id="afd-arr-btn-upload" style="flex: 1.5; height:34px; border-color:rgba(56,189,248,0.35); color:#38bdf8;" title="Nạp danh sách đơn từ Excel/Clipboard để Run WMS không cần scan">📂 Upload Data</button>
                    <button class="afd-btn" id="afd-arr-btn-clear" style="flex: 0.8; height:34px;">🗑️ Xóa</button>
                </div>
            </div>

            <!-- ══════════════ TAB 2: QC → JUDGE → MASS RECEIVE ══════════════ -->
            <div class="afd-panel-tab" id="afd-panel-qc">
                <!-- Top Control Section: Left 3-Row Controls + Right 3-Row SKU Blocklist -->
                <div style="display:flex; gap:10px; align-items:stretch; margin-bottom:4px;">
                    <!-- LEFT COLUMN (flex: 1) -->
                    <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:6px;">
                        <!-- ROW 1: Box ID, Kho (VNDL/VNDB), Get API, Nạp File, WMS Real-time Badge, Xóa Bảng -->
                        <div class="afd-row" style="margin-bottom:0; align-items:flex-end; gap:5px; flex-wrap:nowrap;">
                            <div style="width:96px; display:flex; flex-direction:column; gap:2px; flex-shrink:0;">
                                <span style="font-size:10px;color:#a1a1aa;font-weight:700;text-transform:uppercase;">📦 MÃ BOX</span>
                                <input type="text" id="afd-qc-box-id" class="afd-input" value="" placeholder="VD: RIB03306" style="height:31px; font-weight:700; padding:4px 8px;">
                            </div>
                            <div style="width:74px; display:flex; flex-direction:column; gap:2px; flex-shrink:0;">
                                <span style="font-size:10px;color:#a1a1aa;font-weight:700;text-transform:uppercase;">🏢 KHO</span>
                                <select id="afd-qc-wh-code" class="afd-input" style="height:31px; font-weight:700; color:#38bdf8; text-align:center; padding:2px 4px;">
                                    <option value="VNDL" ${getWarehouseCode() === 'VNDL' ? 'selected' : ''}>VNDL</option>
                                    <option value="VNDB" ${getWarehouseCode() === 'VNDB' ? 'selected' : ''}>VNDB</option>
                                </select>
                            </div>
                            <div style="display:flex; flex-direction:column; gap:2px; flex-shrink:0;">
                                <span style="font-size:10px;color:#38bdf8;font-weight:700;text-transform:uppercase;">⚡ IN-TRANSIT</span>
                                <div style="display:flex; gap:4px;">
                                    <button class="afd-btn" id="afd-qc-btn-get-api" style="height:31px; border-color:rgba(56,189,248,0.35); color:#38bdf8; font-weight:700; font-size:11px; padding:0 8px;" title="Tự động gọi WMS Report Center xuất báo cáo In-Transit">
                                        <span>⚡</span> Get API
                                    </button>
                                    <label class="afd-btn" id="afd-qc-btn-upload-file" style="height:31px; font-weight:600; font-size:11px; padding:0 8px; cursor:pointer; margin:0;" title="Nạp file Excel/CSV In-Transit từ máy tính (giống FDv2)">
                                        <span>📁</span> Nạp File
                                        <input type="file" id="afd-qc-file-input" accept=".xlsx,.xls,.csv" style="display:none;">
                                    </label>
                                </div>
                            </div>
                            <div id="afd-qc-ref-badge" style="background:#121215;border:1px solid #27272a;padding:0 8px;height:31px;border-radius:6px;font-size:11px;color:#38bdf8;white-space:nowrap;font-weight:600;display:flex;align-items:center;gap:4px;flex-shrink:0;" title="WMS Real-time: Tự động đọc mã ASN và số lượng SKU từ Shopee WMS">
                                🌐 WMS Real-time
                            </div>
                            <button class="afd-btn afd-btn-danger" id="afd-qc-btn-clear" style="height:31px; padding:0 8px; font-size:11px; font-weight:700; flex-shrink:0;" title="Xóa danh sách đơn trong Batch hiện tại">
                                🗑️ Xóa Bảng
                            </button>
                        </div>

                        <!-- ROW 2: Batch Selector + Auto QC Toggle -->
                        <div class="afd-row" style="margin-bottom:0; align-items:center; justify-content:space-between; gap:6px;">
                            <div class="afd-batch-nav" id="afd-batch-nav-container" style="flex:1; min-width:0;">
                                <span style="font-size:10.5px;font-weight:700;color:#a1a1aa;margin-right:4px;">LÔ:</span>
                                <button class="afd-batch-pill active" data-batch="1">Lô 1 (0)</button>
                                <button class="afd-batch-pill-add" id="afd-batch-btn-add" title="Mở thêm Lô (Batch) mới">+ Thêm Lô</button>
                                <button class="afd-btn" id="afd-batch-btn-del" style="height:23px; padding:0 6px; font-size:10.5px; color:#f87171; border:1px solid rgba(239,68,68,0.3); background:rgba(239,68,68,0.08);" title="Xóa / Đóng Lô hiện tại">✕ Xóa Lô</button>
                            </div>
                            <label style="display:inline-flex; align-items:center; gap:5px; font-size:11px; font-weight:600; color:#fbbf24; cursor:pointer; user-select:none; white-space:nowrap; background:rgba(245,158,11,0.08); border:1px solid rgba(245,158,11,0.28); padding:4px 8px; border-radius:6px;" title="Khi BẬT: Quét mã vận đơn sẽ tự động điền Số lượng nhận = Số lượng trả. Mặc định TẮT để kiểm đếm từng món.">
                                <input type="checkbox" id="afd-qc-auto-qty" style="margin:0; cursor:pointer; accent-color:#f97316;">
                                <span>⚡ Auto nhận đủ SL</span>
                            </label>
                        </div>

                        <!-- ROW 3: Scan Input + Scan Button + Nhận đủ đơn này -->
                        <div class="afd-row" style="margin-bottom:0; gap:6px;">
                            <input type="text" id="afd-qc-scan-input" class="afd-input" placeholder="🔍 Bắn mã vận đơn (Tracking) hoặc mã SKU / Barcode (Enter)..." autocomplete="off" style="height:33px; flex:1;">
                            <button class="afd-btn afd-btn-primary" id="afd-qc-btn-manual-scan" style="height:33px; padding:0 14px; font-weight:700;">Scan</button>
                            <button class="afd-btn" id="afd-qc-btn-fill-order" style="height:33px; padding:0 10px; font-size:11px; font-weight:700; color:#34d399; border:1px solid rgba(16,185,129,0.35); background:rgba(16,185,129,0.1); white-space:nowrap;" title="Điền đủ số lượng cho tất cả các món trong đơn đang chọn">✓ Nhận đủ đơn này</button>
                        </div>
                    </div>

                    <!-- RIGHT COLUMN: SKU BLOCKLIST Container -->
                    <div style="width:230px; flex-shrink:0; display:flex; flex-direction:column; gap:3px;">
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <span style="font-size:10px;color:#fca5a5;font-weight:700;text-transform:uppercase;letter-spacing:0.03em;">⛔ SKU BLOCKLIST (<span id="afd-block-count">0</span>)</span>
                            <button id="afd-btn-open-block-modal" style="background:none; border:none; color:#38bdf8; font-size:10.5px; cursor:pointer; padding:0; text-decoration:underline; font-weight:600;">Quản lý</button>
                        </div>
                        <div class="afd-blocklist-inline-box" style="flex:1; display:flex; flex-direction:column; background:#121215; border:1px solid rgba(239,68,68,0.35); border-radius:8px; padding:5px 6px; min-height:100px; box-sizing:border-box;">
                            <input type="text" id="afd-input-inline-block" placeholder="+ Nhập SKU chặn (Enter)..." style="background:rgba(0,0,0,0.3); border:1px dashed rgba(239,68,68,0.35); border-radius:5px; outline:none; color:#fca5a5; font-size:11px; padding:4px 6px; width:100%; box-sizing:border-box; margin-bottom:4px; font-weight:600;">
                            <div id="afd-blocklist-chips" style="display:flex; flex-wrap:wrap; gap:4px; overflow-y:auto; max-height:72px; align-content:flex-start; flex:1;"></div>
                        </div>
                    </div>
                </div>

                <!-- Alert Banner (shadcn/ui Inline Alert Bar for Tab 2) -->
                <div id="afd-qc-alert-bar" style="display:none; margin-bottom:4px; padding:7px 11px; border-radius:8px; font-size:11.5px; font-weight:600; line-height:1.4; border:1px solid transparent;"></div>

                <!-- Bar 4: Stats Counter & Progress -->
                <div class="afd-stat-bar">
                    <div class="afd-stat-item">
                        <span class="afd-stat-val" style="color:#38bdf8;" id="afd-qc-stat-orders">0</span>
                        <span class="afd-stat-lbl">TỔNG ĐƠN</span>
                    </div>
                    <div class="afd-stat-item">
                        <span class="afd-stat-val" style="color:#a78bfa;" id="afd-qc-stat-expected">0</span>
                        <span class="afd-stat-lbl">SKU CẦN NHẬN</span>
                    </div>
                    <div class="afd-stat-item">
                        <span class="afd-stat-val" style="color:#fb923c;" id="afd-qc-stat-skus">0</span>
                        <span class="afd-stat-lbl">SKU ĐÃ QUÉT</span>
                    </div>
                    <div class="afd-stat-item">
                        <span class="afd-stat-val" style="color:#34d399;" id="afd-qc-stat-ok">0</span>
                        <span class="afd-stat-lbl">ĐỦ / KHỚP</span>
                    </div>
                    <div class="afd-stat-item">
                        <span class="afd-stat-val" style="color:#f87171;" id="afd-qc-stat-err">0</span>
                        <span class="afd-stat-lbl">LỖI / BLOCK</span>
                    </div>
                </div>

                <div class="afd-progress-box">
                    <div style="display:flex; justify-content:space-between; font-size:10.5px; color:#a1a1aa;">
                        <span id="afd-qc-prog-lbl">Tiến độ WMS (Nhấp đúp cột Nhận hoặc Chuột phải vào dòng để sửa SL / thao tác nhanh)</span>
                        <span id="afd-qc-prog-pct" style="font-family:'JetBrains Mono',monospace;font-weight:700;">0%</span>
                    </div>
                    <div class="afd-progress-bar">
                        <div class="afd-progress-fill" id="afd-qc-prog-fill"></div>
                    </div>
                </div>

                <!-- Table 2: Working Grid -->
                <div class="afd-table-wrap" style="position:relative;">
                    <table id="afd-qc-table">
                        <thead>
                            <tr>
                                <th style="width: 28px;">#</th>
                                <th>Tracking / Order</th>
                                <th>Mã SKU</th>
                                <th style="width: 44px; text-align:center;">Trả</th>
                                <th style="width: 48px; text-align:center;" title="Nhấp đúp vào số lượng nhận để chỉnh sửa">Nhận ✎</th>
                                <th style="width: 96px;">Trạng Thái Khớp</th>
                                <th>Kết Quả WMS</th>
                                <th style="width: 32px; text-align:center;">Xóa</th>
                            </tr>
                        </thead>
                        <tbody id="afd-qc-tbody">
                            <tr><td colspan="8" style="text-align:center;color:#71717a;padding:18px;">Chưa quét đơn hàng nào. Hãy bắn mã đơn (Tracking) hoặc nạp file In-Transit!</td></tr>
                        </tbody>
                    </table>
                </div>

                <!-- Context Menu chuột phải cho bảng QC (shadcn/ui ContextMenu) -->
                <div id="afd-qc-ctx-menu" style="display:none; position:fixed; z-index:2147483647; background:#141418; border:1px solid #27272a; border-radius:8px; padding:4px; min-width:200px; box-shadow:0 16px 36px rgba(0,0,0,0.75); font-size:12px; color:#fafafa;"></div>

                <!-- Bar 6: WMS Execution Controls -->
                <div class="afd-row">
                    <button class="afd-btn afd-btn-success" id="afd-qc-btn-start" style="flex: 2; height:34px;">🚀 Bắt Đầu Xử Lý WMS (Run)</button>
                    <button class="afd-btn afd-btn-danger" id="afd-qc-btn-stop" style="flex: 1; height:34px;" disabled>⏹ Dừng (Stop)</button>
                    <button class="afd-btn" id="afd-qc-btn-export" style="flex: 1.5; height:34px;">📥 Export Data</button>
                </div>
            </div>

            <!-- ══════════════ CONSOLE LOG SECTION ══════════════ -->
            <div class="afd-log-section">
                <div class="afd-log-resizer" id="afd-log-resizer" title="Kéo lên/xuống để chỉnh độ cao khung nhật ký Log">
                    <div class="afd-resizer-handle"></div>
                </div>
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="font-size:10px; font-weight:700; color:#a1a1aa; text-transform:uppercase; letter-spacing:0.03em; display:flex; align-items:center; gap:5px;">
                        <span>📟</span> NHẬT KÝ HOẠT ĐỘNG (LOG CONSOLE)
                    </span>
                    <div style="display:flex; gap:6px;">
                        <button class="afd-btn" id="afd-btn-copy-apis" style="padding:2px 8px; font-size:10.5px; height:22px; color:#38bdf8; border-color:rgba(56,189,248,0.35); background:rgba(56,189,248,0.08); font-weight:600;" title="Sao chép toàn bộ request API WMS vừa bắt được để gửi kiểm tra">
                            📡 Copy API (<span id="afd-captured-count">0</span>)
                        </button>
                        <button class="afd-btn" id="afd-btn-clear-log" style="padding:2px 8px; font-size:10.5px; height:22px;" title="Xóa sạch nhật ký hiển thị">
                            🗑️ Xóa log
                        </button>
                    </div>
                </div>
                <div class="afd-log-box" id="afd-log-console">
                    <div class="afd-log-line ok">[SYS] Khởi tạo Auto Fail Delivery Assistant HUD (Tailwind + shadcn/ui) thành công.</div>
                    <div class="afd-log-line">[WMS] Kho: ${getWarehouseCode()} | CSRF: ${getCsrfToken() ? 'Đã xác thực' : 'Chưa có session'}</div>
                </div>
            </div>

            <!-- ══════════════ SHADCN/UI ALERT DIALOG & PROMPT MODAL (THAY THẾ ALERT/CONFIRM/PROMPT JS) ══════════════ -->
            <div class="afd-modal-overlay" id="afd-shadcn-dialog-overlay" style="display: none; z-index: 100020;">
                <div class="afd-modal-dialog" style="max-width: 420px; width: 92%; border-radius: 12px; padding: 18px; gap: 12px;">
                    <div style="display:flex; align-items:flex-start; gap:12px;">
                        <div id="afd-shadcn-dialog-icon" style="width:36px; height:36px; border-radius:9px; display:flex; align-items:center; justify-content:center; font-size:16px; flex-shrink:0; background:rgba(249,115,22,0.15); border:1px solid rgba(249,115,22,0.35); color:#fb923c;">
                            ⚡
                        </div>
                        <div style="flex:1; min-width:0;">
                            <h4 id="afd-shadcn-dialog-title" style="margin:0 0 4px 0; font-size:14px; font-weight:700; color:var(--sh-fg); letter-spacing:-0.01em;">Xác nhận thao tác</h4>
                            <div id="afd-shadcn-dialog-desc" style="font-size:12px; color:var(--sh-muted-fg); line-height:1.5; white-space:pre-line; word-break:break-word;"></div>
                        </div>
                    </div>
                    <div id="afd-shadcn-dialog-input-wrap" style="display:none; margin-top:2px;">
                        <input type="text" id="afd-shadcn-dialog-input" class="afd-input" style="width:100%; height:34px; font-weight:600; font-family:'JetBrains Mono',monospace;" autocomplete="off">
                    </div>
                    <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:4px;">
                        <button type="button" class="afd-btn" id="afd-shadcn-dialog-cancel" style="height:32px; padding:0 14px;">Hủy</button>
                        <button type="button" class="afd-btn afd-btn-primary" id="afd-shadcn-dialog-confirm" style="height:32px; padding:0 16px;">Đồng ý</button>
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
                        <div style="font-size:11.5px; color:var(--sh-muted-fg); margin-bottom:8px; line-height:1.45;">
                            Dán danh sách SKU từ Excel hoặc gõ trực tiếp (mỗi SKU một dòng). Khi phát hiện đơn chứa SKU này, bot sẽ bật thanh cảnh báo đỏ và chặn nhận:
                        </div>
                        <textarea id="afd-blocklist-textarea" class="afd-textarea" placeholder="Dán danh sách mã SKU vào đây (Mỗi mã 1 dòng)...&#10;55860106214_350888926007&#10;55860106214_355888925991"></textarea>
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; font-size:11px;">
                            <span id="afd-blocklist-count-badge" style="color:#38bdf8; font-weight:600;">0 SKU hợp lệ</span>
                            <span style="color:var(--sh-muted-fg);">Hỗ trợ dán cột Excel (tự động tách 1 SKU 1 dòng)</span>
                        </div>
                    </div>
                    <div class="afd-modal-footer">
                        <button class="afd-btn afd-btn-danger" id="afd-btn-clear-blocklist">🗑️ Xóa hết</button>
                        <div style="display:flex; gap:8px;">
                            <button class="afd-btn" id="afd-btn-cancel-blocklist">Hủy</button>
                            <button class="afd-btn afd-btn-success" id="afd-btn-save-blocklist">💾 Lưu Blocklist</button>
                        </div>
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL XEM TRƯỚC & IN PHIẾU GIAO NHẬN HÀNG TRẢ ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-print-preview" style="display: none;">
                <div class="afd-modal-dialog" style="max-width: 840px; width: 95%; max-height: 92vh;">
                    <div class="afd-modal-header">
                        <span style="display:flex; align-items:center; gap:8px;">
                            <span style="font-size:16px;">🖨️</span>
                            <span style="font-weight:700;">Xem Trước &amp; In Phiếu Giao Nhận Hàng Trả</span>
                        </span>
                        <button class="afd-btn-icon" id="afd-btn-close-print-modal" title="Đóng">×</button>
                    </div>
                    <div class="afd-modal-body" style="padding: 12px; overflow-y:auto; max-height:calc(92vh - 120px); background:#18181b;">
                        <div style="background:#121215; padding:10px 14px; border-radius:8px; display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:space-between; margin-bottom:12px; border:1px solid #27272a;">
                            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#a1a1aa;">ĐVVC:</span>
                                    <select id="afd-print-carrier-sel" class="afd-input" style="height:28px; padding:2px 8px; font-weight:700; color:#38bdf8;">
                                        <option value="AUTO">Tự động (Theo filter/danh sách)</option>
                                        <option value="SPX">SPX</option>
                                        <option value="GHN">GHN</option>
                                        <option value="WH">WH</option>
                                    </select>
                                </div>
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#a1a1aa;">Màu in:</span>
                                    <select id="afd-print-color-mode" class="afd-input" style="height:28px; padding:2px 8px; font-weight:700; color:#f59e0b;">
                                        <option value="color">🎨 In Màu (Shopee)</option>
                                        <option value="mono">🔲 In Trắng Đen</option>
                                    </select>
                                </div>
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#a1a1aa;">Người nhận:</span>
                                    <input type="text" id="afd-print-receiver-input" class="afd-input" style="height:28px; width:135px; padding:2px 8px; font-weight:700;" value="Warehouse VND">
                                </div>
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#a1a1aa;">Ngày:</span>
                                    <input type="text" id="afd-print-date-input" class="afd-input" style="height:28px; width:100px; padding:2px 8px;" value="">
                                </div>
                            </div>
                            <div style="display:flex; gap:8px;">
                                <button class="afd-btn afd-btn-primary" id="afd-btn-do-print" style="height:30px; padding:0 14px;">🖨️ In Ngay (Print A4)</button>
                                <button class="afd-btn afd-btn-success" id="afd-btn-do-excel" style="height:30px; padding:0 12px;">📥 Tải Excel (.xlsx)</button>
                            </div>
                        </div>

                        <div id="afd-paper-sheet" style="background:#ffffff; color:#000000; padding:25px 30px; border-radius:6px; box-shadow:0 8px 30px rgba(0,0,0,0.5); font-family:Arial,Helvetica,sans-serif;"></div>
                    </div>
                    <div class="afd-modal-footer">
                        <span id="afd-print-stats-summary" style="font-size:12px; color:var(--sh-muted-fg);">Tổng cộng: 0 đơn</span>
                        <button class="afd-btn" id="afd-btn-cancel-print-modal">Đóng</button>
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL UPLOAD DATA (ARRIVING) ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-arr-upload" style="display: none;">
                <div class="afd-modal-dialog" style="max-width: 580px; width: 95%;">
                    <div class="afd-modal-header">
                        <span style="display:flex; align-items:center; gap:8px;">
                            <span style="font-size:16px;">📂</span>
                            <span style="font-weight:700;">Nạp Danh Sách Đơn Arrive (Upload Data)</span>
                        </span>
                        <button class="afd-btn-icon" id="afd-btn-close-arr-upload" title="Đóng">×</button>
                    </div>
                    <div class="afd-modal-body" style="padding: 14px; gap: 10px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; background:#121215; padding:8px 12px; border-radius:8px; border:1px solid #27272a;">
                            <span style="font-size:12px; color:#d4d4d8; font-weight:600;">📥 File mẫu Excel chuẩn để điền đơn:</span>
                            <button class="afd-btn afd-btn-success" id="afd-btn-arr-download-template" style="font-size:11px; padding:4px 10px;">📥 Tải Template (.xlsx)</button>
                        </div>

                        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:2px;">
                            <span style="font-size:11px; font-weight:700; color:#a1a1aa;">DÁN HOẶC CHỌN FILE EXCEL CHỨA MÃ ĐƠN (TRACKING):</span>
                            <label class="afd-btn" style="border-color:rgba(56,189,248,0.4); color:#38bdf8; font-size:11px; padding:3px 10px; cursor:pointer; margin:0;">
                                📁 Chọn File Excel / CSV
                                <input type="file" id="afd-arr-file-input" accept=".xlsx,.xls,.csv" style="display:none;">
                            </label>
                        </div>

                        <textarea id="afd-arr-upload-textarea" class="afd-textarea" style="height:150px; font-size:12px;" placeholder="Dán danh sách mã vận đơn (Tracking) vào đây (Mỗi mã 1 dòng)...&#10;Ví dụ:&#10;SPXVN06574900944A&#10;SPXVN06487520038A&#10;SPXVN06566296187A"></textarea>

                        <div style="display:flex; justify-content:space-between; align-items:center; font-size:11px; color:#a1a1aa;">
                            <span id="afd-arr-upload-count" style="color:#38bdf8; font-weight:700;">0 mã vận đơn hợp lệ</span>
                            <span>Hỗ trợ copy cả cột từ Excel dán trực tiếp</span>
                        </div>

                        <div style="display:flex; gap:10px; background:#121215; padding:10px; border-radius:8px; border:1px solid #27272a;">
                            <div style="flex:1; display:flex; flex-direction:column; gap:2px;">
                                <span style="font-size:10px; color:#a1a1aa; font-weight:700;">RETURN 3PL CHO CÁC ĐƠN NÀY:</span>
                                <select id="afd-arr-upload-3pl" class="afd-input" style="font-weight:700; color:#34d399;">
                                    <option value="AUTO">Tự động nhận diện</option>
                                    <option value="SPX">SPX</option>
                                    <option value="GHN">GHN</option>
                                    <option value="WH">WH</option>
                                </select>
                            </div>
                            <div style="flex:1; display:flex; flex-direction:column; gap:2px;">
                                <span style="font-size:10px; color:#a1a1aa; font-weight:700;">ORDER STATUS:</span>
                                <select id="afd-arr-upload-quality" class="afd-input" style="font-weight:700;">
                                    <option value="Good">Good (Bình thường)</option>
                                    <option value="Damage">Damage (Hư hỏng)</option>
                                </select>
                            </div>
                        </div>
                    </div>
                    <div class="afd-modal-footer">
                        <button class="afd-btn" id="afd-btn-cancel-arr-upload">Hủy</button>
                        <button class="afd-btn afd-btn-success" id="afd-btn-do-arr-upload" style="font-weight:700; padding:6px 16px;">🚀 Nạp Vào Bảng &amp; Sẵn Sàng Run</button>
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL CENTRAL HUB AUTHENTICATION (shadcn/ui Card Dialog) ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-auth" style="display:none; position:absolute; inset:0; z-index:99999; background:rgba(9, 9, 11, 0.94); backdrop-filter:blur(8px); align-items:center; justify-content:center;">
                <div class="afd-modal-dialog" style="width:390px; max-width:92%; background:#121215; border:1px solid #27272a; border-radius:14px; padding:24px; box-shadow:0 25px 50px -12px rgba(0,0,0,0.8); text-align:center;">
                    <div style="width:46px; height:46px; border-radius:12px; background:rgba(234,88,12,0.14); border:1px solid rgba(234,88,12,0.35); display:flex; align-items:center; justify-content:center; margin:0 auto 12px auto; font-size:22px;">
                        🔐
                    </div>
                    <h3 style="margin:0 0 6px 0; font-size:16px; font-weight:700; color:var(--sh-fg); letter-spacing:-0.01em;">Central Hub Authentication</h3>
                    <p style="margin:0 0 16px 0; font-size:11.5px; color:var(--sh-muted-fg); line-height:1.45;">
                        Đăng nhập tài khoản Central Hub (<span style="color:#38bdf8;font-weight:600;">@shopee.com</span>) có quyền <strong style="color:#f97316;">Auto Fail Delivery</strong> để mở khóa công cụ.
                    </p>
                    <div style="display:flex; flex-direction:column; gap:10px; text-align:left;">
                        <div>
                            <label style="font-size:11px; font-weight:600; color:var(--sh-fg); margin-bottom:4px; display:block;">Email Central Hub Shopee</label>
                            <input type="text" id="afd-auth-input-email" class="afd-input" placeholder="ten.ho@shopee.com" style="height:35px; width:100%; box-sizing:border-box;" onkeydown="if(event.key==='Enter'){const p=document.getElementById('afd-auth-input-password');if(p)p.focus();}">
                        </div>
                        <div>
                            <label style="font-size:11px; font-weight:600; color:var(--sh-fg); margin-bottom:4px; display:block;">Mật khẩu</label>
                            <input type="password" id="afd-auth-input-password" class="afd-input" placeholder="Nhập mật khẩu Central Hub..." style="height:35px; width:100%; box-sizing:border-box;" onkeydown="if(event.key==='Enter'){if(window.__afdDoLogin)window.__afdDoLogin();}">
                        </div>
                        <div id="afd-auth-error-msg" style="display:none; color:#fca5a5; font-size:11.5px; background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.35); border-radius:7px; padding:7px 10px; line-height:1.4;"></div>
                        <div style="display:flex; gap:8px; margin-top:4px;">
                            <button type="button" id="afd-auth-btn-close-hud" class="afd-btn" onclick="if(window.__afdCloseHud)window.__afdCloseHud();" style="flex:1; height:36px; font-size:12px; font-weight:600; justify-content:center;" title="Đóng Tool">
                                Đóng Tool
                            </button>
                            <button type="button" id="afd-auth-btn-login" class="afd-btn afd-btn-primary" onclick="if(window.__afdDoLogin)window.__afdDoLogin();" style="flex:2; height:36px; font-weight:700; font-size:12.5px; justify-content:center; cursor:pointer;">
                                Đăng Nhập &amp; Xác Thực
                            </button>
                        </div>
                    </div>
                    <div style="margin-top:14px; font-size:10.5px; color:#71717a;">
                        Hệ thống Shopee Ops • Quản lý truy cập an toàn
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
                <div style="font-size:11.5px; font-weight:700; line-height:1.25; margin-bottom:2px;">${title || p.defaultTitle}</div>
                <div style="font-size:11px; opacity:0.88; line-height:1.4; word-break:break-word;">${message}</div>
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
        logBox.appendChild(line);
        logBox.scrollTop = logBox.scrollHeight;
    }

    document.getElementById('afd-btn-clear-log').addEventListener('click', () => {
        logBox.innerHTML = '';
        logMsg('[SYS] Đã làm sạch toàn bộ log console.');
        afdToast('Đã xóa sạch nhật ký hoạt động.', 'info', 'Log Console', 2500);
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

    btnMax.addEventListener('click', toggleMaximize);
    dragHeader.addEventListener('dblclick', (e) => {
        if (e.target.tagName !== 'BUTTON') toggleMaximize();
    });

    // Minimize Toggle
    let isMinimized = false;
    let savedHeightBeforeMin = '';
    btnMin.addEventListener('click', () => {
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

    logResizer.addEventListener('mousedown', (e) => {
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

    // Theme Toggle (Dark / Light)
    const btnTheme = document.getElementById('afd-btn-theme');
    let currentTheme = localStorage.getItem('autofd_theme') || 'dark';
    function applyTheme(theme, isInit = false) {
        if (theme === 'light') {
            hud.classList.add('afd-theme-light');
            btnTheme.textContent = '☀️';
            btnTheme.title = 'Đang dùng giao diện Sáng. Bấm để đổi sang Tối';
        } else {
            hud.classList.remove('afd-theme-light');
            btnTheme.textContent = '🌙';
            btnTheme.title = 'Đang dùng giao diện Tối. Bấm để đổi sang Sáng';
        }
        try { localStorage.setItem('autofd_theme', theme); } catch (e) {}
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
    btnTheme.addEventListener('click', () => {
        currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
        applyTheme(currentTheme);
        logMsg(`🎨 [GIAO DIỆN] Đã chuyển sang giao diện ${currentTheme === 'light' ? 'Sáng (Light Mode)' : 'Tối (Dark Mode)'}`);
    });

    document.getElementById('afd-btn-close').addEventListener('click', () => {
        hud.style.display = 'none';
    });

    // Tab Switching
    window.__afdSwitchTab = function (tab) {
        document.getElementById('afd-tabbtn-arr').classList.toggle('active', tab === 'arr');
        document.getElementById('afd-tabbtn-qc').classList.toggle('active', tab === 'qc');
        document.getElementById('afd-panel-arr').classList.toggle('active', tab === 'arr');
        document.getElementById('afd-panel-qc').classList.toggle('active', tab === 'qc');
        if (tab === 'arr') {
            document.getElementById('afd-arr-input').focus();
        } else {
            document.getElementById('afd-qc-scan-input').focus();
        }
    };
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

    arrWhs.value = getWarehouseCode();

    arrBtnSound.addEventListener('click', () => {
        soundEnabled = !soundEnabled;
        arrBtnSound.textContent = soundEnabled ? '🔊 Bật (Ting)' : '🔇 Tắt';
        arrBtnSound.style.color = soundEnabled ? '#34d399' : '#94a3b8';
    });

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
        const currentActiveCarrier = arrFilterCarrier ? arrFilterCarrier.value : 'ALL';
        if (currentActiveCarrier && currentActiveCarrier !== 'ALL') {
            carrier = currentActiveCarrier;
        }

        const quality = arrQuality.value;
        const wh = arrWhs.value || 'VNDL';
        const mode = arrMode.value;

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
            const preferredWh = (wh || arrWhs.value || getWarehouseCode() || 'VNDL').toUpperCase();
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
            let d1 = {};
            if (!asnId) {
                const r1 = await fetch('/api/apps/process/returninbound/arrival/scan_sheet_id', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': getCsrfToken() },
                    body: JSON.stringify({ sheet_id: row.tracking })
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

            // Nếu không tìm thấy trong scan arrival, kiểm tra xem đơn ĐÃ ĐƯỢC ARRIVE TRƯỚC ĐÓ chưa
            if (!asnId) {
                const msg = d1.message || '';
                const isAlready = msg.toLowerCase().includes('already') || msg.toLowerCase().includes('arrive') || msg.toLowerCase().includes('exist');

                // Kiểm tra thêm qua RIQC xem ASN đã tồn tại trên WMS chưa
                let hasAsnOnWms = false;
                try {
                    const rCheck = await fetch(`/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id=${encodeURIComponent(row.tracking)}`);
                    const dCheck = await rCheck.json();
                    if (dCheck.retcode === 0 && dCheck.data && ((dCheck.data.list && dCheck.data.list.length > 0) || dCheck.data.asn)) {
                        hasAsnOnWms = true;
                    }
                } catch (e) {}

                if (isAlready || hasAsnOnWms) {
                    row.wmsResult = '✅ Đã Arrive (WMS)';
                    row.status = 'Đã Arrive';
                    speakVoice('Có');
                    logMsg(`ℹ️ [ARRIVE] Đơn ${row.tracking} (${row.carrier}) đã được Arrive từ trước trên WMS!`, 'ok');
                    renderArriveTable();
                    return;
                } else {
                    row.wmsResult = `❌ Lỗi: ${msg || 'Không tìm thấy ASN'}`;
                    logMsg(`❌ [ARRIVE] Lỗi đơn ${row.tracking}: ${msg || 'Không tìm thấy ASN trên WMS'}`, 'err');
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
                const msg2 = d2.message || 'WMS reject';
                if (msg2.toLowerCase().includes('already') || msg2.toLowerCase().includes('arrive')) {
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
            row.wmsResult = `❌ Lỗi mạng: ${e.message}`;
            logMsg(`❌ [ARRIVE] Lỗi kết nối ${row.tracking}: ${e.message}`, 'err');
            playBeepWarning();
        }

        renderArriveTable();
    }

    arrInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') handleArriveScan(arrInput.value);
    });
    arrBtnScan.addEventListener('click', () => handleArriveScan(arrInput.value));

    function renderArriveTable() {
        const filterCarrierEl = (typeof arrFilterCarrier !== 'undefined' && arrFilterCarrier) ? arrFilterCarrier : document.getElementById('afd-arr-filter-carrier');
        const filterVal = filterCarrierEl ? filterCarrierEl.value : 'ALL';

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

        document.getElementById('afd-arr-stat-total').textContent = arrList.length;
        document.getElementById('afd-arr-stat-spx').textContent = spx;
        document.getElementById('afd-arr-stat-ghn').textContent = ghn;
        document.getElementById('afd-arr-stat-wh').textContent = wh;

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
        const isLight = hud.classList.contains('afd-theme-light');
        const numColor = isLight ? '#475569' : '#94a3b8';
        const trackingColor = isLight ? '#0f172a' : '#f8fafc';
        const whBg = isLight ? '#f1f5f9' : 'rgba(255,255,255,0.08)';

        displayList.forEach((r, idx) => {
            const origIdx = arrList.indexOf(r);
            const isOk = r.wmsResult.includes('Thành công') || r.wmsResult.includes('Đã Arrive');
            const color = isOk ? (isLight ? '#059669' : '#34d399') : (r.wmsResult.includes('Lỗi') ? (isLight ? '#dc2626' : '#f87171') : (isLight ? '#b45309' : '#f59e0b'));
            const itemWh = r.wh || 'VNDL';
            const whColor = itemWh === 'VNDL' ? '#ea580c' : '#7c3aed';
            const carrierColor = r.carrier === 'SPX' ? (isLight ? '#059669' : '#34d399') : (r.carrier === 'GHN' ? (isLight ? '#0284c7' : '#38bdf8') : (isLight ? '#b45309' : '#f59e0b'));
            const qualityColor = r.quality === 'Damage' ? (isLight ? '#dc2626' : '#f87171') : (isLight ? '#059669' : '#34d399');

            html += `
                <tr>
                    <td style="color:${numColor};font-size:11px;">${idx + 1}</td>
                    <td><strong style="color:${trackingColor};user-select:text;">${r.tracking}</strong></td>
                    <td style="text-align:center;"><span style="background:${whBg};border:1px solid ${isLight ? '#cbd5e1' : 'transparent'};padding:1px 6px;border-radius:4px;color:${whColor};font-weight:700;font-size:11px;">${itemWh}</span></td>
                    <td style="text-align:center;"><span style="background:${whBg};border:1px solid ${isLight ? '#cbd5e1' : 'transparent'};padding:1px 6px;border-radius:4px;color:${carrierColor};font-weight:700;font-size:11px;">${r.carrier}</span></td>
                    <td style="text-align:center;color:${qualityColor};font-weight:700;">${r.quality}</td>
                    <td style="text-align:center;color:${isLight ? '#475569' : '#64748b'};font-size:11px;">${r.time}</td>
                    <td style="color:${color};font-weight:600;">${r.wmsResult || r.status}</td>
                    <td style="text-align:center;">
                        <button class="btn-del-row" onclick="window.__afdDeleteArrRow(${origIdx})" title="Xóa dòng này">❌</button>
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

        const wh = arrWhs.value;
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

        const filterCarrier = overrideCarrier || (arrFilterCarrier ? arrFilterCarrier.value : 'ALL');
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
            const mainFilter = arrFilterCarrier ? arrFilterCarrier.value : 'ALL';
            if (mainFilter !== 'ALL') {
                const matched = arrList.filter(r => r.carrier === mainFilter);
                list = matched.length > 0 ? matched : arrList;
            }
        }

        let finalCarrier = carrierVal;
        if (carrierVal === 'AUTO') {
            const mainFilter = arrFilterCarrier ? arrFilterCarrier.value : 'ALL';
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
                        <td style="border:1px solid #000;padding:6px 10px;font-weight:700;font-family:'Times New Roman',Times,serif;font-size:14px;color:#000000;">${r.tracking}</td>
                        <td style="border:1px solid #000;padding:6px 10px;text-align:center;font-weight:700;color:#000000;">${r.wh || 'VNDL'}</td>
                        <td style="border:1px solid #000;padding:6px 10px;text-align:center;font-weight:600;color:#000000;">1</td>
                        <td style="border:1px solid #000;padding:6px 10px;text-align:center;font-weight:700;color:${statusColor};">${r.quality || 'Good'}</td>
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
                    <div style="font-size:13px;margin-top:3px;font-style:italic;color:#000000;font-family:'Times New Roman',Times,serif;">Ngày: ${dateVal}</div>
                </div>
                <div style="min-width:170px;text-align:right;font-size:13px;line-height:1.5;color:#000000;font-family:'Times New Roman',Times,serif;white-space:nowrap;">
                    <div>Đơn vị vận chuyển: <strong style="color:#000000;">${finalCarrier}</strong></div>
                    <div>Người nhận: <strong style="color:#000000;">${receiverVal}</strong></div>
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
        const current3pl = arrFilterCarrier ? arrFilterCarrier.value : 'ALL';
        arrUpload3pl.value = current3pl === 'ALL' ? 'AUTO' : current3pl;
        arrUploadQuality.value = arrQuality ? arrQuality.value : 'Good';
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
                wh: arrWhs ? arrWhs.value : 'VNDL',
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

        const currentFilter = arrFilterCarrier ? arrFilterCarrier.value : 'ALL';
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
                if (arrFilterCarrier) arrFilterCarrier.value = 'ALL';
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
                if (arrFilterCarrier) arrFilterCarrier.value = 'SPX';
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
                if (arrFilterCarrier) arrFilterCarrier.value = 'GHN';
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
                if (arrFilterCarrier) arrFilterCarrier.value = 'WH';
                renderArriveTable();
                logMsg('🔍 Đang lọc: Chỉ đơn WH (Khác)');
            });
        }
    }

    if (arrBtnPrint) {
        arrBtnPrint.addEventListener('click', openPrintModal);
    }

    if (btnClosePrintModal) btnClosePrintModal.addEventListener('click', closePrintModal);
    if (btnCancelPrintModal) btnCancelPrintModal.addEventListener('click', closePrintModal);

    if (printCarrierSel) printCarrierSel.addEventListener('change', renderPaperSheet);
    if (printColorMode) printColorMode.addEventListener('change', renderPaperSheet);
    if (printReceiverInput) printReceiverInput.addEventListener('input', renderPaperSheet);
    if (printDateInput) printDateInput.addEventListener('input', renderPaperSheet);

    if (btnDoPrint) btnDoPrint.addEventListener('click', executePrintDirect);
    if (btnDoExcel) {
        btnDoExcel.addEventListener('click', () => {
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
            html += `<span class="afd-block-chip" title="SKU đang bị chặn: ${sku}">` +
                `<span>${sku}</span>` +
                `<button type="button" class="afd-block-chip-del" onclick="window.__afdRemoveBlockSku('${sku}')" title="Bỏ chặn SKU ${sku}">✕</button>` +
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
        inputInlineBlock.addEventListener('keydown', (e) => {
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
        btnOpenBlockModal.addEventListener('click', () => {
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
            errorTrackings: new Set()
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

    txtBlock.addEventListener('paste', () => {
        setTimeout(() => {
            const list = parseSkusFromText(txtBlock.value);
            const unique = Array.from(new Set(list));
            txtBlock.value = unique.join('\n');
            updateBlockModalCount();
        }, 50);
    });
    txtBlock.addEventListener('input', updateBlockModalCount);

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

    btnCloseBlockModal.addEventListener('click', closeBlockModal);
    btnCancelBlockModal.addEventListener('click', closeBlockModal);

    btnClearBlockModal.addEventListener('click', async () => {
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

    btnSaveBlockModal.addEventListener('click', () => {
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
            btn.textContent = `Lô ${bNum} (${ordCount})`;
            btn.classList.toggle('active', bNum === activeBatch);
        });
    }

    btnAddBatch.addEventListener('click', () => {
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
        btnDelBatch.addEventListener('click', () => deleteBatchByNum(activeBatch));
    }

    function switchBatch(num) {
        activeBatch = num;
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
        qcFileInput.addEventListener('change', async (e) => {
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
    qcBtnGetApi.addEventListener('click', async () => {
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
                r.checkStatus = '✅ Khớp (Đủ)';
                filledCount++;
            }
        });
        recalcTrackingErrorState(bData, trk);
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
        const isTracking = Boolean(resolvedTrackingFromAlias) || (rawVal in bData.referenceOrders) || isTrackingCode(rawVal);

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
            if (bData.scannedTrackings.has(val)) {
                logMsg(`⚠️ MÃ TRÙNG! Đơn ${val} đã có trong danh sách Lô ${activeBatch}.`, 'warn');
                showQcAlert(`⚠️ Đơn ${val} đã có sẵn trong Lô ${activeBatch}!`, 'warn');
                playBeepWarning();
                bData.currentTracking = val;
                renderQcTable();
                qcScanInput.focus();
                return;
            }

            // 3. Kiểm tra kho làm việc và chống quét nhầm kho (VNDL vs VNDB) giống FDv2
            const selectedWh = (qcWhCode ? qcWhCode.value : getWarehouseCode() || 'VNDL').toUpperCase();
            await switchWarehouse(selectedWh);

            const refEntry = bData.referenceOrders[val] || null;
            let orderAsn = (refEntry && refEntry.asn) ? refEntry.asn : '';
            let wmsItems = [];

            try {
                logMsg(`⏳ [WMS ĐỌC ĐƠN] Đang tra cứu mã ASN & danh sách SKU của đơn ${val} tại kho ${selectedWh}...`);
                showQcAlert(`⏳ Đang tra cứu đơn ${val} trên WMS (${selectedWh})...`, 'info');

                let orderInfo = await resolveOrderInfo(val, orderAsn);

                // Nếu không tìm thấy trên kho đang chọn, kiểm tra xem đơn có nằm ở kho kia không (giống FDv2 detect_order_warehouse)
                if (!orderInfo.asn && (!orderInfo.skus || orderInfo.skus.length === 0)) {
                    const actualWh = await detectOrderWarehouse(val, selectedWh);
                    if (actualWh && actualWh !== selectedWh) {
                        await switchWarehouse(selectedWh);
                        playBeepWarning();
                        const wrongWhMsg = `❌ LỖI SAI KHO! Đơn ${val} thuộc kho [${actualWh}], nhưng bạn đang chọn kho [${selectedWh}]!`;
                        logMsg(wrongWhMsg, 'err');
                        showQcAlert(wrongWhMsg, 'err');
                        afdToast(`${wrongWhMsg} Vui lòng chuyển sang kho ${actualWh} hoặc bỏ riêng đơn này ra!`, 'err', 'Cảnh báo lệch kho WMS', 6500);
                        qcScanInput.focus();
                        return;
                    }
                }

                orderAsn = orderInfo.asn || orderAsn || '';
                const orderId = orderInfo.orderId || '';

                if (orderAsn) {
                    logMsg(`  → Tìm thấy ASN: ${orderAsn}${orderId ? ' (Order: ' + orderId + ')' : ''}`);
                }

                // Tra cứu danh sách SKU vật lý, Receivable Qty và mã vạch UPC chính xác từ WMS (chuẩn FDv2)
                wmsItems = await fetchWmsOrderSkus(val, orderAsn, orderId, orderInfo.skus, orderInfo.qcTaskId || '');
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

            const isAutoFill = qcAutoQty && qcAutoQty.checked;

            if (wmsItems.length > 0) {
                let totalExpectedPieces = 0;
                let hasBlockedInOrder = false;

                wmsItems.forEach(item => {
                    const expQty = Number(item.returnQty) || 1;
                    totalExpectedPieces += expQty;
                    const isBlocked = skuBlockSet.has(item.sku) || skuBlockSet.has(String(item.sku || '').toUpperCase());
                    if (isBlocked) hasBlockedInOrder = true;

                    const recvQty = (!isBlocked && isAutoFill) ? expQty : 0;
                    const statusText = isBlocked
                        ? '⛔ BLOCK'
                        : (isAutoFill ? '✅ Khớp (Auto)' : '⏳ Chờ scan SKU');

                    bData.rows.push({
                        stt: bData.rows.length + 1,
                        tracking: val,
                        asn: orderAsn,
                        sku: item.sku,
                        sku_name: item.sku_name || '',
                        returnQty: expQty,
                        receiveQty: recvQty,
                        upcs: Array.isArray(item.upcs) ? item.upcs : [],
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
                    showQcAlert(`⚡ [Auto QC] Đơn ${val}: Đã tự động nhận đủ ${wmsItems.length} SKU (${totalExpectedPieces} món).`, 'ok');
                } else {
                    speakVoice('Có');
                    const isCombo = wmsItems.length > 1 || totalExpectedPieces > 1;
                    showQcAlert(
                        `🎯 Đơn ${val} (ASN: ${orderAsn || 'WMS'}): Cần kiểm ${wmsItems.length} mã SKU — Tổng ${totalExpectedPieces} món.${isCombo ? ' 📦 ĐƠN NHIỀU MÓN / COMBO!' : ''}`,
                        isCombo ? 'warn' : 'info'
                    );
                }

                logMsg(`🎯 [ĐƠN WMS] ${val} (ASN: ${orderAsn || 'WMS'}) ➔ Tải thành công ${wmsItems.length} SKU (Tổng cần trả: ${totalExpectedPieces} món).`, 'ok');
            } else {
                bData.rows.push({
                    stt: bData.rows.length + 1,
                    tracking: val,
                    asn: orderAsn,
                    sku: '— (Chưa Arrive / Không tìm thấy SKU) —',
                    sku_name: '',
                    returnQty: '?',
                    receiveQty: 0,
                    upcs: [],
                    isGhost: false,
                    checkStatus: '⚠️ Chưa Arrive / Lỗi Data',
                    wmsResult: '',
                    isBlocked: false
                });
                bData.errorTrackings.add(val);
                playBeepWarning();
                showQcAlert(`⚠️ Đơn ${val} chưa được Arrive hoặc không tìm thấy dữ liệu trên WMS!`, 'err');
                logMsg(`⚠️ [ĐƠN] Đơn ${val} chưa được Arrive hoặc không tìm thấy dữ liệu trên WMS!`, 'warn');
            }

            updateBatchPillsUI();
            renderQcTable();
            qcScanInput.focus();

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

                if (rq === eq) {
                    matchRow.checkStatus = '✅ Khớp (Đủ)';
                } else if (rq < eq) {
                    matchRow.checkStatus = `Scan ${rq}/${eq}`;
                } else {
                    matchRow.checkStatus = `⚠️ Lỗi/Dư (${rq} > ${eq})`;
                    bData.errorTrackings.add(bData.currentTracking);
                    playBeepWarning();
                    showQcAlert(`⚠️ DƯ HÀNG! SKU ${mappedSku}: Đã quét ${rq} > Cần nhận ${eq}!`, 'err');
                    logMsg(`⚠️ [LỖI DƯ] SKU ${mappedSku} bị dư! Nhận ${rq} > Cần nhận ${eq}`, 'err');
                    renderQcTable();
                    qcScanInput.focus();
                    return;
                }

                recalcTrackingErrorState(bData, bData.currentTracking);
                const allOrderDone = orderRows.every(r => r.receiveQty === r.returnQty && !r.isBlocked);
                if (allOrderDone) {
                    speakVoice('Đủ');
                    showQcAlert(`✅ ĐƠN ${bData.currentTracking} ĐÃ QUÉT ĐỦ 100% SỐ LƯỢNG! Mời bắn đơn tiếp theo.`, 'ok');
                } else {
                    speakVoice('Có');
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
                    checkStatus: '❌ Lỗi/SKU lạ',
                    wmsResult: '',
                    isBlocked: false
                });
                bData.errorTrackings.add(bData.currentTracking);
                playBeepWarning();
                showQcAlert(`❌ SAI HÀNG / SKU LẠ: ${mappedSku} không có trong đơn ${bData.currentTracking}!`, 'err');
                logMsg(`❌ [SKU LẠ] SKU ${mappedSku} KHÔNG CÓ trong đơn ${bData.currentTracking}!`, 'err');
            }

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
        row.checkStatus = '✅ Khớp (Đủ)';
        recalcTrackingErrorState(bData, row.tracking);
        renderQcTable();
        logMsg(`✅ [NHẬN ĐỦ MÓN] Đơn ${row.tracking} | SKU ${row.sku} ➔ ${row.receiveQty}/${row.returnQty}`, 'ok');
        afdToast(`Đã nhận đủ SKU ${row.sku} (${row.receiveQty}/${row.returnQty}).`, 'ok', 'Nhận đủ món', 2400);
    };

    window.__afdDeleteWholeOrder = async function(tracking) {
        if (!tracking) return;
        const bData = getCurrentBatch();
        const ok = await afdConfirm({
            title: 'Xóa đơn hàng khỏi Lô?',
            description: `Bạn có chắc muốn xóa toàn bộ đơn [${tracking}] khỏi Lô ${activeBatch}?`,
            confirmText: 'Xóa đơn',
            cancelText: 'Hủy',
            variant: 'destructive'
        });
        if (!ok) return;
        bData.rows = bData.rows.filter(r => r.tracking !== tracking);
        bData.scannedTrackings.delete(tracking);
        bData.errorTrackings.delete(tracking);
        if (bData.currentTracking === tracking) {
            const lastRow = bData.rows[bData.rows.length - 1];
            bData.currentTracking = lastRow ? lastRow.tracking : '';
        }
        updateBatchPillsUI();
        renderQcTable();
        logMsg(`🗑️ [XÓA ĐƠN] Đã xóa toàn bộ đơn ${tracking} khỏi Lô ${activeBatch}.`, 'info');
        afdToast(`Đã xóa đơn ${tracking} khỏi Lô ${activeBatch}.`, 'info', 'Đã xóa đơn', 2500);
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
        qcCtxMenu.innerHTML = `
            <div style="padding:5px 12px; font-size:10.5px; color:#94a3b8; border-bottom:1px solid #334155; font-weight:700;">
                📦 ${row.tracking} • ${row.sku}
            </div>
            <div class="afd-ctx-item" style="${itemStyle}" data-act="edit">✏️ Sửa số lượng nhận (Nhận: ${row.receiveQty})</div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#34d399;" data-act="fill-item">✓ Nhận đủ món này (${row.returnQty})</div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#10b981; font-weight:700;" data-act="fill-order">✓ Nhận đủ cả đơn (${row.tracking})</div>
            <div style="border-top:1px solid #334155; margin:3px 0;"></div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#38bdf8;" data-act="copy-trk">📋 Copy mã Tracking (${row.tracking})</div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#38bdf8;" data-act="copy-sku">📋 Copy mã SKU (${row.sku})</div>
            <div style="border-top:1px solid #334155; margin:3px 0;"></div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#fca5a5;" data-act="del-row">✕ Xóa dòng SKU này</div>
            <div class="afd-ctx-item" style="${itemStyle}; color:#f87171; font-weight:700;" data-act="del-order">🗑️ Xóa cả đơn (${row.tracking})</div>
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

    // Render Working Grid for Tab 2
    function renderQcTable() {
        const bData = getCurrentBatch();
        const rows = bData.rows;
        updateBatchPillsUI();

        // Cập nhật Badge dữ liệu đối chiếu
        if (bData.referenceTotalOrders > 0) {
            qcRefBadge.textContent = `📂 In-Transit: ${bData.referenceTotalOrders} đơn (${bData.referenceTotalSkus} SKU)`;
            qcRefBadge.style.color = '#34d399';
            qcRefBadge.style.borderColor = 'rgba(52, 211, 153, 0.4)';
        } else {
            qcRefBadge.textContent = '🌐 WMS Real-time';
            qcRefBadge.style.color = '#38bdf8';
            qcRefBadge.style.borderColor = 'rgba(56, 189, 248, 0.4)';
        }

        let totalExpectedSkus = 0;
        rows.forEach(r => {
            totalExpectedSkus += (typeof r.returnQty === 'number' ? r.returnQty : (r.isGhost ? 1 : 0));
        });

        const statExpectedEl = document.getElementById('afd-qc-stat-expected');
        if (statExpectedEl) statExpectedEl.textContent = totalExpectedSkus;

        const statOrdersEl = document.getElementById('afd-qc-stat-orders');
        if (statOrdersEl) statOrdersEl.textContent = bData.scannedTrackings.size;

        if (rows.length === 0) {
            qcTbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:#64748b;padding:16px;user-select:none;">Chưa quét đơn hàng nào. Hãy bắn mã đơn (Tracking) để tự động đọc SKU từ WMS!</td></tr>';
            document.getElementById('afd-qc-stat-skus').textContent = '0';
            document.getElementById('afd-qc-stat-ok').textContent = '0';
            document.getElementById('afd-qc-stat-err').textContent = '0';
            qcProgFill.style.width = '0%';
            qcProgPct.textContent = '0%';
            return;
        }

        let totalRecvSkus = 0;
        let okCount = 0;
        let errCount = 0;
        let html = '';

        // Đếm số đơn hoàn tất 100%
        const trackingStatusMap = {};
        rows.forEach(r => {
            if (!trackingStatusMap[r.tracking]) {
                trackingStatusMap[r.tracking] = { total: 0, matched: 0, hasErr: false };
            }
            trackingStatusMap[r.tracking].total += 1;
            if (r.checkStatus.includes('Khớp') || r.wmsResult.includes('Hoàn tất') || r.wmsResult.includes('Đã vào Box')) {
                trackingStatusMap[r.tracking].matched += 1;
            }
            if (r.checkStatus.includes('Lỗi') || r.isBlocked || r.checkStatus.includes('BLOCK')) {
                trackingStatusMap[r.tracking].hasErr = true;
            }
        });

        Object.values(trackingStatusMap).forEach(ts => {
            if (ts.matched === ts.total && !ts.hasErr) okCount++;
        });

        rows.forEach((r, idx) => {
            totalRecvSkus += (typeof r.receiveQty === 'number' ? r.receiveQty : 0);
            const isBlocked = skuBlockSet.has(r.sku) || r.isBlocked;
            if (isBlocked) r.checkStatus = '⛔ BLOCK';

            if (r.checkStatus.includes('Lỗi') || isBlocked || r.wmsResult.includes('Lỗi')) {
                errCount++;
            }

            const isLight = hud.classList.contains('afd-theme-light');
            let rowStyle = '';
            let statusBadgeStyle = '';

            if (isBlocked) {
                rowStyle = isLight ? 'background: #fee2e2; border-left: 3px solid #dc2626;' : 'background: rgba(239, 68, 68, 0.15); border-left: 3px solid #ef4444;';
                statusBadgeStyle = isLight ? 'color: #991b1b; background: #fecaca; font-weight: 700;' : 'color: #f87171; background: rgba(239, 68, 68, 0.25); font-weight: 700;';
            } else if (r.checkStatus.includes('Lỗi') || r.checkStatus.includes('SKU lạ') || r.checkStatus.includes('Chưa Arrive')) {
                rowStyle = isLight ? 'background: #fef2f2; border-left: 3px solid #ef4444;' : 'background: rgba(239, 68, 68, 0.12); border-left: 3px solid #ef4444;';
                statusBadgeStyle = isLight ? 'color: #b91c1c; background: #fee2e2; font-weight: 700;' : 'color: #fca5a5; background: rgba(239, 68, 68, 0.25); font-weight: 700;';
            } else if (r.checkStatus.includes('Thiếu')) {
                rowStyle = isLight ? 'background: #fffbeb; border-left: 3px solid #f59e0b;' : 'background: rgba(245, 158, 11, 0.12); border-left: 3px solid #f59e0b;';
                statusBadgeStyle = isLight ? 'color: #92400e; background: #fef3c7; font-weight: 700;' : 'color: #fbbf24; background: rgba(245, 158, 11, 0.25); font-weight: 700;';
            } else if (r.isGhost) {
                rowStyle = isLight ? 'background: #f8fafc; opacity: 0.75; font-style: italic;' : 'opacity: 0.45; font-style: italic; background: rgba(30, 41, 59, 0.35);';
                statusBadgeStyle = isLight ? 'color: #475569; background: #e2e8f0; font-weight: 600;' : 'color: #94a3b8; background: rgba(148, 163, 184, 0.1); font-weight: 500;';
            } else if (r.receiveQty > 0 && r.receiveQty === r.returnQty) {
                rowStyle = isLight ? 'background: #f0fdf4; border-left: 3px solid #10b981; font-weight: 600;' : 'background: rgba(16, 185, 129, 0.15); border-left: 3px solid #10b981; font-weight: 600;';
                statusBadgeStyle = isLight ? 'color: #065f46; background: #d1fae5; font-weight: 700;' : 'color: #34d399; background: rgba(16, 185, 129, 0.25); font-weight: 700;';
            } else if (r.receiveQty > 0) {
                rowStyle = isLight ? 'background: #f0f9ff; border-left: 3px solid #0284c7;' : 'background: rgba(56, 189, 248, 0.12); border-left: 3px solid #38bdf8;';
                statusBadgeStyle = isLight ? 'color: #075985; background: #e0f2fe; font-weight: 700;' : 'color: #38bdf8; background: rgba(56, 189, 248, 0.2); font-weight: 700;';
            } else {
                statusBadgeStyle = isLight ? 'color: #92400e; background: #fef3c7;' : 'color: #f59e0b; background: rgba(245, 158, 11, 0.1);';
            }

            const trackingColor = isLight ? (r.isGhost ? '#475569' : '#0f172a') : (r.isGhost ? '#cbd5e1' : '#ffffff');
            const skuColor = isBlocked ? (isLight ? '#b91c1c' : '#fca5a5') : (r.isGhost ? (isLight ? '#64748b' : '#94a3b8') : (isLight ? '#0284c7' : '#38bdf8'));
            const qtyColor = r.isGhost ? (isLight ? '#64748b' : '#94a3b8') : (isLight ? '#0f172a' : '#ffffff');
            const recvColor = r.isGhost ? (isLight ? '#94a3b8' : '#64748b') : (r.receiveQty === r.returnQty ? (isLight ? '#059669' : '#34d399') : (isLight ? '#0284c7' : '#38bdf8'));
            const wmsColor = (r.wmsResult.includes('Hoàn tất') || r.wmsResult.includes('Đã vào Box')) ? (isLight ? '#059669' : '#34d399') : (r.wmsResult.includes('Lỗi') ? (isLight ? '#dc2626' : '#f87171') : (isLight ? '#b45309' : '#f59e0b'));

            html += `
                <tr style="${rowStyle}; cursor:context-menu;" oncontextmenu="window.__afdOpenQcCtxMenu(event, ${idx})" title="Chuột phải để mở menu thao tác nhanh / Nhấp đúp cột Nhận để sửa SL">
                    <td style="text-align:center;color:${isLight ? '#475569' : '#94a3b8'};">${idx + 1}</td>
                    <td><strong style="color:${trackingColor};">${r.tracking}</strong></td>
                    <td style="color:${skuColor};font-weight:${r.isGhost ? '500' : '700'};" title="${r.sku_name || ''}">${r.sku}</td>
                    <td style="text-align:center;color:${qtyColor};">${r.returnQty}</td>
                    <td style="text-align:center;font-weight:700;color:${recvColor};cursor:pointer;text-decoration:underline dotted;" ondblclick="window.__afdEditQcRowQty(${idx})" title="Nhấp đúp để sửa số lượng nhận">${r.receiveQty}</td>
                    <td><span style="padding:2px 7px;border-radius:4px;font-size:11px;${statusBadgeStyle}">${r.checkStatus}</span></td>
                    <td style="font-size:11px;color:${wmsColor};">${r.wmsResult || 'Chưa chạy'}</td>
                    <td style="text-align:center;">
                        <button class="btn-del-row" onclick="window.__afdDeleteQcRow(${idx})" title="Xóa dòng này">❌</button>
                    </td>
                </tr>
            `;
        });

        qcTbody.innerHTML = html;
        document.getElementById('afd-qc-stat-skus').textContent = totalRecvSkus;
        document.getElementById('afd-qc-stat-ok').textContent = okCount;
        document.getElementById('afd-qc-stat-err').textContent = errCount;
    }

    window.__afdDeleteQcRow = function (idx) {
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
            } else {
                recalcTrackingErrorState(bData, removed.tracking);
            }
        }
        updateBatchPillsUI();
        renderQcTable();
    };

    qcBtnClear.addEventListener('click', async () => {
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

    // Helper tìm thông tin đơn (ASN, Order ID, QC Task ID, và SKU list nếu có) từ Tracking đa cổng WMS
    async function resolveOrderInfo(tracking, fallbackAsn = '') {
        const info = { asn: '', orderId: '', qcTaskId: '', skus: [] };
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

        // 1. Tìm trên RIQC scan_sheet_id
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

        // 2. Tìm trên Arrival scan_sheet_id
        if (!info.asn) {
            try {
                const r4 = await fetch('/api/apps/process/returninbound/arrival/scan_sheet_id', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                    body: JSON.stringify({ sheet_id: clean })
                });
                const d4 = await r4.json();
                if (d4.retcode === 0 && d4.data) {
                    const list = d4.data.list || [];
                    if (list.length > 0) {
                        info.asn = list[0].asn_id || list[0].inbound_id || list[0].asn || '';
                        info.orderId = list[0].order_id || list[0].order_sn || '';
                    }
                    if (!info.asn) info.asn = d4.data.asn_id || d4.data.inbound_id || d4.data.asn || '';
                }
            } catch (e) {}
        }

        // 3. Tìm trên Judge scan_sheet_id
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
                        info.asn = list[0].inbound_id || list[0].asn || '';
                        info.orderId = list[0].order_id || list[0].order_sn || '';
                    }
                    if (!info.asn) info.asn = d2.data.inbound_id || d2.data.asn || '';
                }
            } catch (e) {}
        }

        // 4. Tìm trên Receiving scan_sheet_id
        if (!info.asn) {
            try {
                const r3 = await fetch('/api/apps/process/returninbound/receiving/scan_sheet_id', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                    body: JSON.stringify({ sheet_id: clean })
                });
                const d3 = await r3.json();
                if (d3.retcode === 0 && d3.data) {
                    const list = d3.data.list || [];
                    if (list.length > 0) {
                        info.asn = list[0].inbound_id || list[0].asn || '';
                        info.orderId = list[0].order_id || list[0].order_sn || '';
                    }
                    if (!info.asn) info.asn = d3.data.inbound_id || d3.data.asn || '';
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
                        if (normOrderSkus.length > 0) {
                            chosen = dd.list.find(x => x && normOrderSkus.includes(cleanCodeStr(x.sku_id || x.sku).toUpperCase()));
                        }
                        if (!chosen) chosen = dd.list.find(x => x && Number(x.is_abnormal) === 0);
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
                    }
                } catch (eInfo) {}
            }));
        }

        return Object.values(skuMap).map(entry => ({
            sku: entry.sku,
            sku_name: entry.sku_name || '',
            returnQty: entry.returnQty || 1,
            upcs: Array.from(entry.upcs || [])
        }));
    }

    // Helper tìm QC Task ID
    async function fetchQcTaskId(asn, maxAttempts = 3) {
        if (!asn) return '';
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

    // Helper kiểm tra SKU đã được nhận vào Box từ trước chưa (giống is_item_already_received của FDv2)
    async function checkSkuAlreadyReceivedOnWms(inboundId, skuId) {
        if (!inboundId) return false;
        try {
            const r = await fetch(`/api/apps/process/returninbound/receiving/get_received_item_list?inbound_id=${encodeURIComponent(inboundId)}&pageno=1&count=100`);
            const d = await r.json();
            if (d && d.retcode === 0 && Array.isArray(d.data?.list) && d.data.list.length > 0) {
                if (!skuId) return true;
                const normSku = cleanCodeStr(skuId).toUpperCase();
                return d.data.list.some(it => {
                    const s1 = cleanCodeStr(it.sku_id || it.sku).toUpperCase();
                    const actualStr = String(it.actual_sku_id_and_qty_list || '').toUpperCase();
                    return s1 === normSku || actualStr.includes(normSku);
                });
            }
        } catch (e) {}
        return false;
    }

    let isWmsRunning = false;
    let stopWmsFlag = false;

    qcBtnStart.addEventListener('click', async () => {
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
        stopWmsFlag = false;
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

            items.forEach(it => { it.wmsResult = '⏳ Đang tra cứu WMS...'; });
            renderQcTable();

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
                    asn = await resolveAsnId(tracking, fallbackAsn);
                }

                if (!asn) {
                    logMsg(`  ❌ [LỖI ASN] Không tìm thấy mã ASN trên WMS cho đơn ${tracking}! Bỏ qua.`, 'err');
                    items.forEach(it => { it.wmsResult = '❌ Lỗi: Không tìm thấy ASN'; });
                    renderQcTable();
                    continue;
                }

                items.forEach(it => { it.asn = asn; });
                logMsg(`  → Mã Return ASN: ${asn}`);

                if (!qcTaskId && asn) {
                    qcTaskId = await fetchQcTaskId(asn);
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
                                    if (dSkuInfo.data.production_date) prodDate = dSkuInfo.data.production_date;
                                    if (dSkuInfo.data.expiration_date) expDate = dSkuInfo.data.expiration_date;
                                    if (dSkuInfo.data.lifecycle) lifeDays = Number(dSkuInfo.data.lifecycle) || 0;
                                }
                            } catch (e) {}

                            const rQc = await fetch('/api/apps/process/returninbound/riqc/save_qc_batch', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                body: JSON.stringify({
                                    task_id: qcTaskId,
                                    sku_id: item.sku,
                                    batch_qty: item.receiveQty,
                                    sku_quality: 0,
                                    production_date: prodDate,
                                    expiration_date: expDate,
                                    lifecycle: lifeDays,
                                    remark: '',
                                    return_qc_images: [],
                                    return_qc_videos: [],
                                    return_qc_check_list: [],
                                    return_reason: 0,
                                    uid: ''
                                })
                            });
                            const dQc = await rQc.json();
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
                        const rComp = await fetch('/api/apps/process/returninbound/riqc/complete_qc_task', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                            body: JSON.stringify({ task_id: qcTaskId, return_reason: 0 })
                        });
                        const dComp = await rComp.json();
                        logMsg(`  [QC COMPLETE] ${dComp.retcode === 0 ? '✅ Thành công' : 'ℹ️ ' + (dComp.message || 'Xong')}`);

                        // Gọi thêm confirm_auto_judge giống qc_confirm_auto_judge của FDv2
                        try {
                            await fetch('/api/apps/process/returninbound/riqc/confirm_auto_judge', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                body: JSON.stringify({ task_id: qcTaskId })
                            });
                        } catch (eAutoJ) {}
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

                if (!isAllJudged) {
                    // Xây dựng bảng ánh xạ judgeMap (bao gồm cả outbound_sku_id_list cho đơn Combo giống FDv2)
                    const judgeMap = {}; // { [skuUpper]: { judgeSkuId, qcItemNo } }
                    const registerJudgeItem = (jIt) => {
                        if (!jIt || typeof jIt !== 'object') return;
                        const jSku = cleanCodeStr(jIt.sku_id || jIt.sku);
                        const jNo = cleanCodeStr(jIt.qc_item_no || jIt.item_no);
                        if (jSku && jNo) {
                            judgeMap[jSku.toUpperCase()] = { judgeSkuId: jSku, qcItemNo: jNo };
                            if (Array.isArray(jIt.outbound_sku_id_list)) {
                                jIt.outbound_sku_id_list.forEach(outSku => {
                                    const cOut = cleanCodeStr(outSku).toUpperCase();
                                    if (cOut && !judgeMap[cOut]) {
                                        judgeMap[cOut] = { judgeSkuId: jSku, qcItemNo: jNo };
                                    }
                                });
                            }
                        }
                    };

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
                            const rJudge = await fetch('/api/apps/process/returninbound/judge/next_item_judge', {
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
                                    suggest_follow_up: 4,
                                    follow_up: 4,
                                    follow_up_remark: ''
                                })
                            });
                            const dJudge = await rJudge.json();
                            if (dJudge.retcode === 0) {
                                logMsg(`  [JUDGE OK] ✅ SKU ${judgeSkuId} (item_no: ${qcItemNo}) ➔ Receive (Mã 4) thành công!`, 'ok');
                            } else {
                                const jMsg = dJudge.message || 'WMS reject';
                                if (jMsg.toLowerCase().includes('already') || jMsg.toLowerCase().includes('judged') || jMsg.toLowerCase().includes('complete')) {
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
                            scannedItemNo = dScanRcv.data.item_no || (dScanRcv.data.list?.[0]?.item_no) || '';
                        }
                    } catch (e) {}

                    // 7.2 Lấy item_no & receiveSkuId của SKU đang chờ nhận (hỗ trợ cả actual_sku_id_and_qty_list cho Combo giống FDv2)
                    let receiveItemNo = scannedItemNo;
                    let receiveSkuId = item.sku;
                    try {
                        const rRcvSingle = await fetch(`/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id=${encodeURIComponent(targetId)}&sku_id=${encodeURIComponent(item.sku)}&qc_item_no=`);
                        const dRcvSingle = await rRcvSingle.json();
                        if (dRcvSingle.retcode === 0 && dRcvSingle.data?.list?.length > 0) {
                            receiveItemNo = dRcvSingle.data.list[0].item_no || receiveItemNo;
                            receiveSkuId = dRcvSingle.data.list[0].sku_id || receiveSkuId;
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
                                    receiveItemNo = matched.item_no || '';
                                    receiveSkuId = matched.sku_id || item.sku;
                                }
                            }
                        } catch (e) {}
                    }

                    if (!receiveItemNo) {
                        // Kiểm tra xem SKU thực chất đã được nhận vào Box chưa (giống FDv2 is_item_already_received)
                        if (await checkSkuAlreadyReceivedOnWms(targetId, item.sku)) {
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
                        const rSave = await fetch('/api/apps/process/returninbound/receiving/save_received_item', {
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
                        const dSave = await rSave.json();

                        if (dSave.retcode === 0) {
                            item.wmsResult = '✅ Đã vào Box';
                            item.checkStatus = '✅ Đã vào Box';
                            logMsg(`  [RECEIVE OK] ✅ SKU ${item.sku} (x${item.receiveQty}) ➔ Đã lưu vào Box [${boxId}]!`, 'ok');
                        } else if (await checkSkuAlreadyReceivedOnWms(targetId, item.sku)) {
                            item.wmsResult = '✅ Đã vào Box';
                            item.checkStatus = '✅ Đã vào Box';
                            logMsg(`  [RECEIVE OK] ✅ SKU ${item.sku} đã xác nhận nằm trong Box [${boxId}]!`, 'ok');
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
                    renderQcTable();
                    break;
                }
            } catch (errOrder) {
                items.forEach(it => { it.wmsResult = `❌ Lỗi: ${errOrder.message}`; });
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
        qcBtnStart.disabled = false;
        qcBtnStop.disabled = true;
        qcBtnGetApi.disabled = false;
        qcBtnClear.disabled = false;
        document.getElementById('afd-status-badge').className = 'afd-badge afd-badge-idle';
        document.getElementById('afd-status-badge').textContent = 'Sẵn sàng';
        logMsg('🏁 [WMS FINISH] Chu trình xử lý WMS hoàn tất!', 'ok');
        afdToast(`Đã hoàn tất chu trình xử lý WMS cho Lô ${activeBatch}!`, 'ok', 'Xử lý WMS hoàn tất');
    });

    qcBtnStop.addEventListener('click', () => {
        stopWmsFlag = true;
        logMsg('⏳ Đang dừng tiến trình WMS sau đơn hiện tại...', 'warn');
        afdToast('Đang dừng tiến trình WMS sau khi xong đơn hiện tại...', 'warn', 'Đang dừng');
    });

    // Export Excel for QC Data
    qcBtnExport.addEventListener('click', async () => {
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
            console.log('[AutoFD Auth] Result data:', data);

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
        const savedToken = localStorage.getItem('autofd_central_token') || localStorage.getItem('central_hub_tool_token');
        if (!savedToken) {
            if (isLocalTest) {
                window.__afdUnlockAuthGate('local-dev@shopee.com', 'Local Test');
                logMsg('🧪 [LOCAL TEST] Tự động mở khóa HUD trên môi trường Localhost để kiểm thử giao diện.', 'ok');
                afdToast('Đang chạy ở chế độ Local Test — Đã mở khóa giao diện HUD!', 'ok', 'Chế độ Test Local', 3500);
                return;
            }
            window.__afdShowAuthGate();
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
            window.__afdShowAuthGate();
            const errEl = document.getElementById('afd-auth-error-msg');
            if (errEl) {
                errEl.textContent = `Không thể kết nối máy chủ xác thực: ${e.message}`;
                errEl.style.display = 'block';
            }
        }
    };

    // Khởi chạy kiểm tra xác thực ngay khi nạp Tool
    window.__afdCheckAuthOnStartup();

})();
