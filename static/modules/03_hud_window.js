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
