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

    function updateQcImagePreview(imgUrl) {
        const imgEl = document.getElementById('afd-qc-sku-img');
        const phEl = document.getElementById('afd-qc-img-placeholder');
        if (!imgEl) return;
        if (imgUrl && String(imgUrl).trim().startsWith('http')) {
            imgEl.src = String(imgUrl).trim();
            imgEl.style.display = 'block';
            if (phEl) phEl.style.display = 'none';
        } else {
            imgEl.src = '';
            imgEl.style.display = 'none';
            if (phEl) phEl.style.display = 'block';
        }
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

                // Kiểm tra sai kho tự động: Tiền tố ASN hoặc API WMS
                let actualWh = '';
                if (rawVal.includes('RIVNDB') && selectedWh === 'VNDL') actualWh = 'VNDB';
                else if (rawVal.includes('RIVNDL') && selectedWh === 'VNDB') actualWh = 'VNDL';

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
                    qcScanInput.focus();
                    return;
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

            // Fallback khi chạy Local Test hoặc Offline
            if (wmsItems.length === 0) {
                const isLocal = (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
                if (isLocal) {
                    orderAsn = orderAsn || `RI${selectedWh}00012345`;
                    wmsItems.push({
                        sku: "41719877008_253916948277",
                        sku_name: "Áo Thun Shopee Ops Test (Size L - Đen)",
                        returnQty: 1,
                        upcs: ["8934868175223", "41719877008_253916948277"],
                        image: "https://cf.shopee.vn/file/vn-11134207-7r98o-lm6t2s8jvxr6fa"
                    });
                    logMsg(`🧪 [LOCAL TEST] Tự động nạp SKU mẫu đơn ${val}: 41719877008_253916948277 (Barcode: 8934868175223)`, 'ok');
                }
            }

            const isAutoFill = qcAutoQty && qcAutoQty.checked;

            if (wmsItems.length > 0) {
                if (wmsItems[0].image) {
                    updateQcImagePreview(wmsItems[0].image);
                }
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

