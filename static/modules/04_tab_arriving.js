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

    // ── BẢO TOÀN DỮ LIỆU ZERO-DATA-LOSS (CHỐNG MẤT DỮ LIỆU KHI RELOAD/TẮT TAB) ──
    const ARR_STORAGE_KEY = 'autofd_arriving_list_v4';

    function saveArriveStorage() {
        try {
            if (!arrList || arrList.length === 0) {
                localStorage.removeItem(ARR_STORAGE_KEY);
            } else {
                localStorage.setItem(ARR_STORAGE_KEY, JSON.stringify(arrList));
            }
        } catch (e) {
            console.warn('[ARRIVE] Không thể lưu cache:', e);
        }
    }

    function loadArriveStorage() {
        try {
            const raw = localStorage.getItem(ARR_STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length > 0) {
                arrList.length = 0;
                arrList.push(...parsed);
                renderArriveTable();
                logMsg(`💾 [BẢO TOÀN DỮ LIỆU] Đã tự động khôi phục ${arrList.length} đơn Arriving từ phiên quét trước.`, 'ok');
                setTimeout(() => {
                    afdToast(`Đã tự động khôi phục ${arrList.length} đơn Arrive từ phiên quét trước (chống mất dữ liệu).`, 'ok', 'Bảo toàn dữ liệu Arriving', 4000);
                }, 400);
            }
        } catch (e) {
            console.warn('[ARRIVE] Lỗi đọc cache:', e);
        }
    }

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
            saveArriveStorage();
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
        saveArriveStorage();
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

    // ── KHỞI CHẠY TỰ ĐỘNG KHÔI PHỤC DỮ LIỆU & CẢNH BÁO BẢO TOÀN (ZERO-DATA-LOSS) ──
    loadArriveStorage();

    window.addEventListener('beforeunload', (e) => {
        try {
            const pending = arrList.filter(r => !r.wmsResult.includes('Thành công') && !r.wmsResult.includes('Đã Arrive'));
            if (pending.length > 0) {
                e.preventDefault();
                e.returnValue = 'Bạn còn đơn hàng Arrive chưa hoàn tất trên WMS. Dữ liệu đã được lưu tự động, bạn có chắc chắn muốn rời đi hoặc tải lại trang không?';
                return e.returnValue;
            }
        } catch (err) {}
    });


