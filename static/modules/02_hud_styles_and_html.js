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
                    <select id="afd-top-task" class="afd-topbar-select" style="width:225px;" onchange="window.__afdSwitchTab(this.value === 'Arriving' ? 'arr' : (this.value.includes('Damage') ? 'qc-damage' : 'qc'))">
                        <option value="QC-Judge-Receive">QC-Judge-Receive</option>
                        <option value="QC-Judge-Receive (Damage)">QC-Judge-Receive (Damage)</option>
                        <option value="Arriving">Arriving</option>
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
                    <div class="afd-card" id="afd-qc-left-card" style="flex:1; min-width:0; padding:10px 12px; display:flex; flex-direction:column; gap:7px;">
                        
                        <!-- Row 0: Box ID & Gợi ý Rổ Lẻ/Chẵn & Nút Khóa rổ & Bắn mã QC -->
                        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                            <div style="display:flex; align-items:center; gap:4px; flex-shrink:0;">
                                <span id="afd-qc-box-title" style="font-size:11px; color:#1e293b; font-weight:700; white-space:nowrap;">Mã Box ID:</span>
                                <input type="text" id="afd-qc-box-id" class="afd-input" value="RIB00123" placeholder="RIB00123" style="width:94px; height:35px; font-weight:700;">
                                <select id="afd-qc-box-preset" class="afd-input" style="height:35px; width:108px; padding:0 6px; font-size:10.5px; font-weight:700; background:#f1f5f9; cursor:pointer;" title="Chọn nhanh Rổ Lẻ (Good) / Rổ Chẵn (Damage) theo kho">
                                    <option value="">Rổ Lẻ VNDL...</option>
                                    <option value="RIB00123">RIB00123</option>
                                    <option value="RIB00125">RIB00125</option>
                                    <option value="RIB00127">RIB00127</option>
                                    <option value="RIB00129">RIB00129</option>
                                </select>
                                <span id="afd-qc-box-parity-badge" style="font-size:10px; font-weight:700; padding:4px 7px; border-radius:5px; background:#dcfce7; color:#166534; white-space:nowrap;">🟢 Rổ Lẻ (OK)</span>
                                <button class="afd-btn" id="afd-qc-btn-lock-box" style="height:35px; padding:0 9px; font-size:10.5px; font-weight:700; background:#f1f5f9; border-color:#cbd5e1; color:#334155; cursor:pointer;" title="Khóa/Mở khóa mã Box để chống sửa nhầm">🔓 Khóa</button>
                            </div>
                            <div style="display:flex; align-items:center; gap:6px; flex:1; min-width:220px;">
                                <span style="font-size:11px; color:#1e293b; font-weight:700; white-space:nowrap;">⌕  BẮN MÃ QC:</span>
                                <input type="text" id="afd-qc-scan-input" class="afd-input" placeholder="Bắn mã vận đơn (Tracking) hoặc mã SKU..." autocomplete="off" style="height:35px; flex:1; font-weight:700; font-size:14px; border:1.5px solid #3b82f6;">
                                <button class="afd-btn afd-btn-primary" id="afd-qc-btn-manual-scan" style="height:35px; padding:0 14px; font-weight:700;">Scan</button>
                            </div>
                        </div>

                        <!-- Row 0b: Box phụ (Similar SKU) & Cấu hình luồng Turbo 3-Wave -->
                        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:5px 8px;">
                            <div style="display:flex; align-items:center; gap:5px;">
                                <span style="font-size:10.5px; color:#b45309; font-weight:700; white-space:nowrap;" title="Khi gặp lỗi Similar SKU Cannot Mix, đơn sẽ tự chuyển sang Box phụ ở Pha 3b">📦 Box phụ (Similar):</span>
                                <input type="text" id="afd-qc-fallback-box-id" class="afd-input" value="" placeholder="VD: RIB03309 (tùy chọn)" style="width:140px; height:27px; font-size:11px; font-weight:700; border-color:#fcd34d;">
                            </div>
                            <label style="display:inline-flex; align-items:center; gap:4px; font-size:10.5px; font-weight:600; color:#475569; cursor:pointer; user-select:none;">
                                <input type="checkbox" id="afd-qc-auto-fallback" checked style="margin:0; accent-color:#f59e0b;">
                                <span>Tự đẩy Box phụ</span>
                            </label>
                            <div style="display:flex; align-items:center; gap:5px; margin-left:auto; font-size:10.5px; font-weight:700; color:#334155;">
                                <span style="color:#2563eb;">⚡ Turbo:</span>
                                <span>QC</span>
                                <input type="number" id="afd-cfg-qc-w" min="1" max="12" value="5" style="width:38px; height:24px; text-align:center; border:1px solid #cbd5e1; border-radius:4px; font-size:11px; font-weight:700;">
                                <span>Judge</span>
                                <input type="number" id="afd-cfg-judge-w" min="1" max="12" value="5" style="width:38px; height:24px; text-align:center; border:1px solid #cbd5e1; border-radius:4px; font-size:11px; font-weight:700;">
                                <span>Rcv</span>
                                <input type="number" id="afd-cfg-rcv-w" min="1" max="6" value="2" style="width:38px; height:24px; text-align:center; border:1px solid #cbd5e1; border-radius:4px; font-size:11px; font-weight:700;">
                            </div>
                        </div>

                        <!-- Row 0c: Thanh Cấu Hình Hàng Damage (Chỉ hiện ở trang QC-Judge-Receive (Damage)) -->
                        <div id="afd-qc-damage-bar" style="display:none; flex-direction:column; gap:5px; background:#fef2f2; border:1.5px solid #fca5a5; border-radius:6px; padding:6px 8px;">
                            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                                <span style="font-size:10.5px; font-weight:800; color:#991b1b; white-space:nowrap;">🔴 QC DAMAGE (RỔ CHẴN):</span>
                                <span style="font-size:10px; font-weight:700; color:#7f1d1d;">Loại hư hỏng:</span>
                                <select id="afd-dmg-type" class="afd-input" style="height:26px; padding:0 6px; font-size:10.5px; font-weight:700; color:#7f1d1d; border-color:#fca5a5; flex:1; min-width:170px;">
                                    ${AFD_DAMAGE_TYPES.map(d => `<option value="${d.code}" ${d.code === 6 ? 'selected' : ''}>${d.code} - ${d.vi} (${d.en})</option>`).join('')}
                                </select>
                                <span style="font-size:10px; font-weight:700; color:#7f1d1d;">Mức độ (%):</span>
                                <select id="afd-dmg-degree" class="afd-input" style="height:26px; padding:0 6px; font-size:10.5px; font-weight:700; color:#7f1d1d; border-color:#fca5a5; width:145px;">
                                    ${AFD_DAMAGE_DEGREES.map(d => `<option value="${d.code}" ${d.code === 1 ? 'selected' : ''}>${d.code} - ${d.label}</option>`).join('')}
                                </select>
                                <button type="button" class="afd-btn" id="afd-dmg-apply-batch" style="height:26px; padding:0 10px; font-size:10px; font-weight:700; background:#dc2626; border-color:#b91c1c; color:#ffffff;" title="Áp dụng Loại hư hỏng, Mức độ & Remark hiện tại cho toàn bộ đơn trong Lô">⚡ Áp cho cả Lô</button>
                            </div>
                            <div style="display:flex; gap:4px; align-items:center; flex-wrap:wrap;">
                                <span style="font-size:10px; font-weight:700; color:#7f1d1d;">📝 Remark:</span>
                                <input type="text" id="afd-dmg-remark" class="afd-input" placeholder="Ghi chú tình trạng hư hỏng (Remark)..." style="height:25px; width:185px; font-size:10.5px; border-color:#fca5a5;">
                                ${AFD_REMARK_PRESETS.slice(0, 5).map(chip => `<button type="button" class="afd-btn afd-dmg-chip" data-remark="${chip}" style="height:23px; padding:0 7px; font-size:9.5px; font-weight:700; background:#fee2e2; border-color:#fca5a5; color:#991b1b;">${chip}</button>`).join('')}
                            </div>
                        </div>

                        <!-- Row 1: Buttons Tải File / Dán Loạt / Xóa data / ĐƠN ĐÃ QUÉT & Switch Auto QC -->
                        <div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">
                            <button class="afd-btn" id="afd-qc-btn-sync-live" style="height:34px; background:#059669; border-color:#047857; color:#ffffff; font-weight:700; font-size:10.5px; padding:0 11px; cursor:pointer;" title="Đồng bộ web trực tiếp">
                                🟢  Đang Sync Web (Live)
                            </button>
                            <label class="afd-btn" id="afd-qc-btn-upload-file" style="height:34px; background:#0284c7; border-color:#0369a1; color:#ffffff; font-weight:700; font-size:10.5px; padding:0 11px; cursor:pointer; margin:0;" title="Tải file In-Transit tùy chọn">
                                ↑  TẢI FILE IN-TRANSIT
                                <input type="file" id="afd-qc-file-input" accept=".xlsx,.xls,.csv" style="display:none;">
                            </label>
                            <button class="afd-btn" id="afd-qc-btn-batch-paste" style="height:34px; background:#7c3aed; border-color:#6d28d9; color:#ffffff; font-weight:700; font-size:10.5px; padding:0 11px; cursor:pointer;" title="Dán danh sách 50–100 mã vận đơn từ Excel/Zalo vào Lô hiện tại">
                                📋  DÁN LOẠT ĐƠN
                            </button>
                            <button class="afd-btn" id="afd-qc-btn-load-from-file" style="height:34px; background:#0369a1; border-color:#075985; color:#ffffff; font-weight:700; font-size:10.5px; padding:0 10px; cursor:pointer;" title="Nạp nhanh 50–100 đơn đầu từ File In-Transit đã tải vào Lô hiện tại">
                                ⚡  NẠP TỪ FILE
                            </button>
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
                            <span id="afd-qc-coord-badge" style="display:none; font-size:10px; font-weight:700; color:#7c3aed; background:#f5f3ff; border:1px solid #ddd6fe; padding:1px 7px; border-radius:4px;"></span>
                        </div>
                        <button class="afd-btn" id="afd-batch-btn-del" style="height:28px; padding:0 12px; font-size:11px; color:#ffffff; border:1px solid #dc2626; background:#ef4444; font-weight:700; border-radius:6px;" title="Xóa trắng toàn bộ lô hiện tại">
                            ✕  Xóa Trắng Lô 1
                        </button>
                    </div>

                    <!-- Batch Tabs -->
                    <div class="afd-batch-nav" id="afd-batch-nav-container" style="display:flex; gap:4px; align-items:center; flex-wrap:wrap;">
                        <button class="afd-batch-pill active" data-batch="1">Lô 1 (0)</button>
                        <button class="afd-batch-pill-add" id="afd-batch-btn-add" title="Mở thêm Lô mới">+ Lô Mới</button>
                    </div>

                    <!-- Per-Batch Wave Progress Bar -->
                    <div id="afd-qc-prog-wrap" style="display:none; background:#f8fafc; border:1px solid #cbd5e1; border-radius:6px; padding:5px 10px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px; font-size:11px; font-weight:700;">
                            <span id="afd-qc-prog-lbl" style="color:#1e293b;">Sẵn sàng</span>
                            <span id="afd-qc-prog-pct" style="color:#2563eb;">0%</span>
                        </div>
                        <div style="width:100%; height:7px; background:#e2e8f0; border-radius:999px; overflow:hidden;">
                            <div id="afd-qc-prog-fill" style="width:0%; height:100%; background:linear-gradient(90deg,#2563eb,#10b981); transition:width 0.2s;"></div>
                        </div>
                    </div>

                    <!-- Filter Pills & 1-Click Error Recovery Toolbar -->
                    <div id="afd-qc-filter-bar" style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
                        <div style="display:flex; gap:4px; align-items:center; flex-wrap:wrap;">
                            <button type="button" class="afd-btn afd-qc-filter-pill" data-filter="all" style="height:25px; padding:0 9px; font-size:10.5px; font-weight:700; background:#2563eb; color:#fff; border-color:#1d4ed8;">Tất cả (0)</button>
                            <button type="button" class="afd-btn afd-qc-filter-pill" data-filter="ok" style="height:25px; padding:0 9px; font-size:10.5px; font-weight:700; background:#f1f5f9; color:#047857; border-color:#cbd5e1;">✅ OK (0)</button>
                            <button type="button" class="afd-btn afd-qc-filter-pill" data-filter="fallback" style="height:25px; padding:0 9px; font-size:10.5px; font-weight:700; background:#f1f5f9; color:#0369a1; border-color:#cbd5e1;">📦 Box phụ (0)</button>
                            <button type="button" class="afd-btn afd-qc-filter-pill" data-filter="deferred" style="height:25px; padding:0 9px; font-size:10.5px; font-weight:700; background:#f1f5f9; color:#b45309; border-color:#cbd5e1;">🟠 Chờ Box (0)</button>
                            <button type="button" class="afd-btn afd-qc-filter-pill" data-filter="failed" style="height:25px; padding:0 9px; font-size:10.5px; font-weight:700; background:#f1f5f9; color:#dc2626; border-color:#cbd5e1;">🔴 Lỗi (0)</button>
                            <button type="button" class="afd-btn afd-qc-filter-pill" data-filter="pending" style="height:25px; padding:0 9px; font-size:10.5px; font-weight:700; background:#f1f5f9; color:#475569; border-color:#cbd5e1;">⏳ Chưa xong (0)</button>
                        </div>
                        <div style="display:flex; gap:4px; align-items:center; flex-wrap:wrap;">
                            <button type="button" class="afd-btn" id="afd-qc-btn-retry-failed" style="display:none; height:25px; padding:0 9px; font-size:10.5px; font-weight:700; background:#f59e0b; border-color:#d97706; color:#fff;" title="Chỉ chạy lại các đơn lỗi/chờ Box (bỏ qua các đơn đã OK)">🔄 Chạy lại đơn lỗi</button>
                            <button type="button" class="afd-btn" id="afd-qc-btn-split-failed" style="display:none; height:25px; padding:0 9px; font-size:10.5px; font-weight:700; background:#7c3aed; border-color:#6d28d9; color:#fff;" title="Tách toàn bộ đơn chưa vào rổ sang một Lô mới để đóng rổ cũ ngay">✂️ Tách lỗi → Lô mới</button>
                            <button type="button" class="afd-btn" id="afd-qc-btn-open-summary" style="display:none; height:25px; padding:0 9px; font-size:10.5px; font-weight:700; background:#0f172a; border-color:#334155; color:#f8fafc;" title="Mở bảng Tổng kết & Cảnh báo Rổ vật lý">📊 Xem tóm tắt</button>
                        </div>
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
            </div><!-- Context Menu chuột phải cho bảng QC -->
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

            <!-- ══════════════ MODAL DÁN LOẠT 50-100 MÃ VẬN ĐƠN TAB QC (BATCH PASTE) ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-qc-batch-paste" style="display:none; z-index:99991;">
                <div class="afd-modal-dialog" style="width:560px; max-width:95%; background:#ffffff;">
                    <div class="afd-modal-header" style="background:#f5f3ff; border-bottom:1px solid #ddd6fe;">
                        <span style="font-weight:700; color:#5b21b6;">📋 Dán Nhanh Danh Sách 50–100 Mã Vận Đơn Vào Lô QC</span>
                        <button class="afd-btn-icon" id="afd-btn-close-qc-paste">✕</button>
                    </div>
                    <div class="afd-modal-body" style="padding:14px; display:flex; flex-direction:column; gap:10px;">
                        <div style="font-size:11.5px; color:#475569; line-height:1.45;">
                            Copy cột mã vận đơn từ Excel / Zalo / SeaTalk (mỗi dòng 1 mã hoặc cách nhau dấu phẩy/tab) rồi dán vào ô bên dưới. Hệ thống tự loại mã trùng và tra cứu WMS song song 5 luồng.
                        </div>
                        <textarea id="afd-qc-paste-textarea" class="afd-textarea" placeholder="SPXVN045123456789&#10;SPXVN045987654321&#10;..." style="height:185px; width:100%; padding:8px; border:1px solid #cbd5e1; border-radius:6px; font-family:Consolas,monospace; font-size:12px;"></textarea>
                        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                            <span id="afd-qc-paste-count" style="font-size:11.5px; font-weight:700; color:#059669;">0 mã vận đơn hợp lệ</span>
                            <label style="display:inline-flex; align-items:center; gap:6px; font-size:11.5px; font-weight:700; color:#1e293b; cursor:pointer;">
                                <input type="checkbox" id="afd-qc-paste-autofill" checked style="accent-color:#10b981; width:15px; height:15px;">
                                <span>⚡ Tự động nhận đủ SL (Đủ ✓) ngay khi nạp</span>
                            </label>
                        </div>
                        <div id="afd-qc-paste-prog-wrap" style="display:none; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:6px 10px;">
                            <div style="display:flex; justify-content:space-between; font-size:11px; font-weight:700; margin-bottom:4px;">
                                <span id="afd-qc-paste-prog-lbl">Đang tra cứu WMS...</span>
                                <span id="afd-qc-paste-prog-pct">0%</span>
                            </div>
                            <div style="width:100%; height:6px; background:#e2e8f0; border-radius:999px; overflow:hidden;">
                                <div id="afd-qc-paste-prog-fill" style="width:0%; height:100%; background:#7c3aed; transition:width 0.15s;"></div>
                            </div>
                        </div>
                    </div>
                    <div class="afd-modal-footer">
                        <button class="afd-btn" id="afd-btn-cancel-qc-paste">Hủy</button>
                        <button class="afd-btn afd-btn-primary" id="afd-btn-do-qc-paste" style="font-weight:700; padding:6px 16px; background:#7c3aed; border-color:#6d28d9;">🚀 Nạp Vào Lô Ngay</button>
                    </div>
                </div>
            </div>

            <!-- ══════════════ MODAL TỔNG KẾT CUỐI LÔ & CẢNH BÁO RỔ VẬT LÝ ══════════════ -->
            <div class="afd-modal-overlay" id="afd-modal-batch-summary" style="display:none; z-index:99992;">
                <div class="afd-modal-dialog" style="width:760px; max-width:96%; max-height:90vh; background:#ffffff; display:flex; flex-direction:column;">
                    <div class="afd-modal-header" style="background:#0f172a; color:#f8fafc; border-bottom:1px solid #334155;">
                        <span id="afd-summary-title" style="font-weight:700; font-size:13.5px;">📊 Tổng Kết Lô — Cảnh Báo Rổ Vật Lý</span>
                        <button class="afd-btn-icon" id="afd-btn-close-summary" style="color:#f8fafc;">✕</button>
                    </div>
                    <div class="afd-modal-body" style="padding:14px; display:flex; flex-direction:column; gap:10px; overflow-y:auto;">
                        <div id="afd-summary-cards" style="display:grid; grid-template-columns:repeat(5,1fr); gap:8px;"></div>
                        <div id="afd-summary-physical-alert" style="display:none; padding:10px 12px; border-radius:8px; background:#fef2f2; border:1.5px solid #ef4444; color:#7f1d1d; font-size:12px; line-height:1.5;"></div>
                        <div id="afd-summary-fallback-alert" style="display:none; padding:10px 12px; border-radius:8px; background:#fffbeb; border:1.5px solid #f59e0b; color:#78350f; font-size:12px; line-height:1.5;"></div>
                        <div id="afd-summary-list-wrap" style="max-height:240px; overflow-y:auto; border:1px solid #cbd5e1; border-radius:6px;">
                            <table class="afd-bold-table" style="width:100%; font-size:11.5px;">
                                <thead>
                                    <tr>
                                        <th style="width:110px;">Nhóm lỗi</th>
                                        <th style="width:170px;">Mã vận đơn</th>
                                        <th style="width:95px;">Box thực tế</th>
                                        <th style="text-align:left;">Chi tiết &amp; Hướng xử lý</th>
                                    </tr>
                                </thead>
                                <tbody id="afd-summary-tbody"></tbody>
                            </table>
                        </div>
                    </div>
                    <div class="afd-modal-footer" style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px;">
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button class="afd-btn" id="afd-sum-btn-retry" style="background:#f59e0b; border-color:#d97706; color:#fff; font-weight:700;">🔄 Chạy lại đơn lỗi</button>
                            <button class="afd-btn" id="afd-sum-btn-similar-box" style="background:#0284c7; border-color:#0369a1; color:#fff; font-weight:700;">📦 Đẩy nhóm Similar vào Box mới...</button>
                            <button class="afd-btn" id="afd-sum-btn-split" style="background:#7c3aed; border-color:#6d28d9; color:#fff; font-weight:700;">✂️ Tách lỗi → Lô mới</button>
                            <button class="afd-btn" id="afd-sum-btn-copy" style="background:#f1f5f9; border-color:#cbd5e1; color:#0f172a; font-weight:700;">📋 Copy mã lỗi</button>
                            <button class="afd-btn" id="afd-sum-btn-export" style="background:#10b981; border-color:#059669; color:#fff; font-weight:700;">↓ Xuất Excel lỗi</button>
                        </div>
                        <button class="afd-btn" id="afd-sum-btn-close" style="font-weight:700;">Đóng</button>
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
