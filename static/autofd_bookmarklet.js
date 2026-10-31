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

    function isTrackingCode(val) {
        if (!val) return false;
        const clean = val.trim().toUpperCase();
        for (const prefixes of Object.values(CARRIER_PREFIXES)) {
            for (const p of prefixes) {
                if (clean.startsWith(p)) return true;
            }
        }
        return clean.length >= 10 && /^[A-Z]/.test(clean);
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

    // ── 6. TẠO GIAO DIỆN FLOATING HUD PANEL ──────────────────────────────────
    const hud = document.createElement('div');
    hud.id = 'autofd-hud-panel';
    hud.innerHTML = `
        <style>
            #autofd-hud-panel {
                position: fixed;
                top: 20px;
                right: 20px;
                width: 800px;
                min-width: 580px;
                max-width: 98vw;
                height: 640px;
                min-height: 420px;
                max-height: 96vh;
                resize: both;
                overflow: hidden;
                background: #090d16;
                color: #f8fafc;
                border: 1px solid #334155;
                border-radius: 12px;
                box-shadow: 0 25px 60px rgba(0, 0, 0, 0.75);
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                font-size: 13px;
                z-index: 99999999;
                display: flex;
                flex-direction: column;
                transition: border-radius 0.15s ease;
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
                border-radius: 8px !important;
            }
            #autofd-hud-panel.afd-maximized .afd-body {
                max-height: none !important;
                height: calc(100% - 90px) !important;
            }
            #autofd-hud-panel.afd-maximized .afd-table-wrap {
                max-height: none !important;
                flex: 1 1 350px !important;
                min-height: 250px !important;
            }

            /* Minimized Mode */
            #autofd-hud-panel.afd-minimized {
                height: auto !important;
                min-height: 0 !important;
                max-height: none !important;
                resize: none !important;
                box-shadow: 0 8px 25px rgba(0, 0, 0, 0.7);
                border-radius: 8px !important;
            }
            #autofd-hud-panel.afd-minimized .afd-header {
                border-bottom: none !important;
                border-radius: 7px !important;
            }
            #autofd-hud-panel.afd-minimized .afd-tabs,
            #autofd-hud-panel.afd-minimized #afd-body-content,
            #autofd-hud-panel.afd-minimized .afd-log-section,
            #autofd-hud-panel.afd-minimized .afd-modal-overlay {
                display: none !important;
            }

            /* Header */
            #autofd-hud-panel .afd-header {
                background: linear-gradient(135deg, #ea580c, #c2410c);
                padding: 10px 14px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                cursor: move;
                font-weight: 700;
                font-size: 13.5px;
                color: #ffffff;
                border-bottom: 1px solid rgba(255, 255, 255, 0.15);
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-header-title {
                display: flex;
                align-items: center;
                gap: 8px;
            }
            #autofd-hud-panel .afd-header-actions {
                display: flex;
                align-items: center;
                gap: 4px;
            }
            #autofd-hud-panel .afd-header-actions button {
                background: transparent;
                border: none;
                color: #ffffff;
                cursor: pointer;
                font-size: 15px;
                padding: 2px 7px;
                border-radius: 4px;
                line-height: 1.2;
                transition: background 0.15s;
            }
            #autofd-hud-panel .afd-header-actions button:hover {
                background: rgba(255, 255, 255, 0.24);
            }
            #autofd-hud-panel .afd-badge {
                padding: 2px 7px;
                border-radius: 4px;
                font-size: 10px;
                font-weight: 700;
                text-transform: uppercase;
            }
            #autofd-hud-panel .afd-badge-idle { background: rgba(15, 23, 42, 0.6); color: #cbd5e1; }
            #autofd-hud-panel .afd-badge-running { background: #059669; color: #a7f3d0; }
            #autofd-hud-panel .afd-badge-paused { background: #b45309; color: #fde68a; }

            /* Top Tabs */
            #autofd-hud-panel .afd-tabs {
                display: flex;
                background: #0f172a;
                border-bottom: 1px solid #1e293b;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-tab-btn {
                flex: 1;
                padding: 9px 12px;
                background: transparent;
                border: none;
                color: #94a3b8;
                font-size: 12.5px;
                font-weight: 700;
                cursor: pointer;
                border-bottom: 2px solid transparent;
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 6px;
                transition: all 0.2s;
            }
            #autofd-hud-panel .afd-tab-btn:hover { color: #f8fafc; background: rgba(255,255,255,0.03); }
            #autofd-hud-panel .afd-tab-btn.active {
                color: #f97316;
                border-bottom-color: #f97316;
                background: rgba(249, 115, 22, 0.08);
            }

            /* Body & Panels */
            #autofd-hud-panel .afd-body {
                padding: 10px 14px;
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

            /* Control Bars */
            #autofd-hud-panel .afd-row {
                display: flex;
                gap: 8px;
                align-items: center;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-input {
                background: #1e293b;
                border: 1px solid #334155;
                color: #f8fafc;
                border-radius: 6px;
                padding: 6.5px 10px;
                font-size: 12px;
                outline: none;
                flex: 1;
                font-family: inherit;
            }
            #autofd-hud-panel .afd-input:focus {
                border-color: #f97316;
                box-shadow: 0 0 0 2px rgba(249, 115, 22, 0.2);
            }
            #autofd-hud-panel select.afd-input { cursor: pointer; }

            #autofd-hud-panel .afd-btn {
                background: #1e293b;
                color: #f8fafc;
                border: 1px solid #334155;
                padding: 6px 11px;
                border-radius: 6px;
                font-size: 11.5px;
                font-weight: 600;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 5px;
                transition: all 0.15s;
                white-space: nowrap;
            }
            #autofd-hud-panel .afd-btn:hover:not(:disabled) {
                background: #334155;
                border-color: #475569;
            }
            #autofd-hud-panel .afd-btn:disabled { opacity: 0.45; cursor: not-allowed; }
            #autofd-hud-panel .afd-btn-primary { background: #ea580c; border-color: #c2410c; color: #ffffff; }
            #autofd-hud-panel .afd-btn-primary:hover:not(:disabled) { background: #f97316; }
            #autofd-hud-panel .afd-btn-success { background: #059669; border-color: #047857; color: #ffffff; }
            #autofd-hud-panel .afd-btn-success:hover:not(:disabled) { background: #10b981; }
            #autofd-hud-panel .afd-btn-danger { background: rgba(239, 68, 68, 0.18); border-color: rgba(239, 68, 68, 0.4); color: #fca5a5; }
            #autofd-hud-panel .afd-btn-danger:hover:not(:disabled) { background: #ef4444; color: #ffffff; }

            /* Stats Counter */
            #autofd-hud-panel .afd-stat-bar {
                display: flex;
                gap: 6px;
                background: #131b2e;
                padding: 6px 10px;
                border-radius: 8px;
                border: 1px solid #233148;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-stat-item {
                flex: 1;
                display: flex;
                flex-direction: column;
                align-items: center;
            }
            #autofd-hud-panel .afd-stat-val {
                font-size: 16.5px;
                font-weight: 800;
                font-family: monospace;
                color: #fb923c;
            }
            #autofd-hud-panel .afd-stat-lbl {
                font-size: 11px;
                color: #94a3b8;
                text-transform: uppercase;
                font-weight: 700;
                margin-top: 1px;
            }

            /* Batch Sub-tabs */
            #autofd-hud-panel .afd-batch-nav {
                display: flex;
                gap: 5px;
                align-items: center;
                background: #131b2e;
                padding: 4px 6px;
                border-radius: 6px;
                border: 1px solid #233148;
                overflow-x: auto;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-batch-pill {
                padding: 3px 9px;
                font-size: 11px;
                font-weight: 700;
                border-radius: 4px;
                background: transparent;
                border: 1px solid transparent;
                color: #94a3b8;
                cursor: pointer;
            }
            #autofd-hud-panel .afd-batch-pill.active {
                background: #f97316;
                color: #ffffff;
                border-color: #ea580c;
            }
            #autofd-hud-panel .afd-batch-pill-add {
                padding: 2px 7px;
                font-size: 11px;
                border-radius: 4px;
                background: #1e293b;
                border: 1px dashed #475569;
                color: #cbd5e1;
                cursor: pointer;
            }
            #autofd-hud-panel .afd-batch-pill-add:hover { background: #334155; color: #fff; }

            /* Table Wrap */
            #autofd-hud-panel .afd-table-wrap {
                flex: 1 1 180px;
                min-height: 140px;
                overflow-y: auto;
                border: 1px solid #233148;
                border-radius: 6px;
                background: #060911;
            }
            #autofd-hud-panel table {
                width: 100%;
                border-collapse: collapse;
                font-size: 12.5px;
            }
            #autofd-hud-panel th {
                background: #131b2e;
                color: #94a3b8;
                padding: 6px 8px;
                text-align: left;
                position: sticky;
                top: 0;
                font-weight: 700;
                border-bottom: 1px solid #233148;
                z-index: 2;
                user-select: text !important;
            }
            #autofd-hud-panel td {
                padding: 5px 8px;
                border-bottom: 1px solid #131b2e;
                color: #cbd5e1;
                font-family: monospace;
                user-select: text !important;
            }
            #autofd-hud-panel tr:hover td { background: rgba(255, 255, 255, 0.05); }
            #autofd-hud-panel .row-blocked td { background: rgba(239, 68, 68, 0.16) !important; color: #fca5a5 !important; }
            #autofd-hud-panel .row-ok td { background: rgba(16, 185, 129, 0.08) !important; }
            #autofd-hud-panel .row-err td { background: rgba(239, 68, 68, 0.12) !important; }
            #autofd-hud-panel .btn-del-row {
                background: transparent;
                border: none;
                color: #94a3b8;
                cursor: pointer;
                font-size: 13px;
                padding: 1px 4px;
                border-radius: 3px;
                user-select: none;
            }
            #autofd-hud-panel .btn-del-row:hover { background: #ef4444; color: #fff; }

            /* Progress Bar */
            #autofd-hud-panel .afd-progress-box {
                display: flex;
                flex-direction: column;
                gap: 4px;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-progress-bar {
                height: 6px;
                background: #1e293b;
                border-radius: 3px;
                overflow: hidden;
            }
            #autofd-hud-panel .afd-progress-fill {
                height: 100%;
                width: 0%;
                background: linear-gradient(90deg, #ea580c, #10b981);
                transition: width 0.2s ease;
            }

            /* Log Console Section */
            #autofd-hud-panel .afd-log-section {
                display: flex;
                flex-direction: column;
                gap: 3px;
                flex-shrink: 0;
            }
            #autofd-hud-panel .afd-log-resizer {
                height: 8px;
                cursor: ns-resize;
                display: flex;
                align-items: center;
                justify-content: center;
                margin: 2px 0 1px 0;
                user-select: none;
                -webkit-user-select: none;
            }
            #autofd-hud-panel .afd-resizer-handle {
                width: 48px;
                height: 3px;
                background: #334155;
                border-radius: 3px;
                transition: background 0.15s, width 0.15s;
            }
            #autofd-hud-panel .afd-log-resizer:hover .afd-resizer-handle {
                background: #ea580c;
                width: 72px;
            }
            #autofd-hud-panel .afd-log-box {
                background: #03060c;
                border: 1px solid #182234;
                border-radius: 6px;
                padding: 6px 10px;
                height: 95px;
                min-height: 45px;
                max-height: 480px;
                overflow-y: auto;
                resize: vertical;
                font-family: "JetBrains Mono", Consolas, monospace;
                font-size: 12px;
                color: #94a3b8;
                line-height: 1.45;
                user-select: text !important;
            }
            #autofd-hud-panel .afd-log-line { word-break: break-all; }
            #autofd-hud-panel .afd-log-line.ok { color: #34d399; }
            #autofd-hud-panel .afd-log-line.warn { color: #fbbf24; }
            #autofd-hud-panel .afd-log-line.err { color: #f87171; }

            /* Modal Overlay & Blocklist Dialog */
            #autofd-hud-panel .afd-modal-overlay {
                position: absolute;
                top: 0;
                left: 0;
                right: 0;
                bottom: 0;
                background: rgba(3, 7, 18, 0.78);
                backdrop-filter: blur(4px);
                z-index: 1000;
                display: flex;
                align-items: center;
                justify-content: center;
                padding: 16px;
            }
            #autofd-hud-panel .afd-modal-dialog {
                background: #0f172a;
                border: 1px solid #334155;
                border-radius: 10px;
                width: 100%;
                max-width: 520px;
                box-shadow: 0 20px 45px rgba(0, 0, 0, 0.85);
                display: flex;
                flex-direction: column;
                overflow: hidden;
            }
            #autofd-hud-panel .afd-modal-header {
                padding: 10px 14px;
                background: #1e293b;
                border-bottom: 1px solid #334155;
                display: flex;
                align-items: center;
                justify-content: space-between;
                font-weight: 700;
                font-size: 13px;
                color: #f1f5f9;
                user-select: none;
            }
            #autofd-hud-panel .afd-modal-body {
                padding: 14px;
                display: flex;
                flex-direction: column;
            }
            #autofd-hud-panel .afd-modal-footer {
                padding: 10px 14px;
                background: #090d16;
                border-top: 1px solid #1e293b;
                display: flex;
                justify-content: space-between;
                align-items: center;
                user-select: none;
            }
            #autofd-hud-panel .afd-textarea {
                width: 100%;
                height: 180px;
                background: #03060c;
                border: 1px solid #334155;
                border-radius: 6px;
                color: #f8fafc;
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
                border-color: #ea580c;
                box-shadow: 0 0 0 1px #ea580c;
            }
            /* Dropdown Menu */
            #autofd-hud-panel .afd-dropdown-menu {
                transition: opacity 0.15s ease, transform 0.15s ease;
            }
            #autofd-hud-panel .afd-dropdown-item:hover {
                background: #1e293b;
            }

            /* Draggable Border Strips (Kéo thả từ viền xung quanh panel) */
            #autofd-hud-panel .afd-drag-edge {
                position: absolute;
                z-index: 1000;
                cursor: move;
                transition: background 0.15s ease;
            }
            #autofd-hud-panel .afd-drag-edge-top {
                top: 0;
                left: 0;
                right: 0;
                height: 8px;
            }
            #autofd-hud-panel .afd-drag-edge-left {
                top: 0;
                left: 0;
                bottom: 0;
                width: 8px;
            }
            #autofd-hud-panel .afd-drag-edge-right {
                top: 0;
                right: 0;
                bottom: 25px; /* Giữ góc dưới phải cho resize */
                width: 8px;
            }
            #autofd-hud-panel .afd-drag-edge-bottom {
                bottom: 0;
                left: 0;
                right: 25px; /* Giữ góc dưới phải cho resize */
                height: 8px;
            }
            #autofd-hud-panel .afd-drag-edge:hover {
                background: rgba(234, 88, 12, 0.45);
            }

            /* Light Theme Styles - Tương phản cao, sắc nét, dễ đọc 100% */
            #autofd-hud-panel.afd-theme-light {
                background: #ffffff !important;
                color: #020617 !important;
                border: 1.5px solid #94a3b8 !important;
                box-shadow: 0 25px 60px rgba(15, 23, 42, 0.25) !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-panel-tab span,
            #autofd-hud-panel.afd-theme-light .afd-row span {
                color: #334155 !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-tabs {
                background: #f1f5f9 !important;
                border-bottom: 1.5px solid #cbd5e1 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-tab-btn {
                color: #334155 !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-tab-btn:hover {
                color: #ea580c !important;
                background: #e2e8f0 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-tab-btn.active {
                color: #ea580c !important;
                background: #ffffff !important;
                border-bottom: 2.5px solid #ea580c !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-stat-bar {
                background: #f8fafc !important;
                border: 1.5px solid #cbd5e1 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-stat-lbl {
                color: #334155 !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-stat-val {
                color: #020617 !important;
                font-weight: 800 !important;
            }
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-total { color: #020617 !important; }
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-spx { color: #047857 !important; }
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-ghn { color: #0369a1 !important; }
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-wh { color: #b45309 !important; }
            #autofd-hud-panel.afd-theme-light #afd-qc-stat-orders { color: #0369a1 !important; }
            #autofd-hud-panel.afd-theme-light #afd-qc-stat-expected { color: #6d28d9 !important; }
            #autofd-hud-panel.afd-theme-light #afd-qc-stat-skus { color: #c2410c !important; }
            #autofd-hud-panel.afd-theme-light #afd-qc-stat-ok { color: #047857 !important; }
            #autofd-hud-panel.afd-theme-light #afd-qc-stat-err { color: #b91c1c !important; }
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-total-sub,
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-spx-sub,
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-ghn-sub,
            #autofd-hud-panel.afd-theme-light #afd-arr-stat-wh-sub {
                color: #475569 !important;
                font-weight: 600 !important;
            }

            #autofd-hud-panel.afd-theme-light .afd-input,
            #autofd-hud-panel.afd-theme-light .afd-select,
            #autofd-hud-panel.afd-theme-light select.afd-input {
                background: #ffffff !important;
                border: 1.5px solid #94a3b8 !important;
                color: #020617 !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-input::placeholder {
                color: #64748b !important;
                font-weight: 500 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-input:focus {
                border-color: #ea580c !important;
                box-shadow: 0 0 0 2px rgba(234, 88, 12, 0.25) !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn {
                background: #f1f5f9 !important;
                border: 1.5px solid #94a3b8 !important;
                color: #0f172a !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn:hover {
                background: #e2e8f0 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn-primary {
                background: linear-gradient(135deg, #ea580c, #c2410c) !important;
                color: #ffffff !important;
                border: none !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn-success {
                background: linear-gradient(135deg, #059669, #047857) !important;
                color: #ffffff !important;
                border: none !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn-danger {
                background: #fee2e2 !important;
                border: 1.5px solid #fca5a5 !important;
                color: #991b1b !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-btn-danger:hover {
                background: #dc2626 !important;
                color: #ffffff !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-table-wrap {
                background: #ffffff !important;
                border: 1.5px solid #94a3b8 !important;
            }
            #autofd-hud-panel.afd-theme-light table {
                background: #ffffff !important;
            }
            #autofd-hud-panel.afd-theme-light th {
                background: #e2e8f0 !important;
                color: #020617 !important;
                border-bottom: 2px solid #94a3b8 !important;
                font-weight: 800 !important;
                font-size: 12.5px !important;
            }
            #autofd-hud-panel.afd-theme-light td {
                color: #020617 !important;
                border-bottom: 1px solid #cbd5e1 !important;
                font-weight: 600 !important;
                font-size: 12.5px !important;
            }
            #autofd-hud-panel.afd-theme-light td strong {
                color: #000000 !important;
                font-weight: 800 !important;
            }
            #autofd-hud-panel.afd-theme-light tr:hover td {
                background: #f1f5f9 !important;
            }
            #autofd-hud-panel.afd-theme-light .row-blocked td {
                background: #fee2e2 !important;
                color: #991b1b !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .row-ok td {
                background: #ecfdf5 !important;
            }
            #autofd-hud-panel.afd-theme-light .row-err td {
                background: #fef2f2 !important;
            }
            #autofd-hud-panel.afd-theme-light .btn-del-row {
                color: #64748b !important;
            }
            #autofd-hud-panel.afd-theme-light .btn-del-row:hover {
                color: #ffffff !important;
                background: #dc2626 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-log-box {
                background: #f8fafc !important;
                border: 1.5px solid #94a3b8 !important;
                color: #020617 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-log-line {
                color: #1e293b !important;
                font-weight: 500 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-log-line.ok {
                color: #047857 !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-log-line.warn {
                color: #b45309 !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-log-line.err {
                color: #b91c1c !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-log-resizer:hover .afd-resizer-handle {
                background: #ea580c;
            }
            #autofd-hud-panel.afd-theme-light .afd-dropdown-menu {
                background: #ffffff !important;
                border-color: #94a3b8 !important;
                box-shadow: 0 10px 25px rgba(0, 0, 0, 0.15) !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-dropdown-item {
                color: #020617 !important;
                font-weight: 600 !important;
                border-bottom-color: #f1f5f9 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-dropdown-item:hover {
                background: #f1f5f9 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-modal-dialog {
                background: #ffffff !important;
                border: 1.5px solid #94a3b8 !important;
                color: #020617 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-modal-header {
                background: #f1f5f9 !important;
                color: #020617 !important;
                border-bottom: 1.5px solid #cbd5e1 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-modal-footer {
                background: #f8fafc !important;
                border-top: 1.5px solid #cbd5e1 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-textarea {
                background: #ffffff !important;
                border: 1.5px solid #94a3b8 !important;
                color: #020617 !important;
                font-weight: 600 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-batch-nav {
                background: #f1f5f9 !important;
                border: 1.5px solid #cbd5e1 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-batch-pill {
                color: #334155 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-batch-pill.active {
                background: #ea580c !important;
                color: #ffffff !important;
                border-color: #ea580c !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-batch-pill-add {
                background: #ffffff !important;
                border: 1.5px dashed #94a3b8 !important;
                color: #1e293b !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-blocklist-inline-box {
                background: #ffffff !important;
                border: 1.5px solid #f87171 !important;
            }
            #autofd-hud-panel.afd-theme-light #afd-input-inline-block {
                background: #fff1f2 !important;
                border: 1px dashed #fca5a5 !important;
                color: #991b1b !important;
            }
            #autofd-hud-panel.afd-theme-light #afd-input-inline-block::placeholder {
                color: #f87171 !important;
            }
            #autofd-hud-panel.afd-theme-light #afd-qc-ref-badge {
                background: #e0f2fe !important;
                border: 1.5px solid #7dd3fc !important;
                color: #0369a1 !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light #afd-qc-wh-code {
                background: #f1f5f9 !important;
                color: #0369a1 !important;
                border: 1.5px solid #94a3b8 !important;
            }
            #autofd-hud-panel.afd-theme-light #afd-auth-badge {
                background: #e2e8f0 !important;
                border: 1.5px solid #cbd5e1 !important;
                color: #020617 !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-progress-bar {
                background: #e2e8f0 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-progress-box span {
                color: #334155 !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light #afd-block-count {
                color: #dc2626 !important;
                font-weight: 800 !important;
            }
            #autofd-hud-panel.afd-theme-light #afd-btn-open-block-modal {
                color: #0284c7 !important;
                font-weight: 700 !important;
            }
            .afd-block-chip {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                background: rgba(239, 68, 68, 0.2);
                border: 1px solid rgba(239, 68, 68, 0.5);
                color: #fca5a5;
                font-size: 11px;
                font-weight: 600;
                padding: 2px 6px;
                border-radius: 4px;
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
            .afd-block-chip-del:hover {
                color: #ffffff;
            }
            #autofd-hud-panel.afd-theme-light .afd-block-chip {
                background: #fee2e2 !important;
                border: 1px solid #fca5a5 !important;
                color: #991b1b !important;
                font-weight: 700 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-block-chip-del {
                color: #dc2626 !important;
                font-weight: 800 !important;
            }
            #autofd-hud-panel.afd-theme-light .afd-block-chip-del:hover {
                color: #7f1d1d !important;
            }
        </style>

        <!-- 4 Draggable Border Strips (Kéo thả từ viền xung quanh panel) -->
        <div class="afd-drag-edge afd-drag-edge-top" title="Kéo để di chuyển cửa sổ (Bấm 📍 hoặc Alt+R để đặt lại vị trí)"></div>
        <div class="afd-drag-edge afd-drag-edge-left" title="Kéo để di chuyển cửa sổ"></div>
        <div class="afd-drag-edge afd-drag-edge-right" title="Kéo để di chuyển cửa sổ"></div>
        <div class="afd-drag-edge afd-drag-edge-bottom" title="Kéo để di chuyển cửa sổ"></div>

        <!-- Header -->
        <div class="afd-header" id="afd-header-drag" title="Giữ và kéo để di chuyển cửa sổ">
            <div class="afd-header-title">
                <span>📦</span>
                <span>Auto Fail Delivery Assistant</span>
                <span class="afd-badge afd-badge-idle" id="afd-status-badge">Sẵn sàng</span>
            </div>
            <div class="afd-header-actions" style="display:flex; align-items:center; gap:6px;">
                <div id="afd-auth-badge" style="display:none; align-items:center; gap:5px; font-size:11px; padding:2px 8px; border-radius:12px; background:rgba(30,41,59,0.7); border:1px solid #334155; color:#cbd5e1; margin-right:4px;">
                    <span style="color:#38bdf8;">👤</span>
                    <span id="afd-auth-user-email" style="font-weight:600; max-width:130px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">User</span>
                    <button id="afd-auth-btn-logout" onclick="if(window.__afdLogout)window.__afdLogout();" title="Đăng xuất tài khoản Central Hub" style="background:none; border:none; color:#f87171; cursor:pointer; font-size:11px; padding:0 2px; font-weight:700;">[Thoát]</button>
                </div>
                <button id="afd-btn-reset-pos" title="Đặt lại vị trí góc phải trên (Alt+R)" style="font-size:13px;">📍</button>
                <button id="afd-btn-theme" title="Đổi giao diện Sáng / Tối" style="font-size:13px;">🌓</button>
                <button id="afd-btn-min" title="Thu nhỏ / Hiện lại">−</button>
                <button id="afd-btn-max" title="Phóng to toàn màn hình / Thu nhỏ">🗖</button>
                <button id="afd-btn-close" title="Đóng cửa sổ">×</button>
            </div>
        </div>

        <!-- Top Navigation Tabs -->
        <div class="afd-tabs">
            <button class="afd-tab-btn active" id="afd-tabbtn-arr" onclick="window.__afdSwitchTab('arr')">
                <span>🚚</span> 1. Arriving Auto
            </button>
            <button class="afd-tab-btn" id="afd-tabbtn-qc" onclick="window.__afdSwitchTab('qc')">
                <span>📋</span> 2. QC → Judge → Mass Receive
            </button>
        </div>

        <!-- Main Body -->
        <div class="afd-body" id="afd-body-content">
            
            <!-- ══════════════ TAB 1: ARRIVING AUTO ══════════════ -->
            <div class="afd-panel-tab active" id="afd-panel-arr">
                <!-- Bar 1: WHS & ORDER STATUS & RETURN 3PL & ARRIVE MODE & Sound -->
                <div class="afd-row">
                    <div style="flex: 0.9; display:flex; flex-direction:column; gap:2px;">
                        <span style="font-size:10px;color:#94a3b8;font-weight:700;">WHS</span>
                        <select id="afd-arr-whs" class="afd-input" style="font-weight:700;color:#f97316;">
                            <option value="VNDL">Kho VNDL</option>
                            <option value="VNDB">Kho VNDB</option>
                        </select>
                    </div>
                    <div style="flex: 1; display:flex; flex-direction:column; gap:2px;">
                        <span style="font-size:10px;color:#94a3b8;font-weight:700;">ORDER STATUS</span>
                        <select id="afd-arr-quality" class="afd-input">
                            <option value="Good">Good (Bình thường)</option>
                            <option value="Damage">Damage (Hư hỏng)</option>
                        </select>
                    </div>
                    <div style="flex: 1.1; display:flex; flex-direction:column; gap:2px;">
                        <span style="font-size:10px;color:#94a3b8;font-weight:700;">RETURN 3PL</span>
                        <select id="afd-arr-filter-carrier" class="afd-input" style="font-weight:700;color:#34d399;">
                            <option value="ALL">🌐 Tất cả 3PL</option>
                            <option value="SPX">🚚 SPX (Shopee Xpress)</option>
                            <option value="GHN">🚛 GHN (Giao Hàng Nhanh)</option>
                            <option value="WH">🏢 WH (Khác/Kho)</option>
                        </select>
                    </div>
                    <div style="flex: 1.1; display:flex; flex-direction:column; gap:2px;">
                        <span style="font-size:10px;color:#94a3b8;font-weight:700;">ARRIVE MODE</span>
                        <select id="afd-arr-mode" class="afd-input" style="font-weight:600;color:#38bdf8;">
                            <option value="auto">⚡ Arrive tức thì</option>
                            <option value="batch">📦 Gom đợt (Run)</option>
                        </select>
                    </div>
                    <div style="display:flex; flex-direction:column; gap:2px; justify-content:flex-end;">
                        <span style="font-size:10px;color:#94a3b8;font-weight:700;">ÂM THANH</span>
                        <button class="afd-btn" id="afd-arr-btn-sound" style="height:30px;font-weight:700;color:#34d399;">🔊 Bật (Ting)</button>
                    </div>
                </div>

                <!-- Bar 2: Scan Input -->
                <div class="afd-row">
                    <input type="text" id="afd-arr-input" class="afd-input" placeholder="Bắn barcode mã vận đơn / tracking (Enter)..." autocomplete="off" autofocus>
                    <button class="afd-btn afd-btn-primary" id="afd-arr-btn-scan">Quét đơn</button>
                </div>

                <!-- Bar 3: Stats -->
                <div class="afd-stat-bar">
                    <div class="afd-stat-item" id="afd-stat-box-total" style="cursor:pointer;" title="Bấm để lọc tất cả ĐVVC">
                        <span class="afd-stat-val" id="afd-arr-stat-total">0</span>
                        <span class="afd-stat-lbl">Tổng scan</span>
                        <span id="afd-arr-stat-total-sub" style="font-size:10px; font-weight:600; color:#94a3b8; white-space:nowrap; margin-top:1px;">(0 good / 0 damage)</span>
                    </div>
                    <div class="afd-stat-item" id="afd-stat-box-spx" style="cursor:pointer;" title="Bấm để lọc chỉ đơn SPX">
                        <span class="afd-stat-val" style="color:#34d399;" id="afd-arr-stat-spx">0</span>
                        <span class="afd-stat-lbl">SPX</span>
                        <span id="afd-arr-stat-spx-sub" style="font-size:10px; font-weight:600; color:#94a3b8; white-space:nowrap; margin-top:1px;">(0 good / 0 damage)</span>
                    </div>
                    <div class="afd-stat-item" id="afd-stat-box-ghn" style="cursor:pointer;" title="Bấm để lọc chỉ đơn GHN">
                        <span class="afd-stat-val" style="color:#38bdf8;" id="afd-arr-stat-ghn">0</span>
                        <span class="afd-stat-lbl">GHN</span>
                        <span id="afd-arr-stat-ghn-sub" style="font-size:10px; font-weight:600; color:#94a3b8; white-space:nowrap; margin-top:1px;">(0 good / 0 damage)</span>
                    </div>
                    <div class="afd-stat-item" id="afd-stat-box-wh" style="cursor:pointer;" title="Bấm để lọc chỉ đơn WH (Khác)">
                        <span class="afd-stat-val" style="color:#f59e0b;" id="afd-arr-stat-wh">0</span>
                        <span class="afd-stat-lbl">WH (Khác)</span>
                        <span id="afd-arr-stat-wh-sub" style="font-size:10px; font-weight:600; color:#94a3b8; white-space:nowrap; margin-top:1px;">(0 good / 0 damage)</span>
                    </div>
                </div>

                <!-- Table 1: Arrive Data -->
                <div class="afd-table-wrap">
                    <table id="afd-arr-table">
                        <thead>
                            <tr>
                                <th style="width: 26px;">#</th>
                                <th>Mã Vận Đơn</th>
                                <th style="width: 52px; text-align:center;">WHS</th>
                                <th style="width: 52px; text-align:center;">3PL</th>
                                <th style="width: 65px; text-align:center;">Status</th>
                                <th style="width: 60px; text-align:center;">Giờ</th>
                                <th>Kết Quả WMS</th>
                                <th style="width: 30px; text-align:center;">Xóa</th>
                            </tr>
                        </thead>
                        <tbody id="afd-arr-tbody">
                            <tr><td colspan="8" style="text-align:center;color:#64748b;padding:14px;">Chưa có đơn hàng nào được quét</td></tr>
                        </tbody>
                    </table>
                </div>

                <!-- Bar 4: Action Controls -->
                <div class="afd-row">
                    <button class="afd-btn afd-btn-success" id="afd-arr-btn-run" style="flex: 1.8;">🚀 Run Arriving WMS</button>
                    <button class="afd-btn afd-btn-danger" id="afd-arr-btn-stop" style="flex: 0.9;" disabled>⏹ Stop</button>
                    <button class="afd-btn afd-btn-primary" id="afd-arr-btn-print" style="flex: 1.8; background:#ea580c; font-weight:700;" title="Xem trước và in phiếu giao nhận hàng trả / Xuất Excel">🖨️ Export &amp; Print</button>
                    <button class="afd-btn" id="afd-arr-btn-upload" style="flex: 1.5; font-weight:600; background:#0284c7; color:#fff;" title="Nạp danh sách đơn từ Excel/Clipboard để Run WMS không cần scan">📂 Upload Data</button>
                    <button class="afd-btn" id="afd-arr-btn-clear" style="flex: 0.8;">🗑️ Xóa</button>
                </div>
            </div>

            <!-- ══════════════ TAB 2: QC → JUDGE → MASS RECEIVE ══════════════ -->
            <div class="afd-panel-tab" id="afd-panel-qc">
                <!-- Top Control Section: Left 3-Row Controls + Right 3-Row SKU Blocklist -->
                <div style="display:flex; gap:10px; align-items:stretch; margin-bottom:8px;">
                    <!-- LEFT COLUMN (flex: 1) -->
                    <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:6px;">
                        <!-- ROW 1: Box ID, Kho, Get API Data, WMS Real-time Badge, Xóa Bảng -->
                        <div class="afd-row" style="margin-bottom:0; align-items:flex-end; gap:6px; flex-wrap:nowrap;">
                            <div style="width:95px; display:flex; flex-direction:column; gap:2px; flex-shrink:0;">
                                <span style="font-size:11px;color:#94a3b8;font-weight:700;text-transform:uppercase;">📦 MÃ BOX</span>
                                <input type="text" id="afd-qc-box-id" class="afd-input" value="" placeholder="Ví dụ: RIB03306" style="height:32px; font-weight:600; padding:4px 8px;">
                            </div>
                            <div style="width:65px; display:flex; flex-direction:column; gap:2px; flex-shrink:0;">
                                <span style="font-size:11px;color:#94a3b8;font-weight:700;text-transform:uppercase;">🏢 KHO</span>
                                <input type="text" id="afd-qc-wh-code" class="afd-input" style="height:32px; font-weight:700; color:#38bdf8; text-align:center; background:rgba(56,189,248,0.08); padding:4px 2px;" value="${getWarehouseCode()}" readonly>
                            </div>
                            <div style="width:95px; display:flex; flex-direction:column; gap:2px; flex-shrink:0;">
                                <span style="font-size:11px;color:#38bdf8;font-weight:700;text-transform:uppercase;">⚡ DỰ PHÒNG</span>
                                <button class="afd-btn" id="afd-qc-btn-get-api" style="height:32px; background:linear-gradient(135deg, #0284c7, #0369a1); color:#ffffff; font-weight:700; border:none; display:flex; align-items:center; justify-content:center; gap:3px; font-size:11px; padding:0 6px;" title="Tự động gọi WMS Report Center xuất báo cáo In-Transit (Dự phòng khi WMS chậm)">
                                    <span>⚡</span> Get API
                                </button>
                            </div>
                            <div id="afd-qc-ref-badge" style="background:#131b2e;border:1px solid #233148;padding:0 8px;height:32px;border-radius:6px;font-size:11px;color:#38bdf8;white-space:nowrap;font-weight:600;display:flex;align-items:center;gap:4px;flex-shrink:0;" title="WMS Real-time: Tự động đọc mã ASN và số lượng SKU từ Shopee WMS">
                                🌐 WMS Real-time
                            </div>
                            <button class="afd-btn afd-btn-danger" id="afd-qc-btn-clear" style="height:32px; padding:0 8px; font-size:11px; font-weight:700; flex-shrink:0;" title="Xóa danh sách đơn trong Batch hiện tại">
                                🗑️ Xóa Bảng
                            </button>
                        </div>

                        <!-- ROW 2: Batch Selector -->
                        <div class="afd-row" style="margin-bottom:0; align-items:center;">
                            <div class="afd-batch-nav" id="afd-batch-nav-container" style="flex:1;">
                                <span style="font-size:11px;font-weight:700;color:#94a3b8;margin-right:4px;">BATCH:</span>
                                <button class="afd-batch-pill active" data-batch="1">Batch 1</button>
                                <button class="afd-batch-pill-add" id="afd-batch-btn-add" title="Mở thêm Batch mới khi batch cũ đang chạy">+ Thêm Batch</button>
                            </div>
                        </div>

                        <!-- ROW 3: Scan Input + Scan Button (Shortened) -->
                        <div class="afd-row" style="margin-bottom:0; gap:6px;">
                            <input type="text" id="afd-qc-scan-input" class="afd-input" placeholder="🔍 Bắn mã đơn (Tracking) hoặc mã SKU (Enter)..." autocomplete="off" style="height:34px; flex:1;">
                            <button class="afd-btn afd-btn-primary" id="afd-qc-btn-manual-scan" style="height:34px; padding:0 18px; font-weight:700;">Scan</button>
                        </div>
                    </div>

                    <!-- RIGHT COLUMN: SKU BLOCKLIST Container (Spanning all 3 rows) -->
                    <div style="width:240px; flex-shrink:0; display:flex; flex-direction:column; gap:2px;">
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <span style="font-size:11px;color:#fca5a5;font-weight:700;text-transform:uppercase;">⛔ SKU BLOCKLIST (<span id="afd-block-count">0</span>)</span>
                            <button id="afd-btn-open-block-modal" style="background:none; border:none; color:#38bdf8; font-size:10.5px; cursor:pointer; padding:0; text-decoration:underline; font-weight:600;">📝 Quản lý danh sách</button>
                        </div>
                        <div class="afd-blocklist-inline-box" style="flex:1; display:flex; flex-direction:column; background:#0f172a; border:1px solid rgba(239,68,68,0.4); border-radius:6px; padding:5px 6px; min-height:102px; box-sizing:border-box;">
                            <input type="text" id="afd-input-inline-block" placeholder="+ Nhập SKU chặn (Enter)..." style="background:rgba(0,0,0,0.25); border:1px dashed rgba(239,68,68,0.3); border-radius:4px; outline:none; color:#fca5a5; font-size:11.5px; padding:4px 6px; width:100%; box-sizing:border-box; margin-bottom:4px; font-weight:600;">
                            <div id="afd-blocklist-chips" style="display:flex; flex-wrap:wrap; gap:4px; overflow-y:auto; max-height:75px; align-content:flex-start; flex:1;">
                                <!-- Chips dynamically rendered here -->
                            </div>
                        </div>
                    </div>
                </div>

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
                    <div style="display:flex; justify-content:space-between; font-size:10.5px; color:#94a3b8;">
                        <span id="afd-qc-prog-lbl">Tiến độ WMS</span>
                        <span id="afd-qc-prog-pct">0%</span>
                    </div>
                    <div class="afd-progress-bar">
                        <div class="afd-progress-fill" id="afd-qc-prog-fill"></div>
                    </div>
                </div>

                <!-- Table 2: Working Grid (Scanned Items Checked Against Reference) -->
                <div class="afd-table-wrap">
                    <table id="afd-qc-table">
                        <thead>
                            <tr>
                                <th style="width: 26px;">#</th>
                                <th>Tracking / Order</th>
                                <th>Mã SKU</th>
                                <th style="width: 40px; text-align:center;">Trả</th>
                                <th style="width: 40px; text-align:center;">Nhận</th>
                                <th style="width: 80px;">Trạng Thái Khớp</th>
                                <th>Kết Quả WMS</th>
                                <th style="width: 30px; text-align:center;">Xóa</th>
                            </tr>
                        </thead>
                        <tbody id="afd-qc-tbody">
                            <tr><td colspan="8" style="text-align:center;color:#64748b;padding:14px;">Chưa quét đơn hàng nào. Hãy nạp file In-Transit rồi bắn mã đơn!</td></tr>
                        </tbody>
                    </table>
                </div>

                <!-- Bar 6: WMS Execution Controls -->
                <div class="afd-row">
                    <button class="afd-btn afd-btn-success" id="afd-qc-btn-start" style="flex: 2;">🚀 Bắt Đầu Xử Lý WMS (Run)</button>
                    <button class="afd-btn afd-btn-danger" id="afd-qc-btn-stop" style="flex: 1;" disabled>⏹ Dừng (Stop)</button>
                    <button class="afd-btn" id="afd-qc-btn-export" style="flex: 1.5;">📥 Export Data</button>
                </div>
            </div>

            <!-- ══════════════ CONSOLE LOG SECTION ══════════════ -->
            <div class="afd-log-section">
                <!-- Log Console Resizer Handle -->
                <div class="afd-log-resizer" id="afd-log-resizer" title="Kéo lên/xuống để chỉnh độ cao khung nhật ký Log">
                    <div class="afd-resizer-handle"></div>
                </div>
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="font-size:10px; font-weight:700; color:#94a3b8; text-transform:uppercase; display:flex; align-items:center; gap:5px;">
                        <span>📟</span> NHẬT KÝ HOẠT ĐỘNG (LOG CONSOLE)
                    </span>
                    <div style="display:flex; gap:6px;">
                        <button class="afd-btn" id="afd-btn-copy-apis" style="padding:2px 8px; font-size:10.5px; height:22px; color:#38bdf8; border:1px solid #0284c7; background:#0c4a6e; font-weight:600;" title="Sao chép toàn bộ request API WMS vừa bắt được để gửi kiểm tra">
                            📡 Copy API đã bắt (<span id="afd-captured-count">0</span>)
                        </button>
                        <button class="afd-btn" id="afd-btn-clear-log" style="padding:2px 8px; font-size:10.5px; height:22px; color:#cbd5e1;" title="Xóa sạch nhật ký hiển thị">
                            🗑️ Xóa log
                        </button>
                    </div>
                </div>
                <div class="afd-log-box" id="afd-log-console">
                    <div class="afd-log-line ok">[SYS] Khởi tạo Auto Fail Delivery Assistant HUD thành công.</div>
                    <div class="afd-log-line">[WMS] Kho: ${getWarehouseCode()} | CSRF: ${getCsrfToken() ? 'Đã xác thực' : 'Chưa có session'}</div>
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
                        <div style="font-size:11px; color:#94a3b8; margin-bottom:8px; line-height:1.4;">
                            Dán danh sách SKU từ Excel hoặc gõ trực tiếp (mỗi SKU một dòng). Khi phát hiện đơn chứa SKU này, bot sẽ cảnh báo đỏ và dừng:
                        </div>
                        <textarea id="afd-blocklist-textarea" class="afd-textarea" placeholder="Dán danh sách mã SKU vào đây (Mỗi mã 1 dòng)...&#10;55860106214_350888926007&#10;55860106214_355888925991"></textarea>
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; font-size:11px;">
                            <span id="afd-blocklist-count-badge" style="color:#38bdf8; font-weight:600;">0 SKU hợp lệ</span>
                            <span style="color:#64748b;">Hỗ trợ dán cột Excel (tự động tách 1 SKU 1 dòng)</span>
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
                    <div class="afd-modal-header" style="background:#0f172a; border-bottom:1px solid #334155;">
                        <span style="display:flex; align-items:center; gap:8px;">
                            <span style="font-size:16px;">🖨️</span>
                            <span style="font-weight:700; color:#f8fafc;">Xem Trước &amp; In Phiếu Giao Nhận Hàng Trả</span>
                        </span>
                        <button class="afd-btn-icon" id="afd-btn-close-print-modal" title="Đóng">×</button>
                    </div>
                    <div class="afd-modal-body" style="padding: 12px; overflow-y:auto; max-height:calc(92vh - 120px); background:#334155;">
                        <!-- Controls Bar inside preview modal -->
                        <div style="background:#1e293b; padding:10px 14px; border-radius:8px; display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:space-between; margin-bottom:12px; border:1px solid #475569;">
                            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#94a3b8;">ĐVVC:</span>
                                    <select id="afd-print-carrier-sel" class="afd-input" style="height:28px; padding:2px 8px; font-weight:700; color:#38bdf8;">
                                        <option value="AUTO">Tự động (Theo filter/danh sách)</option>
                                        <option value="SPX">SPX</option>
                                        <option value="GHN">GHN</option>
                                        <option value="WH">WH</option>
                                    </select>
                                </div>
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#94a3b8;">Màu in:</span>
                                    <select id="afd-print-color-mode" class="afd-input" style="height:28px; padding:2px 8px; font-weight:700; color:#f59e0b;">
                                        <option value="color">🎨 In Màu (Shopee)</option>
                                        <option value="mono">🔲 In Trắng Đen</option>
                                    </select>
                                </div>
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#94a3b8;">Người nhận:</span>
                                    <input type="text" id="afd-print-receiver-input" class="afd-input" style="height:28px; width:135px; padding:2px 8px; font-weight:700;" value="Warehouse VND">
                                </div>
                                <div style="display:flex; align-items:center; gap:6px;">
                                    <span style="font-size:11px; font-weight:700; color:#94a3b8;">Ngày:</span>
                                    <input type="text" id="afd-print-date-input" class="afd-input" style="height:28px; width:100px; padding:2px 8px;" value="">
                                </div>
                            </div>
                            <div style="display:flex; gap:8px;">
                                <button class="afd-btn afd-btn-primary" id="afd-btn-do-print" style="background:#ea580c; font-weight:700; height:30px; padding:0 14px;">🖨️ In Ngay (Print A4)</button>
                                <button class="afd-btn afd-btn-success" id="afd-btn-do-excel" style="height:30px; padding:0 12px;">📥 Tải Excel (.xlsx)</button>
                            </div>
                        </div>

                        <!-- Paper Sheet Simulation -->
                        <div id="afd-paper-sheet" style="background:#ffffff; color:#000000; padding:25px 30px; border-radius:4px; box-shadow:0 8px 30px rgba(0,0,0,0.5); font-family:Arial,Helvetica,sans-serif;">
                            <!-- Dynamic Content -->
                        </div>
                    </div>
                    <div class="afd-modal-footer">
                        <span id="afd-print-stats-summary" style="font-size:12px; color:#94a3b8;">Tổng cộng: 0 đơn</span>
                        <button class="afd-btn" id="afd-btn-cancel-print-modal">Đóng</button>
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL UPLOAD DATA (ARRIVING) ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-arr-upload" style="display: none;">
                <div class="afd-modal-dialog" style="max-width: 580px; width: 95%;">
                    <div class="afd-modal-header" style="background:#0f172a; border-bottom:1px solid #334155;">
                        <span style="display:flex; align-items:center; gap:8px;">
                            <span style="font-size:16px;">📂</span>
                            <span style="font-weight:700; color:#f8fafc;">Nạp Danh Sách Đơn Arrive (Upload Data)</span>
                        </span>
                        <button class="afd-btn-icon" id="afd-btn-close-arr-upload" title="Đóng">×</button>
                    </div>
                    <div class="afd-modal-body" style="padding: 14px; gap: 10px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; background:#1e293b; padding:8px 12px; border-radius:6px; border:1px solid #334155;">
                            <span style="font-size:12px; color:#cbd5e1; font-weight:600;">📥 File mẫu Excel chuẩn để điền đơn:</span>
                            <button class="afd-btn" id="afd-btn-arr-download-template" style="background:#059669; color:#fff; font-size:11px; padding:4px 10px; font-weight:700;">📥 Tải Template (.xlsx)</button>
                        </div>

                        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:2px;">
                            <span style="font-size:11px; font-weight:700; color:#94a3b8;">DÁN HOẶC CHỌN FILE EXCEL CHỨA MÃ ĐƠN (TRACKING):</span>
                            <label class="afd-btn" style="background:#3b82f6; color:#fff; font-size:11px; padding:3px 10px; cursor:pointer; margin:0;">
                                📁 Chọn File Excel / CSV
                                <input type="file" id="afd-arr-file-input" accept=".xlsx,.xls,.csv" style="display:none;">
                            </label>
                        </div>

                        <textarea id="afd-arr-upload-textarea" class="afd-textarea" style="height:150px; font-family:monospace; font-size:12px;" placeholder="Dán danh sách mã vận đơn (Tracking) vào đây (Mỗi mã 1 dòng)...&#10;Ví dụ:&#10;SPXVN06574900944A&#10;SPXVN06487520038A&#10;SPXVN06566296187A"></textarea>

                        <div style="display:flex; justify-content:space-between; align-items:center; font-size:11px; color:#94a3b8;">
                            <span id="afd-arr-upload-count" style="color:#38bdf8; font-weight:700;">0 mã vận đơn hợp lệ</span>
                            <span>Hỗ trợ copy cả cột từ Excel dán trực tiếp</span>
                        </div>

                        <!-- Configuration for uploaded items -->
                        <div style="display:flex; gap:10px; background:#1e293b; padding:10px; border-radius:6px; border:1px solid #334155;">
                            <div style="flex:1; display:flex; flex-direction:column; gap:2px;">
                                <span style="font-size:10px; color:#94a3b8; font-weight:700;">RETURN 3PL CHO CÁC ĐƠN NÀY:</span>
                                <select id="afd-arr-upload-3pl" class="afd-input" style="font-weight:700; color:#34d399;">
                                    <option value="AUTO">Tự động nhận diện</option>
                                    <option value="SPX">SPX</option>
                                    <option value="GHN">GHN</option>
                                    <option value="WH">WH</option>
                                </select>
                            </div>
                            <div style="flex:1; display:flex; flex-direction:column; gap:2px;">
                                <span style="font-size:10px; color:#94a3b8; font-weight:700;">ORDER STATUS:</span>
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

            <!-- ══════════════ MODAL CENTRAL HUB AUTHENTICATION ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-auth" style="display:none; position:absolute; inset:0; z-index:99999; background:rgba(9, 13, 22, 0.95); backdrop-filter:blur(6px); align-items:center; justify-content:center;">
                <div class="afd-modal-dialog" style="width:390px; max-width:92%; background:#1e293b; border:1px solid #334155; border-radius:12px; padding:22px; box-shadow:0 25px 50px -12px rgba(0,0,0,0.7); text-align:center;">
                    <div style="width:48px; height:48px; border-radius:12px; background:rgba(234,88,12,0.15); border:1px solid rgba(234,88,12,0.4); display:flex; align-items:center; justify-content:center; margin:0 auto 12px auto; font-size:24px;">
                        🔐
                    </div>
                    <h3 style="margin:0 0 6px 0; font-size:16px; font-weight:700; color:#f8fafc;">Central Hub Authentication</h3>
                    <p style="margin:0 0 16px 0; font-size:11.5px; color:#94a3b8; line-height:1.4;">
                        Đăng nhập tài khoản Central Hub (<span style="color:#38bdf8;">@shopee.com</span>) có quyền <strong style="color:#f97316;">Auto Fail Delivery</strong> để sử dụng Tool trên máy này.
                    </p>
                    <div style="display:flex; flex-direction:column; gap:10px; text-align:left;">
                        <div>
                            <label style="font-size:11px; font-weight:600; color:#cbd5e1; margin-bottom:3px; display:block;">Email Central Hub Shopee</label>
                            <input type="text" id="afd-auth-input-email" class="afd-input" placeholder="ten.ho@shopee.com" style="height:34px; width:100%; box-sizing:border-box;" onkeydown="if(event.key==='Enter'){const p=document.getElementById('afd-auth-input-password');if(p)p.focus();}">
                        </div>
                        <div>
                            <label style="font-size:11px; font-weight:600; color:#cbd5e1; margin-bottom:3px; display:block;">Mật khẩu</label>
                            <input type="password" id="afd-auth-input-password" class="afd-input" placeholder="Nhập mật khẩu Central Hub..." style="height:34px; width:100%; box-sizing:border-box;" onkeydown="if(event.key==='Enter'){if(window.__afdDoLogin)window.__afdDoLogin();}">
                        </div>
                        <div id="afd-auth-error-msg" style="display:none; color:#f87171; font-size:11.5px; background:rgba(239,68,68,0.12); border:1px solid rgba(239,68,68,0.35); border-radius:6px; padding:6px 10px; line-height:1.4;"></div>
                        <div style="display:flex; gap:8px; margin-top:4px;">
                            <button type="button" id="afd-auth-btn-close-hud" class="afd-btn" onclick="if(window.__afdCloseHud)window.__afdCloseHud();" style="flex:1; height:36px; font-size:12px; font-weight:600; justify-content:center;" title="Đóng Tool">
                                Đóng Tool
                            </button>
                            <button type="button" id="afd-auth-btn-login" class="afd-btn afd-btn-primary" onclick="if(window.__afdDoLogin)window.__afdDoLogin();" style="flex:2; height:36px; font-weight:700; font-size:13px; background:#ea580c; justify-content:center; cursor:pointer;">
                                Đăng Nhập &amp; Xác Thực
                            </button>
                        </div>
                    </div>
                    <div style="margin-top:14px; font-size:10.5px; color:#64748b;">
                        Hệ thống Shopee Ops • Quản lý truy cập an toàn
                    </div>
                </div>
            </div>

        </div>
    `;

    document.body.appendChild(hud);

    // ── 7. LOGGING UTILITY & CLEAR LOG ────────────────────────────────────────
    const logBox = document.getElementById('afd-log-console');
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
    });

    const btnCopyApis = document.getElementById('afd-btn-copy-apis');
    if (btnCopyApis) {
        btnCopyApis.addEventListener('click', () => {
            const data = window.CAPTURED_WMS_APIS || [];
            if (data.length === 0) {
                alert('Chưa bắt được request API WMS nào!\n\nBạn hãy thử thao tác 1 đơn thủ công trên giao diện WMS (quét đơn/SKU ở QC hoặc Receive), tool sẽ tự động bắt toàn bộ request API gốc.');
                return;
            }
            const text = JSON.stringify(data, null, 2);
            navigator.clipboard.writeText(text).then(() => {
                logMsg(`📋 [COPIED] Đã sao chép ${data.length} request API WMS vào Clipboard! Bạn chỉ cần nhấn Ctrl+V vào chat.`, 'ok');
                alert(`Đã sao chép ${data.length} request API WMS vừa học được vào Clipboard!\n\nBạn chỉ cần dán (Ctrl+V) vào khung chat.`);
            }).catch(() => {
                prompt('Copy dữ liệu JSON API dưới đây:', text);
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
        const panelHeight = hud.offsetHeight || 600;

        // BẢO VỆ CHỐNG BỊ KÉO MẤT CỬA SỔ:
        // Top luôn >= 10px (không bị che bởi thanh bookmarks/URL của Chrome) và <= innerHeight - 60px
        const minTop = 10;
        const maxTop = Math.max(10, window.innerHeight - 60);
        const newTop = Math.max(minTop, Math.min(maxTop, initialTop + (e.clientY - startY)));

        // Left luôn để lộ ít nhất 120px trên màn hình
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
        const deltaY = logStartY - e.clientY; // Kéo chuột lên trên -> tăng chiều cao khung log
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
            // Bước 1: Scan Sheet ID trên Arriving
            const r1 = await fetch('/api/apps/process/returninbound/arrival/scan_sheet_id', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-csrftoken': getCsrfToken() },
                body: JSON.stringify({ sheet_id: row.tracking })
            });
            const d1 = await r1.json();

            let asnId = '';
            let channelId = '50021';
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

            // Nếu không tìm thấy trong scan arrival, kiểm tra xem đơn ĐÃ ĐƯỢC ARRIVE TRƯỚC ĐÓ chưa
            if (!asnId) {
                const msg = d1.message || '';
                const isAlready = msg.toLowerCase().includes('already') || msg.toLowerCase().includes('arrive') || msg.toLowerCase().includes('exist');

                // Kiểm tra thêm qua RIQC xem ASN đã tồn tại trên WMS chưa
                let hasAsnOnWms = false;
                try {
                    const rCheck = await fetch(`/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id=${row.tracking}`);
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
                row.wmsResult = '✅ Thành công';
                row.status = 'Đã Arrive';
                speakVoice('Có');
                logMsg(`✅ [ARRIVE] Đơn ${row.tracking} (${row.carrier}) hoàn tất!`, 'ok');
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

    arrBtnClear.addEventListener('click', () => {
        if (confirm('Bạn có chắc chắn muốn xóa toàn bộ danh sách đơn Arrive?')) {
            arrList.length = 0;
            renderArriveTable();
            logMsg('[ARRIVE] Đã làm trống danh sách.');
        }
    });

    // Run All Pending Arrive Items
    arrBtnRun.addEventListener('click', async () => {
        const pending = arrList.filter(r => !r.wmsResult.includes('Thành công') && !r.wmsResult.includes('Đã Arrive'));
        if (pending.length === 0) {
            alert('Tất cả đơn hàng trong danh sách đã được Arrive thành công!');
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
            alert('Chưa có dữ liệu đơn quét để xuất file!');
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
            alert('Chưa có đơn hàng nào được quét để xuất file!');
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
            alert('Không thể đọc file Excel (SheetJS chưa sẵn sàng). Vui lòng dán trực tiếp mã đơn vào ô bên dưới!');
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
                } else {
                    alert('Không tìm thấy mã đơn hợp lệ nào trong file vừa chọn!');
                }
            } catch (err) {
                alert(`Lỗi khi đọc file Excel: ${err.message}`);
            }
        };
        reader.readAsArrayBuffer(file);
        e.target.value = '';
    }

    function executeArrUpload() {
        const raw = arrUploadTextarea.value;
        const codes = raw.split(/\r?\n/).map(l => l.trim().toUpperCase()).filter(l => l.length >= 6);
        if (codes.length === 0) {
            alert('Vui lòng dán ít nhất 1 mã vận đơn hợp lệ vào ô nội dung!');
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
    }

    function openPrintModal() {
        if (arrList.length === 0) {
            alert('Chưa có đơn hàng nào được quét để in phiếu!');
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

    // ── 10. PHÂN HỆ 2: QC → JUDGING → MASS RECEIVE ────────────────────────────
    const qcBoxId = document.getElementById('afd-qc-box-id');
    const qcBtnGetApi = document.getElementById('afd-qc-btn-get-api');
    const qcBtnClear = document.getElementById('afd-qc-btn-clear');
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

    // Batches State Store: Tách biệt Reference Data và Bảng Thực Quét
    let activeBatch = 1;
    function createEmptyBatch(batchNum) {
        return {
            batchNum,
            referenceOrders: {},  // { [tracking]: { asn: 'RIVNDL...', items: [ { sku, returnQty } ] } }
            referenceTotalOrders: 0,
            referenceTotalSkus: 0,
            upcMap: {},           // { [upc]: sku }
            rows: [],             // Bảng làm việc thực tế được nhân viên scan
            currentTracking: '',  // Đơn hàng hiện tại đang mở để bắn SKU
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
        return batchStore[activeBatch];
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

    // Tự động phân tách và làm sạch chuẩn 1 SKU 1 dòng khi Paste từ Excel hoặc gõ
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

    btnClearBlockModal.addEventListener('click', () => {
        if (confirm('Bạn có chắc muốn xóa sạch danh sách SKU Block không?')) {
            txtBlock.value = '';
            updateBlockModalCount();
            txtBlock.focus();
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
    });

    // Batch Navigation Buttons
    const batchNavContainer = document.getElementById('afd-batch-nav-container');
    const btnAddBatch = document.getElementById('afd-batch-btn-add');

    btnAddBatch.addEventListener('click', () => {
        const newBatchNum = Object.keys(batchStore).length + 1;
        batchStore[newBatchNum] = createEmptyBatch(newBatchNum);
        
        const btn = document.createElement('button');
        btn.className = 'afd-batch-pill';
        btn.dataset.batch = newBatchNum;
        btn.textContent = `Batch ${newBatchNum}`;
        btn.onclick = () => switchBatch(newBatchNum);
        batchNavContainer.insertBefore(btn, btnAddBatch);
        switchBatch(newBatchNum);
        logMsg(`➕ [BATCH] Đã tạo Batch ${newBatchNum}`, 'ok');
    });

    function switchBatch(num) {
        activeBatch = num;
        batchNavContainer.querySelectorAll('.afd-batch-pill').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.batch == num);
        });
        renderQcTable();
        logMsg(`🔄 Chuyển sang xem Batch ${num}`);
    }

    batchNavContainer.querySelectorAll('.afd-batch-pill').forEach(btn => {
        btn.onclick = () => switchBatch(parseInt(btn.dataset.batch, 10));
    });

    // ── NẠP DỮ LIỆU ĐỐI CHIẾU: PARSER, FILE UPLOAD, WMS API & TEMPLATE ──────
    // Hàm phân tích dữ liệu In-Transit chung cho cả File Upload và WMS API
    function parseInTransitRows(rows, sourceName = 'File') {
        if (!rows || rows.length < 2) {
            alert('Dữ liệu In-Transit không có dòng dữ liệu hợp lệ!');
            return 0;
        }

        const bData = getCurrentBatch();
        bData.referenceOrders = {};
        bData.upcMap = {};
        bData.upcMultiMap = {};
        let totalSkus = 0;
        const seenRowKeys = new Set();

        rows.forEach((row, idx) => {
            if (idx === 0) return; // Bỏ qua dòng tiêu đề (Header)

            let tracking = '', sku = '', returnQty = 1, returnAsn = '', orderSn = '';
            const rowUpcs = [];

            if (row.length >= 35) {
                // Định dạng xuất gốc từ WMS Report Center (In-transit Report)
                // Cột 0: Return ASN (e.g. RIVNDL2610260268)
                // Cột 15: LM Tracking Number (e.g. SPXVN06840681643A)
                // Cột 32: SKU ID (e.g. 55860106214_350888926007)
                // Cột 41: Return Qty
                returnAsn = String(row[0] || '').trim().toUpperCase();
                orderSn = String(row[7] || row[8] || '').trim().toUpperCase();
                tracking = String(row[15] || '').trim().toUpperCase();
                sku = String(row[32] || '').trim();
                returnQty = parseInt(row[41], 10) || 1;

                // UPC mapping từ cột 38, 39, 40
                [38, 39, 40].forEach(c => {
                    if (c < row.length) {
                        String(row[c] || '').split(/[,;]+/).forEach(part => {
                            const upc = part.trim().toUpperCase();
                            if (upc && upc !== 'NAN' && upc !== 'NULL' && upc !== 'NONE') {
                                rowUpcs.push(upc);
                                bData.upcMap[upc] = sku;
                                if (!bData.upcMultiMap[upc]) bData.upcMultiMap[upc] = new Set();
                                bData.upcMultiMap[upc].add(sku);
                            }
                        });
                    }
                });
            } else {
                // Định dạng file mẫu chuẩn tối giản: Tracking, SKU, Qty
                tracking = String(row[0] || '').trim().toUpperCase();
                sku = String(row[1] || '').trim();
                returnQty = parseInt(row[2], 10) || 1;
            }

            if (tracking && sku && tracking !== 'UNDEFINED' && sku.toUpperCase() !== 'UNDEFINED') {
                const validAsn = (returnAsn && returnAsn.startsWith('RI')) ? returnAsn : '';
                const existing = bData.referenceOrders[tracking];

                if (existing && validAsn && existing.asn && validAsn !== existing.asn) {
                    if (validAsn > existing.asn) {
                        // Thay thế ASN cũ bằng ASN mới hơn cho cùng Tracking
                        existing.items.forEach(oldIt => { totalSkus -= (Number(oldIt.returnQty) || 0); });
                        existing.asn = validAsn;
                        existing.items = [];
                    } else {
                        // Bỏ qua dòng thuộc ASN cũ hơn
                        return;
                    }
                }

                const dedupKey = `${tracking}|${validAsn}|${orderSn}|${sku.toUpperCase()}`;
                if (orderSn && seenRowKeys.has(dedupKey)) return;
                if (orderSn) seenRowKeys.add(dedupKey);

                if (!bData.referenceOrders[tracking]) {
                    bData.referenceOrders[tracking] = {
                        asn: validAsn,
                        items: []
                    };
                } else if (validAsn && !bData.referenceOrders[tracking].asn) {
                    bData.referenceOrders[tracking].asn = validAsn;
                }

                const existingItem = bData.referenceOrders[tracking].items.find(x => x.sku.toUpperCase() === sku.toUpperCase());
                if (existingItem) {
                    if (orderSn) existingItem.returnQty += returnQty;
                    else existingItem.returnQty = Math.max(existingItem.returnQty, returnQty);
                    rowUpcs.forEach(u => {
                        if (!existingItem.upcs.includes(u)) existingItem.upcs.push(u);
                    });
                } else {
                    bData.referenceOrders[tracking].items.push({ sku, returnQty, upcs: rowUpcs });
                }
                totalSkus += returnQty;
            }
        });

        bData.referenceTotalOrders = Object.keys(bData.referenceOrders).length;
        let recalcSkus = 0;
        Object.values(bData.referenceOrders).forEach(ord => {
            (ord.items || []).forEach(it => { recalcSkus += (Number(it.returnQty) || 0); });
        });
        bData.referenceTotalSkus = recalcSkus;

        renderQcTable();
        logMsg(`✅ [IN-TRANSIT] Đã nạp ${bData.referenceTotalOrders} đơn (${bData.referenceTotalSkus} SKU) từ [${sourceName}] vào bộ nhớ dự phòng của Batch ${activeBatch}. Sẵn sàng quét đơn & SKU!`, 'ok');
        return bData.referenceTotalOrders;
    }

    // Tải Template Excel chuẩn
    async function downloadTemplateExcel() {
        await ensureXLSX();
        if (window.XLSX) {
            const headers = ["Tracking Number", "SKU ID", "Return Qty", "Box ID"];
            const samples = [
                { "Tracking Number": "SPXVN060214367095", "SKU ID": "26026184102_157680281362", "Return Qty": 1, "Box ID": "" },
                { "Tracking Number": "SPXVN060214367096", "SKU ID": "26026184102_157680281363", "Return Qty": 2, "Box ID": "" }
            ];
            const ws = window.XLSX.utils.json_to_sheet(samples, { header: headers });
            const wb = window.XLSX.utils.book_new();
            window.XLSX.utils.book_append_sheet(wb, ws, "Template_InTransit");
            window.XLSX.writeFile(wb, "Template_InTransit_AutoFD.xlsx");
            logMsg("📥 [TEMPLATE] Đã tạo và tải file mẫu In-Transit chuẩn thành công!", "ok");
        } else {
            window.open(`${OPS_HOST}/autofd/api/template`, '_blank');
        }
    }

    // (Đã dọn dẹp các nút nạp file & database thủ công, chuyển sang WMS Live API tự động)

    // Nút 2: Get API Data từ Shopee WMS Report Center trực tiếp (1-Click)
    qcBtnGetApi.addEventListener('click', async () => {
        if (isWmsRunning) {
            alert('Tiến trình WMS đang chạy! Vui lòng chờ hoàn tất.');
            return;
        }

        const confirmGet = confirm(
            `⚡ XUẤT VÀ NẠP DỮ LIỆU TỰ ĐỘNG TỪ WMS REPORT CENTER\n\n` +
            `Hệ thống sẽ:\n` +
            `1. Gửi lệnh tạo báo cáo In-Transit (30 ngày gần nhất) lên WMS.\n` +
            `2. Tự động kiểm tra tiến độ xuất file trên hệ thống.\n` +
            `3. Tải trực tiếp file Excel kết quả và nạp vào Batch ${activeBatch} để đối chiếu ngay lập tức mà không cần thao tác tải lên thủ công.\n\n` +
            `Bạn có muốn tiếp tục không?`
        );
        if (!confirmGet) return;

        const oldText = qcBtnGetApi.innerHTML;
        qcBtnGetApi.disabled = true;
        qcBtnGetApi.innerHTML = `<span>⏳</span> Đang yêu cầu WMS...`;
        logMsg(`⚡ [WMS API] Đang gửi yêu cầu tạo tác vụ xuất In-Transit lên WMS Report Center...`);

        try {
            await ensureXLSX();

            const nowSec = Math.floor(Date.now() / 1000);
            const fromSec = nowSec - (30 * 86400); // 30 ngày gần nhất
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
            qcBtnGetApi.innerHTML = `<span>⏳</span> Đang xuất file...`;

            // Polling search_export_task để lấy link download
            let downloadLink = '';
            let attempts = 0;
            const maxAttempts = 15; // 15 x 2s = 30s timeout

            while (attempts < maxAttempts) {
                await new Promise(r => setTimeout(r, 2000));
                attempts++;
                qcBtnGetApi.innerHTML = `<span>⏳</span> Đang tạo file (${attempts}/${maxAttempts})...`;

                try {
                    const searchResp = await fetch('/api/v2/apps/basic/reportcenter/search_export_task?is_myself=1&pageno=1&count=20');
                    const searchRes = await searchResp.json();
                    const taskList = searchRes?.data?.list || [];

                    // Tìm task loại In-transit (task_type 201 hoặc export_module 11) mới nhất
                    const matchedTask = taskList.find(t => (t.task_type === 201 || t.export_module === 11 || t.task_name?.includes('Inbound') || t.task_name?.includes('RI') || t.task_name?.includes('Order')));
                    
                    if (matchedTask) {
                        // task_status: 1 (running/queued), 2 (done/success), 3 (failed)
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
                throw new Error('Quá thời gian chờ (30s) mà WMS chưa hoàn tất xuất file. Vui lòng thử lại sau giây lát hoặc nạp file thủ công.');
            }

            // Tải file trực tiếp qua fetch
            qcBtnGetApi.innerHTML = `<span>⏳</span> Đang nạp dữ liệu...`;
            logMsg(`📥 [WMS API] Đang tải và phân tích dữ liệu In-Transit từ link WMS...`);

            const fileResp = await fetch(downloadLink);
            const arrayBuffer = await fileResp.arrayBuffer();

            const workbook = window.XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' });
            const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
            const rows = window.XLSX.utils.sheet_to_json(firstSheet, { header: 1 });

            const count = parseInTransitRows(rows, 'WMS Report Center API');
            if (count > 0) {
                logMsg(`🎉 [WMS API] Tuyệt vời! Đã nạp thành công toàn bộ dữ liệu In-Transit tự động từ WMS!`, 'ok');
            }
        } catch (err) {
            logMsg(`❌ [WMS API] Lỗi lấy dữ liệu từ WMS: ${err.message}`, 'err');
            alert(`Lỗi khi lấy dữ liệu tự động từ WMS:\n${err.message}\n\nBạn có thể nạp file Excel thủ công bằng nút "Nạp File In-Transit".`);
        } finally {
            qcBtnGetApi.disabled = false;
            qcBtnGetApi.innerHTML = oldText;
        }
    });

    // ── LOGIC QUÉT MÃ ĐƠN & QUÉT SKU ĐỐI CHIẾU (REAL-TIME WMS + GHOST ROWS) ───
    function _orderHasMissing(bData, tracking) {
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

    async function handleQcScan(code) {
        const val = code.trim().toUpperCase();
        if (!val) return;
        qcScanInput.value = '';

        const bData = getCurrentBatch();

        // PHÂN LOẠI: Là Mã Đơn (Tracking) hay Mã SKU?
        const isTracking = (val in bData.referenceOrders) || isTrackingCode(val);

        if (isTracking) {
            // ──────────────── A. QUÉT MÃ ĐƠN (TRACKING) ────────────────
            // 1. Kiểm tra đơn trước đó xem có bị thiếu món nào không
            if (bData.currentTracking && bData.currentTracking !== val) {
                if (_orderHasMissing(bData, bData.currentTracking)) {
                    bData.errorTrackings.add(bData.currentTracking);
                    logMsg(`⚠️ [CẢNH BÁO THIẾU] Đơn trước ${bData.currentTracking} quét chưa đủ SKU (WMS sẽ tự gắn cờ ShortageReturn khi xử lý).`, 'warn');
                    playBeepWarning();
                }
            }

            // 2. Kiểm tra trùng đơn đã quét trong bảng hiện tại
            if (bData.scannedTrackings.has(val)) {
                logMsg(`⚠️ MÃ TRÙNG! Đơn ${val} đã có trong danh sách đang xử lý.`, 'warn');
                playBeepWarning();
                bData.currentTracking = val;
                renderQcTable();
                qcScanInput.focus();
                return;
            }

            bData.currentTracking = val;
            bData.scannedTrackings.add(val);

            const refEntry = bData.referenceOrders[val] || null;
            let orderAsn = (refEntry && refEntry.asn) ? refEntry.asn : '';
            let wmsItems = [];

            // ƯU TIÊN 1 (CHUẨN XÁC 100% TỪ HỆ THỐNG WMS): Luôn gọi trực tiếp Live API WMS để lấy đúng SKU vật lý, Receivable Qty & UPC
            try {
                logMsg(`⏳ [WMS ĐỌC ĐƠN] Đang kết nối WMS tra cứu mã ASN và danh sách SKU của đơn ${val}...`);

                // 1. Tìm mã ASN & Order ID qua các cổng WMS (kèm fallback ASN từ dữ liệu dự phòng nếu có)
                const orderInfo = await resolveOrderInfo(val, orderAsn);
                orderAsn = orderInfo.asn || orderAsn || '';
                const orderId = orderInfo.orderId || '';

                if (orderAsn) {
                    logMsg(`  → Tìm thấy ASN: ${orderAsn}${orderId ? ' (Order: ' + orderId + ')' : ''}`);
                }

                // 2. Tra cứu danh sách SKU vật lý, Receivable Qty và mã vạch UPC chính xác từ WMS
                wmsItems = await fetchWmsOrderSkus(val, orderAsn, orderId, orderInfo.skus, orderInfo.qcTaskId || '');
            } catch (errApi) {
                logMsg(`⚠️ [WMS LỖI] Lỗi kết nối tra cứu đơn trực tiếp: ${errApi.message}`, 'warn');
            }

            // ƯU TIÊN 2 (DỰ PHÒNG): Chỉ dùng dữ liệu từ Get API / File In-Transit khi Live WMS API chưa trả về kết quả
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
            } else if (wmsItems.length === 0) {
                logMsg(`⚠️ [WMS] Không tìm thấy dữ liệu SKU của đơn ${val} trên WMS! Hãy kiểm tra xem đơn đã Arrive chưa.`, 'warn');
            }

            if (wmsItems.length > 0) {
                // Tính tổng số lượng món cần trả của đơn này
                let totalExpectedPieces = 0;
                wmsItems.forEach(item => {
                    totalExpectedPieces += Number(item.returnQty) || 1;
                    const isBlocked = skuBlockSet.has(item.sku) || skuBlockSet.has(String(item.sku || '').toUpperCase());
                    bData.rows.push({
                        stt: bData.rows.length + 1,
                        tracking: val,
                        asn: orderAsn,
                        sku: item.sku,
                        sku_name: item.sku_name || '',
                        returnQty: item.returnQty,
                        receiveQty: 0,
                        upcs: Array.isArray(item.upcs) ? item.upcs : [],
                        isGhost: true,  // <-- CHỮ MỜ, CHỜ ĐỐI CHIẾU
                        checkStatus: isBlocked ? '⛔ BLOCK' : '⏳ Chờ scan SKU',
                        wmsResult: '',
                        isBlocked
                    });
                });
                speakVoice('Có');
                logMsg(`🎯 [ĐƠN WMS] ${val} (ASN: ${orderAsn || 'WMS'}) ➔ Tải thành công ${wmsItems.length} SKU (Tổng cần trả: ${totalExpectedPieces} món). Mời bắn mã SKU trên tay!`, 'ok');
            } else {
                // Đơn chưa được Arrive hoặc không có SKU trên hệ thống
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
                logMsg(`⚠️ [ĐƠN] Đơn ${val} chưa được Arrive hoặc không tìm thấy dữ liệu trên WMS!`, 'warn');
            }

            renderQcTable();
            qcScanInput.focus();

        } else {
            // ──────────────── B. QUÉT MÃ SKU / BARCODE TRÊN SẢN PHẨM ────────────────
            if (!bData.currentTracking) {
                logMsg('⚠️ Chưa có mã đơn! Vui lòng bắn mã vận đơn (Tracking) trước khi quét SKU.', 'warn');
                playBeepWarning();
                return;
            }

            const orderRows = bData.rows.filter(r => r.tracking === bData.currentTracking && typeof r.returnQty === 'number' && r.returnQty > 0);
            const orderSkus = orderRows.map(r => r.sku);
            let mappedSku = '';

            // Bước 1: Khớp trực tiếp theo SKU ID hoặc danh sách UPC riêng của từng dòng trong đơn hiện tại
            const directOrderRow = orderRows.find(r =>
                String(r.sku || '').toUpperCase() === val ||
                (Array.isArray(r.upcs) && r.upcs.includes(val))
            );
            if (directOrderRow) {
                mappedSku = directOrderRow.sku;
                if (String(directOrderRow.sku || '').toUpperCase() !== val) {
                    logMsg(`  🔗 [UPC] Mã vạch ${val} ➔ SKU ${mappedSku}`, 'ok');
                }
            }

            // Bước 2: Tra bảng ánh xạ UPC của Batch (ưu tiên SKU nằm trong đơn hiện tại nếu trùng barcode giữa nhiều shop)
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

            // Bước 3: Mã vạch chưa có trong bộ nhớ đơn hiện tại -> hỏi trực tiếp WMS (riqc/scan_sku_id)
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
                    logMsg(`  🔗 [UPC] Mã vạch ${val} ➔ SKU ${resolved} (tra từ WMS)`, 'ok');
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
                alert(`⛔ SKU BỊ CHẶN: ${mappedSku}\nKhông mass check được, vui lòng liên hệ quản lý trực tiếp!`);
                const matchInOrder = orderRows.find(r => String(r.sku || '').toUpperCase() === String(mappedSku || '').toUpperCase());
                if (matchInOrder) {
                    matchInOrder.isBlocked = true;
                    matchInOrder.isGhost = false;
                    matchInOrder.checkStatus = '⛔ BLOCK';
                }
                renderQcTable();
                qcScanInput.focus();
                return;
            }

            // 2. Tìm dòng SKU thuộc đơn hiện tại
            const matchRow = orderRows.find(r => String(r.sku || '').toUpperCase() === String(mappedSku || '').toUpperCase());

            if (matchRow) {
                matchRow.isGhost = false; // <-- HẾT MỜ, CHUYỂN SANG ĐẬM VÀ SÁNG ĐÈN XANH LÁ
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
                    logMsg(`⚠️ [LỖI DƯ] SKU ${mappedSku} bị dư! Nhận ${rq} > Cần nhận ${eq}`, 'err');
                    renderQcTable();
                    qcScanInput.focus();
                    return;
                }

                speakVoice('Có');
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

    // Render Working Grid for Tab 2
    function renderQcTable() {
        const bData = getCurrentBatch();
        const rows = bData.rows;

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
            if (r.checkStatus.includes('Khớp') || r.wmsResult.includes('Hoàn tất')) {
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

            // Xử lý giao diện: Chữ mờ khi chưa scan SKU, Đậm/Sáng xanh khi khớp, Đỏ khi lỗi, Cam khi thiếu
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
                // DÒNG CHỮ MỜ ĐANG CHỜ QUÉT SKU
                rowStyle = isLight ? 'background: #f8fafc; opacity: 0.75; font-style: italic;' : 'opacity: 0.45; font-style: italic; background: rgba(30, 41, 59, 0.35);';
                statusBadgeStyle = isLight ? 'color: #475569; background: #e2e8f0; font-weight: 600;' : 'color: #94a3b8; background: rgba(148, 163, 184, 0.1); font-weight: 500;';
            } else if (r.receiveQty > 0 && r.receiveQty === r.returnQty) {
                // DÒNG ĐÃ QUÉT KHỚP - SÁNG ĐẬM MÀU XANH LÁ
                rowStyle = isLight ? 'background: #f0fdf4; border-left: 3px solid #10b981; font-weight: 600;' : 'background: rgba(16, 185, 129, 0.15); border-left: 3px solid #10b981; font-weight: 600;';
                statusBadgeStyle = isLight ? 'color: #065f46; background: #d1fae5; font-weight: 700;' : 'color: #34d399; background: rgba(16, 185, 129, 0.25); font-weight: 700;';
            } else if (r.receiveQty > 0) {
                // ĐANG QUÉT DỞ
                rowStyle = isLight ? 'background: #f0f9ff; border-left: 3px solid #0284c7;' : 'background: rgba(56, 189, 248, 0.12); border-left: 3px solid #38bdf8;';
                statusBadgeStyle = isLight ? 'color: #075985; background: #e0f2fe; font-weight: 700;' : 'color: #38bdf8; background: rgba(56, 189, 248, 0.2); font-weight: 700;';
            } else {
                statusBadgeStyle = isLight ? 'color: #92400e; background: #fef3c7;' : 'color: #f59e0b; background: rgba(245, 158, 11, 0.1);';
            }

            const trackingColor = isLight ? (r.isGhost ? '#475569' : '#0f172a') : (r.isGhost ? '#cbd5e1' : '#ffffff');
            const skuColor = isBlocked ? (isLight ? '#b91c1c' : '#fca5a5') : (r.isGhost ? (isLight ? '#64748b' : '#94a3b8') : (isLight ? '#0284c7' : '#38bdf8'));
            const qtyColor = r.isGhost ? (isLight ? '#64748b' : '#94a3b8') : (isLight ? '#0f172a' : '#ffffff');
            const recvColor = r.isGhost ? (isLight ? '#94a3b8' : '#64748b') : (r.receiveQty === r.returnQty ? (isLight ? '#059669' : '#34d399') : (isLight ? '#0284c7' : '#38bdf8'));
            const wmsColor = r.wmsResult.includes('Hoàn tất') ? (isLight ? '#059669' : '#34d399') : (r.wmsResult.includes('Lỗi') ? (isLight ? '#dc2626' : '#f87171') : (isLight ? '#b45309' : '#f59e0b'));

            html += `
                <tr style="${rowStyle}">
                    <td style="text-align:center;color:${isLight ? '#475569' : '#94a3b8'};">${idx + 1}</td>
                    <td><strong style="color:${trackingColor};">${r.tracking}</strong></td>
                    <td style="color:${skuColor};font-weight:${r.isGhost ? '500' : '700'};">${r.sku}</td>
                    <td style="text-align:center;color:${qtyColor};">${r.returnQty}</td>
                    <td style="text-align:center;font-weight:700;color:${recvColor};">${r.receiveQty}</td>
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
                    bData.currentTracking = '';
                }
            }
        }
        renderQcTable();
    };

    qcBtnClear.addEventListener('click', () => {
        const bData = getCurrentBatch();
        const choice = confirm(`Làm trống dữ liệu Batch ${activeBatch}?\n\n- Bấm [OK]: Xóa các dòng đã quét trong bảng (giữ lại file In-Transit đối chiếu)\n- Bấm [Cancel]: Hủy`);
        if (choice) {
            bData.rows.length = 0;
            bData.scannedTrackings.clear();
            bData.errorTrackings.clear();
            bData.currentTracking = '';
            renderQcTable();
            logMsg(`[QC] Đã làm trống bảng làm việc của Batch ${activeBatch}.`);
        }
    });

    // ── 11. WMS LIVE AUTOMATION PIPELINE (ARV -> QC -> JUDGE -> RECEIVE) ───────
    // Helper trích xuất số lượng SKU chính xác từ tất cả các trường dữ liệu của WMS
    function extractItemQty(it) {
        if (!it) return 1;
        const candidates = [
            it.expect_qty,
            it.expected_qty,
            it.expect_item_qty,
            it.order_qty,
            it.order_item_qty,
            it.total_qty,
            it.item_qty,
            it.qty,
            it.quantity,
            it.count,
            it.amount,
            it.return_qty,
            it.returnQty
        ];
        for (const c of candidates) {
            if (c !== undefined && c !== null && c !== '') {
                const n = Number(c);
                if (!isNaN(n) && n > 0) return n;
            }
        }
        return 1;
    }

    // Helper tìm thông tin đơn (ASN, Order ID, QC Task ID, và SKU list nếu có) từ Tracking đa cổng WMS
    async function resolveOrderInfo(tracking, fallbackAsn = '') {
        const info = { asn: '', orderId: '', qcTaskId: '', skus: [] };
        if (!tracking) return info;
        const clean = tracking.trim().toUpperCase();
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

    // Helper tìm mã Return ASN từ Tracking đa cổng WMS (tương thích ngược)
    async function resolveAsnId(tracking, fallbackAsn = '') {
        const info = await resolveOrderInfo(tracking, fallbackAsn);
        return info.asn || '';
    }

    // Lấy danh sách thành phần (component) của combo/group nếu API WMS trả kèm (parent_sku_list trên get_oms_sku_list)
    function extractComponents(it) {
        if (!it || typeof it !== 'object') return [];
        const names = ['parent_sku_list', 'component_list', 'components', 'sku_component_list', 'group_sku_list', 'sub_sku_list', 'child_sku_list', 'combo_list', 'bundle_list'];
        for (const n of names) {
            if (Array.isArray(it[n]) && it[n].length > 0 && typeof it[n][0] === 'object') return it[n];
        }
        return [];
    }

    // Trích xuất và đăng ký mọi trường mã vạch UPC (upc_barcode, upc_barcode1..5, upc_list...) vào bộ nhớ Batch
    function extractItemUpcs(it) {
        const out = new Set();
        if (!it || typeof it !== 'object') return [];
        const fields = [
            'upc_barcode', 'upc_barcode1', 'upc_barcode2', 'upc_barcode3',
            'upc_barcode4', 'upc_barcode5', 'upc', 'barcode', 'upc_code'
        ];
        fields.forEach(f => {
            const raw = it[f];
            if (raw !== undefined && raw !== null && raw !== '') {
                String(raw).split(/[,;]+/).forEach(part => {
                    const bc = part.trim().toUpperCase();
                    if (bc && bc !== 'NAN' && bc !== 'NULL' && bc !== 'NONE') out.add(bc);
                });
            }
        });
        if (Array.isArray(it.upc_list)) {
            it.upc_list.forEach(u => {
                if (u !== undefined && u !== null && u !== '') {
                    String(u).split(/[,;]+/).forEach(part => {
                        const bc = part.trim().toUpperCase();
                        if (bc && bc !== 'NAN' && bc !== 'NULL' && bc !== 'NONE') out.add(bc);
                    });
                }
            });
        }
        return Array.from(out);
    }

    function registerSkuUpcs(skuId, it, extraUpcs = []) {
        const cleanSku = String(skuId || '').trim();
        if (!cleanSku) return [];
        const upcs = new Set(extractItemUpcs(it));
        (extraUpcs || []).forEach(u => {
            String(u || '').split(/[,;]+/).forEach(part => {
                const bc = part.trim().toUpperCase();
                if (bc && bc !== 'NAN' && bc !== 'NULL' && bc !== 'NONE') upcs.add(bc);
            });
        });
        const list = Array.from(upcs);
        try {
            const bData = getCurrentBatch();
            if (bData) {
                if (!bData.upcMap) bData.upcMap = {};
                if (!bData.upcMultiMap) bData.upcMultiMap = {};
                list.forEach(bc => {
                    bData.upcMap[bc] = cleanSku;
                    if (!bData.upcMultiMap[bc]) bData.upcMultiMap[bc] = new Set();
                    bData.upcMultiMap[bc].add(cleanSku);
                });
            }
        } catch (e) {}
        return list;
    }

    // Kiểm tra một dòng của QC work list có thuộc đơn hiện tại không (nếu dòng có thông tin định danh)
    function workItemBelongsToOrder(it, asn, tracking, orderSnList) {
        const norm = v => String(v == null ? '' : v).trim().toUpperCase();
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

    // Tra mã vạch UPC -> SKU thông qua WMS (riqc/scan_sku_id) khi UPC chưa có trong bảng ánh xạ
    async function resolveUpcViaWms(code, asn, orderSkus = []) {
        try {
            const taskId = asn ? await fetchQcTaskId(asn) : '';
            if (!taskId) return '';
            const r = await fetch(`/api/apps/process/returninbound/riqc/scan_sku_id?task_id=${encodeURIComponent(taskId)}&sku_id=${encodeURIComponent(code)}`);
            const d = await r.json();
            if (d && d.retcode === 0 && d.data) {
                const dd = d.data;
                const normOrderSkus = (orderSkus || []).map(s => String(s || '').trim().toUpperCase()).filter(Boolean);
                if (Array.isArray(dd.list) && dd.list.length > 0) {
                    let chosen = null;
                    if (normOrderSkus.length > 0) {
                        chosen = dd.list.find(x => x && normOrderSkus.includes(String(x.sku_id || x.sku || '').trim().toUpperCase()));
                    }
                    if (!chosen) {
                        chosen = dd.list.find(x => x && Number(x.is_abnormal) === 0);
                    }
                    if (!chosen && dd.list.length === 1) {
                        chosen = dd.list[0];
                    }
                    const sid = chosen ? String(chosen.sku_id || chosen.sku || '').trim() : '';
                    if (sid) {
                        registerSkuUpcs(sid, chosen, [code]);
                        return sid;
                    }
                } else {
                    const sid = String(dd.sku_id || dd.sku || (dd.sku_info && dd.sku_info.sku_id) || '').trim();
                    if (sid) {
                        registerSkuUpcs(sid, dd.sku_info || dd, [code]);
                        return sid;
                    }
                }
            }
        } catch (e) {}
        return '';
    }

    // Tra cứu danh sách SKU vật lý, Receivable Qty & UPC chuẩn xác 100% từ hệ thống WMS (KHÔNG đoán từ tên SP)
    async function fetchWmsOrderSkus(tracking, orderAsn, orderId, directSkus = [], knownQcTaskId = '') {
        const qcWorkMap = {}; // Nguồn QC thực tế: riqc/get_qc_work_list + riqc/get_qc_sku_info (receivable_qty)
        const omsSkuMap = {}; // Nguồn OMS chi tiết: riasn/get_oms_sku_list (bung parent_sku_list: expect_qty * combine_qty)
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
                                    const cs = String(osn || '').trim();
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
                                    const cs = s.trim();
                                    if (cs && !orderSnList.includes(cs)) orderSnList.push(cs);
                                });
                            } else if (Array.isArray(rawSn)) {
                                rawSn.forEach(s => {
                                    const cs = String(s || '').trim();
                                    if (cs && !orderSnList.includes(cs)) orderSnList.push(cs);
                                });
                            }
                        }
                    } catch (eAsn) {}
                })()
            ]);

            // Nếu đơn đang ở trạng thái Arrived (1) / Checking (9) mà WMS vừa mới tạo QC task chưa kịp trả về ở lần đầu, thử lại ngắn
            if (!qcTaskId && (asnTaskStatus === null || asnTaskStatus === 1 || asnTaskStatus === 9)) {
                qcTaskId = await fetchQcTaskId(orderAsn, 2);
            }

            // Bước 2: Chạy song song (A) bung cấu trúc SKU/Combo từ get_oms_sku_list và (B) lấy QC Work List + Receivable Qty từ get_qc_sku_info
            await Promise.all([
                // (A) Nguồn OMS: get_oms_sku_list (hỗ trợ parent_sku_list + combine_qty chính xác cho mọi combo/group)
                (async () => {
                    for (const osn of orderSnList) {
                        try {
                            const url = `/api/apps/process/returninbound/riasn/get_oms_sku_list?pageno=1&count=100&inbound_id=${encodeURIComponent(orderAsn)}&order_sn=${encodeURIComponent(osn)}`;
                            const rOms = await fetch(url);
                            const dOms = await rOms.json();
                            if (dOms.retcode === 0 && Array.isArray(dOms.data?.list) && dOms.data.list.length > 0) {
                                dOms.data.list.forEach(it => {
                                    const comps = extractComponents(it);
                                    if (comps.length > 0) {
                                        // Là SKU Combo / Group (sku_mapping_type = 1): CHỈ lấy các SKU vật lý trong parent_sku_list, cộng dồn expect_qty * combine_qty
                                        const groupQty = Number(it.expect_qty) > 0 ? Number(it.expect_qty) : extractItemQty(it);
                                        const firstMult = Number(comps[0].combine_qty || comps[0].outbound_qty || comps[0].qty || comps[0].quantity || comps[0].component_qty || 1) || 1;
                                        const isOneToOneAlias = (comps.length === 1 && firstMult === 1);
                                        const virtualIdUpper = String(it.sku_id || it.sku || '').trim().toUpperCase();

                                        comps.forEach(c => {
                                            const rawCid = String(c.parent_sku_id || c.sku_id || c.sku || c.item_id || '').trim();
                                            if (!rawCid) return;
                                            const cKey = rawCid.toUpperCase();
                                            const cMult = Number(c.combine_qty || c.outbound_qty || c.qty || c.quantity || c.component_qty || 0);
                                            const lineQty = cMult > 0 ? (groupQty * cMult) : (Number(c.reserved_qty) > 0 ? Number(c.reserved_qty) : groupQty);
                                            const aliasUpcs = (isOneToOneAlias && Array.isArray(it.upc_list))
                                                ? it.upc_list.filter(u => String(u || '').trim().toUpperCase() !== virtualIdUpper)
                                                : [];
                                            const upcList = registerSkuUpcs(rawCid, c, aliasUpcs);

                                            if (!omsSkuMap[cKey]) {
                                                omsSkuMap[cKey] = {
                                                    sku: rawCid,
                                                    sku_name: String(c.sku_name || c.name || '').trim(),
                                                    returnQty: lineQty,
                                                    upcs: new Set(upcList)
                                                };
                                            } else {
                                                omsSkuMap[cKey].returnQty += lineQty;
                                                if (!omsSkuMap[cKey].sku_name && (c.sku_name || c.name)) {
                                                    omsSkuMap[cKey].sku_name = String(c.sku_name || c.name).trim();
                                                }
                                                upcList.forEach(u => omsSkuMap[cKey].upcs.add(u));
                                            }
                                        });
                                        logMsg(`  🧩 [WMS COMBO] SKU ${it.sku_id} (x${groupQty}) ➔ Bung thành: ${comps.map(c => `${c.parent_sku_id || c.sku_id} (x${(Number(c.combine_qty || 1) || 1) * groupQty})`).join(', ')}`, 'info');
                                    } else {
                                        const rawSid = String(it.sku_id || it.sku || it.item_id || '').trim();
                                        if (!rawSid) return;
                                        const sKey = rawSid.toUpperCase();
                                        const lineQty = Number(it.expect_qty) > 0 ? Number(it.expect_qty) : extractItemQty(it);
                                        const upcList = registerSkuUpcs(rawSid, it);

                                        if (!omsSkuMap[sKey]) {
                                            omsSkuMap[sKey] = {
                                                sku: rawSid,
                                                sku_name: String(it.sku_name || it.name || it.item_name || '').trim(),
                                                returnQty: lineQty,
                                                upcs: new Set(upcList)
                                            };
                                        } else {
                                            omsSkuMap[sKey].returnQty += lineQty;
                                            if (!omsSkuMap[sKey].sku_name && (it.sku_name || it.name)) {
                                                omsSkuMap[sKey].sku_name = String(it.sku_name || it.name).trim();
                                            }
                                            upcList.forEach(u => omsSkuMap[sKey].upcs.add(u));
                                        }
                                    }
                                });
                            }
                        } catch (eOms) {}
                    }
                })(),

                // (B) Nguồn QC chuẩn xác của WMS: riqc/get_qc_work_list + riqc/get_qc_sku_info (receivable_qty & upc_barcode3)
                (async () => {
                    if (!qcTaskId) return;
                    try {
                        const rWork = await fetch(`/api/apps/process/returninbound/riqc/get_qc_work_list?task_id=${encodeURIComponent(qcTaskId)}&pageno=1&count=100`);
                        const dWork = await rWork.json();
                        if (dWork.retcode === 0 && Array.isArray(dWork.data?.list) && dWork.data.list.length > 0) {
                            const workItems = dWork.data.list.filter(it => workItemBelongsToOrder(it, orderAsn, tracking, orderSnList));
                            workItems.forEach(it => {
                                const rawSid = String(it.sku_id || it.sku || it.item_id || '').trim();
                                if (!rawSid) return;
                                const sKey = rawSid.toUpperCase();
                                const upcList = registerSkuUpcs(rawSid, it);
                                const qcDone = Number(it.qc_qty || 0) || 0;

                                if (!qcWorkMap[sKey]) {
                                    qcWorkMap[sKey] = {
                                        sku: rawSid,
                                        sku_name: String(it.sku_name || it.name || '').trim(),
                                        qcDoneQty: qcDone,
                                        receivableQty: null,
                                        upcs: new Set(upcList)
                                    };
                                } else {
                                    qcWorkMap[sKey].qcDoneQty += qcDone;
                                    upcList.forEach(u => qcWorkMap[sKey].upcs.add(u));
                                }
                            });

                            // Gọi song song get_qc_sku_info cho TẤT CẢ SKU trong QC Work List để lấy chính xác receivable_qty & upc_barcode3
                            await Promise.all(Object.values(qcWorkMap).map(async (entry) => {
                                try {
                                    const rInfo = await fetch(`/api/apps/process/returninbound/riqc/get_qc_sku_info?task_id=${encodeURIComponent(qcTaskId)}&sku_id=${encodeURIComponent(entry.sku)}`);
                                    const dInfo = await rInfo.json();
                                    if (dInfo && dInfo.retcode === 0 && dInfo.data) {
                                        const infoUpcs = registerSkuUpcs(entry.sku, dInfo.data);
                                        infoUpcs.forEach(u => entry.upcs.add(u));
                                        const rq = Number(dInfo.data.receivable_qty);
                                        if (!isNaN(rq) && rq >= 0) {
                                            entry.receivableQty = rq;
                                        }
                                        if (!entry.sku_name && dInfo.data.sku_name) {
                                            entry.sku_name = String(dInfo.data.sku_name).trim();
                                        }
                                    }
                                } catch (eInfo) {}
                            }));
                        }
                    } catch (eWork) {}
                })()
            ]);
        }

        // ƯU TIÊN 1: Có dữ liệu trực tiếp từ QC Work List + Receivable Qty của WMS -> Chỉ trả về đúng các SKU vật lý này
        const qcKeys = Object.keys(qcWorkMap);
        if (qcKeys.length > 0) {
            return qcKeys.map(sKey => {
                const entry = qcWorkMap[sKey];
                const omsEntry = omsSkuMap[sKey];
                if (omsEntry && omsEntry.upcs) {
                    omsEntry.upcs.forEach(u => entry.upcs.add(u));
                }
                let finalQty = 1;
                if (entry.receivableQty !== null && entry.receivableQty > 0) {
                    finalQty = entry.receivableQty;
                } else if (entry.qcDoneQty > 0) {
                    finalQty = Math.max(entry.qcDoneQty, omsEntry ? omsEntry.returnQty : 0);
                } else if (omsEntry && omsEntry.returnQty > 0) {
                    finalQty = omsEntry.returnQty;
                }
                return {
                    sku: entry.sku,
                    sku_name: entry.sku_name || (omsEntry ? omsEntry.sku_name : ''),
                    returnQty: finalQty,
                    upcs: Array.from(entry.upcs)
                };
            });
        }

        // ƯU TIÊN 2: Danh sách từ get_oms_sku_list (đã bung chuẩn parent_sku_list & combine_qty cho combo/group)
        const omsKeys = Object.keys(omsSkuMap);
        if (omsKeys.length > 0) {
            return omsKeys.map(sKey => ({
                sku: omsSkuMap[sKey].sku,
                sku_name: omsSkuMap[sKey].sku_name,
                returnQty: omsSkuMap[sKey].returnQty,
                upcs: Array.from(omsSkuMap[sKey].upcs)
            }));
        }

        // ƯU TIÊN 3: Dự phòng nếu đơn đã qua QC (đang ở Judging / Receiving) hoặc chỉ có directSkus
        const fallbackMap = {};

        if (orderAsn) {
            try {
                const rJudge = await fetch(`/api/apps/process/returninbound/judge/get_working_list?inbound_id=${encodeURIComponent(orderAsn)}&pageno=1&count=100`);
                const dJudge = await rJudge.json();
                if (dJudge.retcode === 0 && Array.isArray(dJudge.data?.list) && dJudge.data.list.length > 0) {
                    dJudge.data.list.forEach(it => {
                        const rawSid = String(it.sku_id || it.sku || '').trim();
                        if (!rawSid) return;
                        const sKey = rawSid.toUpperCase();
                        const upcList = registerSkuUpcs(rawSid, it);
                        const q = extractItemQty(it);
                        if (!fallbackMap[sKey]) {
                            fallbackMap[sKey] = { sku: rawSid, sku_name: String(it.sku_name || it.name || '').trim(), returnQty: q, upcs: upcList };
                        } else {
                            fallbackMap[sKey].returnQty += q;
                        }
                    });
                }
            } catch (e) {}
        }

        if (Object.keys(fallbackMap).length === 0 && orderAsn) {
            try {
                const rRecv = await fetch(`/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id=${encodeURIComponent(orderAsn)}&pageno=1&count=100`);
                const dRecv = await rRecv.json();
                if (dRecv.retcode === 0 && Array.isArray(dRecv.data?.list) && dRecv.data.list.length > 0) {
                    dRecv.data.list.forEach(it => {
                        const rawSid = String(it.sku_id || it.sku || '').trim();
                        if (!rawSid) return;
                        const sKey = rawSid.toUpperCase();
                        const upcList = registerSkuUpcs(rawSid, it);
                        const q = extractItemQty(it);
                        if (!fallbackMap[sKey]) {
                            fallbackMap[sKey] = { sku: rawSid, sku_name: String(it.sku_name || it.name || '').trim(), returnQty: q, upcs: upcList };
                        } else {
                            fallbackMap[sKey].returnQty += q;
                        }
                    });
                }
            } catch (e) {}
        }

        if (Object.keys(fallbackMap).length === 0 && orderAsn) {
            try {
                const rChk = await fetch(`/api/apps/process/returninbound/judge/search_sku_checked_list?inbound_id=${encodeURIComponent(orderAsn)}&pageno=1&count=100`);
                const dChk = await rChk.json();
                if (dChk.retcode === 0 && Array.isArray(dChk.data?.list) && dChk.data.list.length > 0) {
                    dChk.data.list.forEach(it => {
                        const rawSid = String(it.sku_id || it.sku || '').trim();
                        if (!rawSid) return;
                        const sKey = rawSid.toUpperCase();
                        const upcList = registerSkuUpcs(rawSid, it);
                        const q = Number(it.batch_qty || it.qc_qty || it.qty || 1) || 1;
                        if (!fallbackMap[sKey]) {
                            fallbackMap[sKey] = { sku: rawSid, sku_name: '', returnQty: q, upcs: upcList };
                        } else {
                            fallbackMap[sKey].returnQty += q;
                        }
                    });
                }
            } catch (e) {}
        }

        if (Object.keys(fallbackMap).length === 0 && Array.isArray(directSkus) && directSkus.length > 0) {
            directSkus.forEach(it => {
                const rawSid = String(it.sku_id || it.sku || it.item_id || '').trim();
                if (!rawSid) return;
                const sKey = rawSid.toUpperCase();
                const upcList = registerSkuUpcs(rawSid, it);
                const q = extractItemQty(it);
                if (!fallbackMap[sKey]) {
                    fallbackMap[sKey] = { sku: rawSid, sku_name: String(it.sku_name || it.name || '').trim(), returnQty: q, upcs: upcList };
                }
            });
        }

        return Object.values(fallbackMap);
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

    let isWmsRunning = false;
    let stopWmsFlag = false;

    qcBtnStart.addEventListener('click', async () => {
        const bData = getCurrentBatch();
        if (bData.rows.length === 0) {
            alert('Chưa có đơn hàng nào được quét vào bảng!');
            return;
        }

        const boxId = qcBoxId.value.trim().toUpperCase();
        if (!boxId) {
            alert('Vui lòng nhập Mã Box Thiết Bị (Device ID)! Ví dụ: RIB03308');
            qcBoxId.focus();
            return;
        }

        // Lọc các dòng hợp lệ để xử lý (đã nhận ít nhất 1 SKU và không bị block)
        const validRows = bData.rows.filter(r => !r.isBlocked && typeof r.receiveQty === 'number' && r.receiveQty > 0 && !r.checkStatus.includes('Lỗi'));
        if (validRows.length === 0) {
            alert('Không có dòng đơn hàng nào hợp lệ (đã quét nhận) để xử lý WMS!');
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
            const cont = confirm(`Hiện có đơn chưa quét đủ SKU hoặc bị lỗi/block.\nHệ thống sẽ chỉ xử lý ${totalOrders} ĐƠN HỢP LỆ (${validRows.length} dòng SKU) vào Box [${boxId}].\n\nBạn có muốn tiếp tục?`);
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

        logMsg(`🚀 [WMS START] Bắt đầu xử lý ${totalOrders} đơn (${validRows.length} dòng SKU) Batch ${activeBatch} ➔ Box: ${boxId}`);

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

                // LUÔN GỌI riqc/scan_sheet_id VỚI TRACKING ĐỂ KHỞI TẠO QC TASK VÀ LẤY TASK_ID!
                try {
                    const rScan = await fetch(`/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id=${tracking}&pageno=1&count=9999`);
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

                // Nếu vẫn chưa có ASN, gọi hàm đa tầng resolveAsnId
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

                // Nếu chưa lấy được qcTaskId từ scan_sheet_id thì tra qua search_asn
                if (!qcTaskId && asn) {
                    qcTaskId = await fetchQcTaskId(asn);
                }
                if (qcTaskId) {
                    logMsg(`  → QC Task ID: ${qcTaskId}`);
                } else {
                    logMsg(`  ℹ️ QC Task ID không có, kiểm tra nếu đơn đã hoàn tất QC.`);
                }

                const targetId = asn; // Luôn dùng ASN chuẩn để gọi API WMS

                // ── BƯỚC 2: QC SCAN TỪNG SKU TRONG ĐƠN ─────────────────────────
                if (qcTaskId) {
                    items.forEach(it => { it.wmsResult = '🔍 1. QC Scan SKU...'; });
                    renderQcTable();

                    for (const item of items) {
                        // Nếu SKU thiếu hàng (receiveQty = 0), không scan QC để WMS ghi nhận Shortage
                        if (item.receiveQty <= 0) {
                            logMsg(`  ⚠️ [THIẾU HÀNG] SKU ${item.sku} số lượng nhận là 0 (bỏ qua QC để WMS xử lý ShortageReturn).`, 'warn');
                            continue;
                        }

                        try {
                            // 2.1 Bắn scan_sku_id & lấy thông tin hạn sử dụng mặc định từ get_qc_sku_info (nếu có)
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

                            // 2.2 Lưu QC batch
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

                    // ── BƯỚC 3: QC COMPLETE TASK (1 LẦN CHO TOÀN ĐƠN) ──────────────
                    items.forEach(it => { it.wmsResult = '✔️ 2. QC Complete...'; });
                    renderQcTable();

                    try {
                        try {
                            await fetch(`/api/apps/process/returninbound/riqc/pre_complete_qc_task?task_id=${qcTaskId}`);
                        } catch (e) {}
                        const rComp = await fetch('/api/apps/process/returninbound/riqc/complete_qc_task', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                            body: JSON.stringify({ task_id: qcTaskId, return_reason: 0 })
                        });
                        const dComp = await rComp.json();
                        logMsg(`  [QC COMPLETE] ${dComp.retcode === 0 ? '✅ Thành công' : 'ℹ️ ' + (dComp.message || 'Xong')}`);
                    } catch (e) {}
                    await new Promise(r => setTimeout(r, 300));
                } else {
                    logMsg(`  ℹ️ Bỏ qua QC scan do không có task (đơn đã qua bước QC).`);
                }

                // ── BƯỚC 4: JUDGING TẤT CẢ SKU TRONG ĐƠN (XỬ LÝ SHORTAGE RETURN) ───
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

                // Duyệt từng SKU để lấy chính xác qc_item_no từ WMS và submit Judging
                for (const item of items) {
                    // 4.1 Bắn scan_sku_id để kích hoạt SKU trong phiên Judge (chuẩn theo log tay & tool cũ)
                    try {
                        await fetch('/api/apps/process/returninbound/judge/scan_sku_id', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                            body: JSON.stringify({ inbound_id: targetId, sku_id: item.sku })
                        });
                    } catch (e) {}

                    // 4.2 Lấy chính xác qc_item_no từ WMS (chuẩn theo fetch_qc_item_no của FDauto_v3)
                    let qcItemNo = '';
                    for (let attempt = 1; attempt <= 3; attempt++) {
                        try {
                            const qUrl = `/api/apps/process/returninbound/judge/search_sku_checked_list?inbound_id=${targetId}&sku_id=${item.sku}&qc_item_no=&pageno=1&count=1000`;
                            const rChecked = await fetch(qUrl);
                            const dChecked = await rChecked.json();
                            if (dChecked.retcode === 0 && dChecked.data && dChecked.data.list && dChecked.data.list.length > 0) {
                                qcItemNo = dChecked.data.list[0].qc_item_no || '';
                                break;
                            }
                        } catch (e) {}
                        if (attempt < 3) await new Promise(r => setTimeout(r, 400));
                    }

                    if (!qcItemNo) {
                        logMsg(`  ❌ [JUDGE] Không tìm thấy qc_item_no của SKU ${item.sku} trên WMS! Dừng đơn ${tracking}.`, 'err');
                        items.forEach(it => { it.wmsResult = '❌ Không tìm thấy qc_item_no'; it.checkStatus = '❌ Lỗi Judge'; });
                        renderQcTable();
                        stopWmsFlag = true;
                        break;
                    }

                    // 4.3 Gửi kết quả Judge: DUY NHẤT 1 TRƯỜNG RECEIVE (MÃ 4) - CHUẨN 100% THEO TOOL CŨ & LOG TAY
                    // Tuyệt đối chỉ chọn duy nhất Receive (4) và Confirm, không chọn bất cứ cái gì khác
                    try {
                        const rJudge = await fetch('/api/apps/process/returninbound/judge/next_item_judge', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                            body: JSON.stringify({
                                pageno: 1,
                                count: 1000,
                                inbound_id: targetId,
                                sku_id: item.sku,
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
                            logMsg(`  [JUDGE OK] ✅ SKU ${item.sku} (item_no: ${qcItemNo}) ➔ Receive (Mã 4) thành công!`, 'ok');
                        } else {
                            logMsg(`  ❌ [JUDGE FAIL] SKU ${item.sku}: ${dJudge.message || 'WMS reject'}. DỪNG XỬ LÝ!`, 'err');
                            items.forEach(it => { it.wmsResult = `❌ Lỗi Judge: ${dJudge.message}`; it.checkStatus = '❌ Lỗi Judge'; });
                            renderQcTable();
                            stopWmsFlag = true;
                            break;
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

                if (stopWmsFlag) break;

                // ── BƯỚC 5: CONFIRM JUDGE (1 LẦN CHO TOÀN ĐƠN) ─────────────────
                items.forEach(it => { it.wmsResult = '⚖️ 4. Confirm Judge...'; });
                renderQcTable();

                try {
                    await fetch(`/api/apps/process/returninbound/judge/check_is_all_judged?inbound_id=${targetId}`);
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

                // Chờ 1.5s cho WMS backend tạo trạng thái và receiveTask (rất quan trọng)
                await new Promise(r => setTimeout(r, 1500));

                // ── BƯỚC 6: SELECT RECEIVING ASN (KÍCH HOẠT STATUS SCANNING) ───
                items.forEach(it => { it.wmsResult = '⏳ 5. Kích hoạt nhận hàng...'; });
                renderQcTable();

                // 6.1 Gắn device_id (Box) trên WMS
                try {
                    await fetch('/api/apps/process/returninbound/receiving/scan_device_id', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                        body: JSON.stringify({ device_id: boxId })
                    });
                } catch (e) {}

                // 6.2 Bắn scan_sheet_id trên Receiving bằng Tracking (chuẩn theo log tay)
                try {
                    await fetch('/api/apps/process/returninbound/receiving/scan_sheet_id', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                        body: JSON.stringify({ sheet_id: tracking })
                    });
                } catch (e) {}

                let selectOk = false;
                let lastSelectMsg = '';

                // Thử kích hoạt select_receiving_asn tối đa 5 lần (chờ WMS tạo task)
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

                            // Nếu WMS báo chưa có task (not found receiveTask) -> bắn lại scan_sheet_id và đợi thêm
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
                                    await new Promise(r => setTimeout(r, 1500));
                                }
                            } else {
                                logMsg(`  ⚠️ [SELECT RECEIVE FAIL] ${lastSelectMsg}`, 'warn');
                                if (attempt < 5) await new Promise(r => setTimeout(r, 1000));
                            }
                        }
                    } catch (e) {
                        lastSelectMsg = e.message;
                        if (attempt < 5) await new Promise(r => setTimeout(r, 1500));
                    }
                }

                // NẾU KHÔNG KÍCH HOẠT ĐƯỢC -> DỪNG NGAY LẬP TỨC! TUYỆT ĐỐI KHÔNG BYPASS!
                if (!selectOk) {
                    items.forEach(it => {
                        it.wmsResult = `❌ Lỗi kích hoạt nhận: ${lastSelectMsg}`;
                        it.checkStatus = '❌ Lỗi nhận';
                    });
                    renderQcTable();
                    logMsg(`  ❌ [DỪNG TIẾN TRÌNH] Đơn ${tracking} không thể kích hoạt nhận hàng vào Box (${lastSelectMsg})! Dừng lại để bảo vệ tồn kho.`, 'err');
                    stopWmsFlag = true;
                    break;
                }

                // ── BƯỚC 7: MASS RECEIVE TỪNG SKU VÀO BOX THIẾT BỊ (ĐƯA STOCK VÀO BOX) ─────
                items.forEach(it => { it.wmsResult = '📦 6. Đang nhận vào Box...'; });
                renderQcTable();

                let orderHasError = false;

                for (const item of items) {
                    if (item.receiveQty <= 0) {
                        item.wmsResult = '⚠️ Thiếu hàng (Shortage)';
                        continue;
                    }

                    // 7.1 Bắn scan_sku_id trên Receiving để kích hoạt nhận SKU vào Box
                    try {
                        await fetch('/api/apps/process/returninbound/receiving/scan_sku_id', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                            body: JSON.stringify({
                                device_id: boxId,
                                inbound_id: targetId,
                                sku_id: item.sku
                            })
                        });
                    } catch (e) {}

                    // 7.2 Lấy item_no của SKU đang chờ nhận
                    let receiveItemNo = '';
                    try {
                        const rRcvSingle = await fetch(`/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id=${targetId}&sku_id=${item.sku}&qc_item_no=`);
                        const dRcvSingle = await rRcvSingle.json();
                        if (dRcvSingle.retcode === 0 && dRcvSingle.data?.list?.length > 0) {
                            receiveItemNo = dRcvSingle.data.list[0].item_no || '';
                        }
                    } catch (e) {}

                    if (!receiveItemNo) {
                        try {
                            const rRcvList = await fetch(`/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id=${targetId}&pageno=1&count=100`);
                            const dRcvList = await rRcvList.json();
                            if (dRcvList.retcode === 0 && dRcvList.data?.list) {
                                const matched = dRcvList.data.list.find(x =>
                                    String(x.sku_id || '').trim().toUpperCase() === item.sku.trim().toUpperCase() ||
                                    String(x.sku || '').trim().toUpperCase() === item.sku.trim().toUpperCase()
                                );
                                if (matched) receiveItemNo = matched.item_no || '';
                            }
                        } catch (e) {}
                    }

                    if (!receiveItemNo) {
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
                                sku_id: item.sku,
                                qty: item.receiveQty,
                                uid_list: []
                            })
                        });
                        const dSave = await rSave.json();

                        if (dSave.retcode === 0) {
                            item.wmsResult = '✅ Đã vào Box';
                            item.checkStatus = '✅ Đã vào Box';
                            logMsg(`  [RECEIVE OK] ✅ SKU ${item.sku} (x${item.receiveQty}) ➔ Đã lưu vào Box [${boxId}] (Status: Scanning)!`, 'ok');
                        } else {
                            // Xử lý thông minh khi WMS báo "Similar Sku Can not mix"
                            if (dSave.message && dSave.message.toLowerCase().includes('similar')) {
                                logMsg(`  ⚠️ [SIMILAR SKU] WMS cấm để SKU cùng loại vào Box [${boxId}]!`, 'warn');
                                const altBox = prompt(`⚠️ [WMS: Similar Sku Can not mix]
SKU [${item.sku}] là biến thể cùng loại với SKU trước đó trong Box [${boxId}].

WMS bắt buộc SKU này phải nhận vào Box khác.
Vui lòng quét hoặc nhập mã Box mới (ví dụ: đổi sang Box kế bên):`, '');
                                if (altBox && altBox.trim()) {
                                    const newBoxId = altBox.trim().toUpperCase();
                                    try {
                                        // Kích hoạt liên kết Box mới trên WMS Receiving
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
                                                sku_id: item.sku,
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
    });

    qcBtnStop.addEventListener('click', () => {
        stopWmsFlag = true;
        logMsg('⏳ Đang dừng tiến trình WMS sau đơn hiện tại...', 'warn');
    });

    // Export Excel for QC Data
    qcBtnExport.addEventListener('click', async () => {
        const bData = getCurrentBatch();
        if (bData.rows.length === 0) {
            alert('Chưa có dữ liệu để xuất file!');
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

    window.__afdLogout = function() {
        if (confirm('Bạn có chắc chắn muốn đăng xuất tài khoản Central Hub khỏi Tool trên máy này?')) {
            localStorage.removeItem('autofd_central_token');
            localStorage.removeItem('central_hub_tool_token');
            window.__afdShowAuthGate();
            logMsg('🔒 [ĐĂNG XUẤT] Đã đăng xuất thành công khỏi Central Hub.', 'info');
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
            alert(msg);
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
            } else {
                const msg = data.message || 'Email hoặc mật khẩu không chính xác!';
                if (errEl) {
                    errEl.textContent = msg;
                    errEl.style.display = 'block';
                }
                alert('Xác thực thất bại: ' + msg);
                playBeepWarning();
            }
        } catch (e) {
            console.error('[AutoFD Auth] Exception:', e);
            const errMsg = `Lỗi kết nối máy chủ xác thực: ${e.message}`;
            if (errEl) {
                errEl.textContent = errMsg;
                errEl.style.display = 'block';
            }
            alert(errMsg);
        } finally {
            if (btnLogin) {
                btnLogin.disabled = false;
                btnLogin.textContent = 'Đăng Nhập & Xác Thực';
            }
        }
    };

    window.__afdCheckAuthOnStartup = async function() {
        const savedToken = localStorage.getItem('autofd_central_token') || localStorage.getItem('central_hub_tool_token');
        if (!savedToken) {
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
