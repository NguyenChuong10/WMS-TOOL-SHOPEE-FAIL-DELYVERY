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
