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
