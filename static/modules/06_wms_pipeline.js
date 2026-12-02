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
                const r = await fetch(`/api/apps/process/returninbound/riqc/search_asn?asn=${encodeURIComponent(targetAsn)}`, {
                    headers: { 'x-afd-pipeline-req': '1' }
                });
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

        // 2. Kiểm tra qua get_working_list của Box thiết bị (bắt buộc khớp normInbound để chống báo OK giả đơn Combo!)
        const devId = (boxId || '').trim().toUpperCase();
        if (devId && normInbound) {
            try {
                const rBox = await fetch(`/api/apps/process/returninbound/receiving/get_working_list?device_id=${encodeURIComponent(devId)}&pageno=1&count=1000`, {
                    headers: { 'x-afd-pipeline-req': '1', 'x-afd-device-id': devId }
                });
                const dBox = await rBox.json();
                if (dBox && dBox.retcode === 0 && Array.isArray(dBox.data?.list)) {
                    for (const it of dBox.data.list) {
                        const itInbound = cleanCodeStr(it.inbound_id || '').toUpperCase();
                        const itSku = cleanCodeStr(it.sku_id || it.sku || '').toUpperCase();
                        const itActual = String(it.actual_sku_id_and_qty_list || '').toUpperCase();
                        if (itInbound === normInbound) {
                            if (!normSku || itSku === normSku || itActual.includes(normSku)) return true;
                        }
                    }
                }
            } catch (e) {}
        }

        return false;
    }

    async function checkAllOrderSkusReceivedOnWms(inboundId, items, boxId) {
        const normInbound = cleanCodeStr(inboundId).toUpperCase();
        const devId = String(boxId || '').trim().toUpperCase();
        if (!normInbound || !devId || !Array.isArray(items) || items.length === 0) return false;
        const isLocalMock = (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
        if (isLocalMock && !(document.getElementById('afd-top-fake-api')?.checked === false)) return false;
        try {
            const rBox = await fetch(`/api/apps/process/returninbound/receiving/get_working_list?device_id=${encodeURIComponent(devId)}&pageno=1&count=1000`, {
                headers: { 'x-afd-pipeline-req': '1', 'x-afd-device-id': devId }
            });
            const dBox = await rBox.json();
            if (!dBox || dBox.retcode !== 0 || !Array.isArray(dBox.data?.list)) return false;
            const recSkus = new Set();
            dBox.data.list.forEach(it => {
                if (cleanCodeStr(it.inbound_id || '').toUpperCase() === normInbound) {
                    const s = cleanCodeStr(it.sku_id || it.sku || '').toUpperCase();
                    if (s) recSkus.add(s);
                }
            });
            if (recSkus.size === 0) return false;
            return items.every(it => recSkus.has(cleanCodeStr(it.sku || '').toUpperCase()));
        } catch (e) {
            return false;
        }
    }

    // =========================================================================
    // V5 TURBO 3-WAVE CONCURRENT PIPELINE ENGINE (Per-Batch Independent)
    // Wave 1 (QC) -> Wave 2 (Judge) -> Wave 3a (Primary Box)
    //             -> Pass 2 Auto-Retry (Tier 1) -> Wave 3b (Fallback Box Similar SKU)
    // =========================================================================
    let isWmsRunning = false; // Giữ biến để tương thích ngược; nguồn chuẩn là jsWarehouseCoordinator

    async function wmsPipelineFetch(url, { method = 'GET', body = null, csrf = '', whCode = '', deviceId = '', phase = 'WMS' } = {}) {
        const headers = { 'x-afd-pipeline-req': '1' };
        if (whCode) headers['x-afd-wh-code'] = whCode;
        if (deviceId) headers['x-afd-device-id'] = deviceId;
        if (method === 'POST') {
            headers['Content-Type'] = 'application/json';
            if (csrf) headers['x-csrftoken'] = csrf;
        }
        try {
            const opts = { method, headers };
            if (body !== null && method === 'POST') opts.body = JSON.stringify(body);
            const r = await fetch(url, opts);
            const status = r.status;
            const rawText = await r.text();
            let data = null;
            try { data = rawText ? JSON.parse(rawText) : {}; } catch (eJson) { data = null; }

            if (status === 401 || status === 403 || !data) {
                const err = classifyWmsError(phase, {
                    retcode: data ? data.retcode : -1,
                    httpStatus: status,
                    message: (data && data.message) || `HTTP ${status}`,
                    rawBody: rawText
                });
                return { ok: false, httpStatus: status, data: data || { retcode: -1, message: err.message }, error: err };
            }
            if (status >= 400) {
                const err = classifyWmsError(phase, {
                    retcode: data.retcode ?? status,
                    httpStatus: status,
                    message: data.message || `HTTP ${status}`,
                    rawBody: rawText
                });
                return { ok: false, httpStatus: status, data, error: err };
            }
            return { ok: data.retcode === 0, httpStatus: status, data, error: null };
        } catch (netErr) {
            const err = classifyWmsError(phase, { retcode: -1, httpStatus: 0, message: netErr.message || 'Lỗi mạng' });
            return { ok: false, httpStatus: 0, data: { retcode: -1, message: err.message }, error: err };
        }
    }

    function createThrottledBatchRender(bData) {
        let timer = null;
        return (force = false) => {
            if (bData.batchNum !== activeBatch) {
                updateBatchPillsUI();
                return;
            }
            if (force) {
                if (timer) { clearTimeout(timer); timer = null; }
                syncActiveBatchControls();
                renderQcTable();
                return;
            }
            if (!timer) {
                timer = setTimeout(() => {
                    timer = null;
                    if (bData.batchNum === activeBatch) {
                        syncActiveBatchControls();
                        renderQcTable();
                    } else {
                        updateBatchPillsUI();
                    }
                }, 120);
            }
        };
    }

    async function runConcurrentPool(items, concurrency, shouldStopFn, workerFn, onTick) {
        const total = items.length;
        if (total === 0) return;
        let cursor = 0;
        let done = 0;
        const limit = Math.max(1, Math.min(concurrency, total));
        const runners = Array.from({ length: limit }, async () => {
            while (cursor < total) {
                if (shouldStopFn()) break;
                const idx = cursor++;
                const item = items[idx];
                try {
                    await workerFn(item);
                } catch (e) {}
                done++;
                if (onTick) onTick(done, total);
            }
        });
        await Promise.all(runners);
    }

    async function runBatchWms(targetBatchObj, options = {}) {
        const bData = targetBatchObj || getCurrentBatch();
        const batchNum = bData.batchNum;
        if (bData.rows.length === 0) {
            afdToast(`Lô ${batchNum} chưa có đơn hàng nào để chạy!`, 'warn', 'Bảng trống');
            return;
        }

        // Lưu lại cấu hình từ DOM nếu đang đứng tại chính Lô này
        if (batchNum === activeBatch) {
            if (qcBoxId) bData.boxId = qcBoxId.value.trim();
            if (qcFallbackBoxId) bData.fallbackBoxId = qcFallbackBoxId.value.trim();
            if (qcWhCode) bData.whCode = (qcWhCode.value || bData.whCode || 'VNDL').toUpperCase();
        }

        const cfg = loadPipelineConfig();
        let primaryBoxId = String(options.overrideBoxId || bData.boxId || '').trim().toUpperCase();
        const fallbackBoxIdRaw = options.overrideBoxId ? '' : String(bData.fallbackBoxId || '').trim().toUpperCase();
        let fallbackBoxId = (fallbackBoxIdRaw && fallbackBoxIdRaw !== primaryBoxId && cfg.autoFallbackBox) ? fallbackBoxIdRaw : '';
        const selectedWh = String(bData.whCode || getWarehouseCode() || 'VNDL').trim().toUpperCase();
        const isDamageMode = (bData.qualityMode || 'GOOD') === 'DAMAGE';

        if (!primaryBoxId) {
            afdToast(`Vui lòng nhập Mã Box Thiết Bị (Device ID) cho Lô ${batchNum} trước khi chạy! Ví dụ: ${isDamageMode ? 'RIB00124' : 'RIB00123'}`, 'warn', 'Thiếu Mã Box');
            if (batchNum === activeBatch && qcBoxId) qcBoxId.focus();
            return;
        }

        // Odd/Even Box Guard (Rổ Lẻ = Good / Rổ Chẵn = Damage)
        const vPrimary = validateBoxForQualityMode(primaryBoxId, isDamageMode, selectedWh);
        if (!vPrimary.ok) {
            playBeep('warn');
            const sugBox = vPrimary.suggestedBox || '';
            const warnText = vPrimary.message || vPrimary.warningMsg || 'Mã rổ không khớp quy tắc Chẵn/Lẻ!';
            const switchOk = await afdConfirm(
                sugBox
                    ? `${warnText}\n\nBạn có muốn tự động đổi sang rổ chuẩn [${sugBox}] và tiếp tục chạy không?`
                    : `${warnText}\n\nBạn vẫn muốn ép chạy với rổ [${primaryBoxId}]?`,
                'Cảnh báo Sai Quy Tắc Rổ Chẵn / Lẻ'
            );
            if (!switchOk) return;
            if (sugBox) {
                primaryBoxId = sugBox;
                bData.boxId = sugBox;
                if (batchNum === activeBatch && qcBoxId) qcBoxId.value = sugBox;
            }
        }
        if (fallbackBoxId) {
            const vFall = validateBoxForQualityMode(fallbackBoxId, isDamageMode, selectedWh);
            if (!vFall.ok && vFall.suggestedBox && vFall.suggestedBox !== primaryBoxId) {
                fallbackBoxId = vFall.suggestedBox;
                bData.fallbackBoxId = fallbackBoxId;
                if (batchNum === activeBatch && qcFallbackBoxId) qcFallbackBoxId.value = fallbackBoxId;
            }
        }

        const retryFailedOnly = Boolean(options.retryFailedOnly);
        const onlyStates = Array.isArray(options.onlyStates) ? options.onlyStates : null;

        // Lọc các dòng hợp lệ (tách bạch lỗi WMS khỏi lỗi kiểm QC để Retry luôn chạy lại được!)
        const validRows = bData.rows.filter(r => {
            if (r.isBlocked || String(r.checkStatus || '').includes('BLOCK')) return false;
            if (typeof r.receiveQty !== 'number' || r.receiveQty <= 0) return false;
            const st = r.wmsState || 'PENDING';
            const isAlreadyDone = (st === 'DONE_PRIMARY' || st === 'DONE_FALLBACK');
            if (isAlreadyDone) return false;
            if (onlyStates) return onlyStates.includes(st);
            if (retryFailedOnly) {
                return st === 'FAILED_HARD' || st === 'DEFERRED_BOX' || st === 'AUTH_PAUSED' || String(r.wmsResult || '').includes('Lỗi');
            }
            // Chạy bình thường: bỏ qua dòng sai kiểm SKU (Dư / SKU lạ), nhưng cho phép chạy lại đơn từng lỗi WMS
            const chk = String(r.checkStatus || '');
            const isQcScanErr = chk.includes('Dư') || chk.includes('SKU lạ');
            return !isQcScanErr;
        });

        if (validRows.length === 0) {
            afdToast(
                retryFailedOnly ? `Lô ${batchNum} không còn đơn lỗi nào cần chạy lại!` : `Lô ${batchNum} không có đơn hợp lệ (đã nhận SL > 0) để xử lý WMS!`,
                'warn',
                'Không có đơn cần chạy'
            );
            return;
        }

        // Gom nhóm theo Tracking
        const ordersMap = new Map();
        validRows.forEach(r => {
            if (!ordersMap.has(r.tracking)) ordersMap.set(r.tracking, []);
            ordersMap.get(r.tracking).push(r);
        });
        const totalOrders = ordersMap.size;

        if (!retryFailedOnly && !options.skipConfirm) {
            const unreadyRows = bData.rows.filter(r => !validRows.includes(r) && r.wmsState !== 'DONE_PRIMARY' && r.wmsState !== 'DONE_FALLBACK');
            if (unreadyRows.length > 0) {
                const cont = await afdConfirm({
                    title: `Chạy Lô ${batchNum} (${totalOrders} đơn hợp lệ)?`,
                    description: `Có ${unreadyRows.length} dòng chưa quét đủ hoặc bị block.\nHệ thống sẽ đẩy ${totalOrders} ĐƠN HỢP LỆ vào Box [${primaryBoxId}]${fallbackBoxId ? ` (Box phụ: ${fallbackBoxId})` : ''} bằng chế độ Turbo 3 Pha.\n\nTiếp tục?`,
                    confirmText: `🚀 Chạy ${totalOrders} đơn`,
                    cancelText: 'Kiểm tra lại',
                    variant: 'primary'
                });
                if (!cont) return;
            }
        }

        // Kiểm tra điều phối Kho & chống trùng Box (cả Box chính lẫn Box phụ)
        const coordRes = jsWarehouseCoordinator.canStartBatch(
            batchNum,
            selectedWh,
            primaryBoxId,
            fallbackBoxId,
            () => runBatchWms(bData, { ...options, skipConfirm: true })
        );
        if (!coordRes.canRun) {
            if (coordRes.status === 'QUEUED') {
                bData.isQueued = true;
                bData.queueReason = coordRes.message;
                bData.progress = { visible: true, pct: 0, label: `⏳ Đang xếp hàng đợi kho ${selectedWh}...` };
                logMsg(`⏳ [HÀNG ĐỢI] ${coordRes.message}`, 'warn');
                afdToast(coordRes.message, 'info', `Xếp hàng đợi Lô ${batchNum}`);
                syncActiveBatchControls();
                updateBatchPillsUI();
                return;
            }
            afdToast(coordRes.message, 'err', 'Không thể khởi chạy Lô');
            return;
        }

        const startedAt = Date.now();
        bData.isQueued = false;
        bData.isRunning = true;
        bData.isStopped = false;
        bData.hasUnreadResult = false;
        bData.progress = { visible: true, pct: 2, label: `Đang khởi tạo Lô ${batchNum} (${totalOrders} đơn)...` };
        isWmsRunning = true;

        const scheduleRender = createThrottledBatchRender(bData);
        const csrf = getCsrfToken();
        let authPaused = false;
        const shouldStop = () => Boolean(bData.isStopped || authPaused);

        const setOrderRowsState = (ctx, wmsState, wmsResult, errObj = null, actualBox = '') => {
            ctx.state = wmsState;
            ctx.lastError = errObj;
            if (actualBox) ctx.actualBoxId = actualBox;
            ctx.items.forEach(r => {
                r.wmsState = wmsState;
                r.wmsResult = wmsResult;
                r.errorInfo = errObj;
                if (actualBox) r.actualBoxId = actualBox;
                if (ctx.asn) r.asn = ctx.asn;
                if (ctx.qcTaskId) r.qcTaskId = ctx.qcTaskId;
            });
            bData.orderCheckpoints[ctx.tracking] = {
                asn: ctx.asn,
                qcTaskId: ctx.qcTaskId,
                qcDone: ctx.qcDone,
                judgeDone: ctx.judgeDone,
                receiveDone: ctx.receiveDone,
                judgeMap: ctx.judgeMap,
                receivedSkus: Array.from(ctx.receivedSkus),
                actualBoxId: ctx.actualBoxId
            };
            scheduleRender(false);
        };

        const updateProgress = (label, done, total) => {
            const pct = Math.min(100, Math.round((done / Math.max(1, total)) * 100));
            bData.progress = { visible: true, pct, label: `${label} (${done}/${total})` };
            if (batchNum === activeBatch) {
                if (qcProgFill) qcProgFill.style.width = `${pct}%`;
                if (qcProgPct) qcProgPct.textContent = `${pct}%`;
                if (qcProgLbl) qcProgLbl.textContent = bData.progress.label;
            }
            updateBatchPillsUI();
        };

        const sleepCancelable = (ms) => new Promise(resolve => {
            const step = 100;
            let elapsed = 0;
            const iv = setInterval(() => {
                elapsed += step;
                if (elapsed >= ms || shouldStop()) {
                    clearInterval(iv);
                    resolve();
                }
            }, Math.min(step, Math.max(10, ms)));
        });

        // Xây dựng ngữ cảnh (OrderRunContext) tái sử dụng checkpoint từ các lượt trước / lúc quét mã!
        const contexts = [];
        for (const [tracking, items] of ordersMap.entries()) {
            const cp = bData.orderCheckpoints[tracking] || {};
            const cachedAsn = cp.asn || items[0].asn || (bData.referenceOrders[tracking]?.asn || '');
            const cachedTaskId = cp.qcTaskId || items[0].qcTaskId || '';
            contexts.push({
                tracking,
                items,
                asn: cachedAsn,
                qcTaskId: cachedTaskId,
                qcDone: Boolean(cp.qcDone),
                judgeDone: Boolean(cp.judgeDone),
                receiveDone: Boolean(cp.receiveDone),
                judgeMap: cp.judgeMap || {},
                receivedSkus: new Set(cp.receivedSkus || []),
                actualBoxId: cp.actualBoxId || '',
                retryCount: 0,
                failedPhase: '',
                lastError: null,
                state: 'PENDING'
            });
        }

        syncActiveBatchControls();
        updateBatchPillsUI();

        try {
            // ── PRE-FLIGHT: Chuyển kho 1 lần duy nhất (nếu kho đang rảnh/khác) & Liên kết Box chính ──
            if (getWarehouseCode() !== selectedWh) {
                await switchWarehouse(selectedWh);
            }
            logMsg(`🚀 [LÔ ${batchNum} - TURBO 3-WAVE] ${totalOrders} đơn | Kho ${selectedWh} | Box chính: ${primaryBoxId}${fallbackBoxId ? ` | Box phụ: ${fallbackBoxId}` : ''} | Luồng QC:${cfg.qcWorkers}/Judge:${cfg.judgeWorkers}/Rcv:${cfg.receiveWorkers}`);

            await wmsPipelineFetch('/api/apps/process/returninbound/receiving/scan_device_id', {
                method: 'POST',
                body: { device_id: primaryBoxId },
                csrf,
                whCode: selectedWh,
                deviceId: primaryBoxId,
                phase: 'PREFLIGHT'
            });

            // ── ĐỊNH NGHĨA 3 HÀM PHASE ĐỘC LẬP ─────────────────────────────────
            async function runWave1Qc(ctx) {
                if (shouldStop() || ctx.qcDone || ctx.receiveDone) return;
                setOrderRowsState(ctx, 'WAVE1_QC', '⏳ Pha 1: QC...');

                let asn = ctx.asn;
                let qcTaskId = ctx.qcTaskId;
                let notArrivedYet = false;
                let unarrivedAsn = '';

                // Tận dụng asn + qcTaskId đã lấy lúc quét mã; chỉ gọi scan_sheet_id nếu thiếu!
                if (!asn) {
                    const rScan = await wmsPipelineFetch(
                        `/api/apps/process/returninbound/riqc/scan_sheet_id?sheet_id=${encodeURIComponent(ctx.tracking)}&pageno=1&count=9999`,
                        { method: 'GET', whCode: selectedWh, phase: 'QC' }
                    );
                    if (rScan.error && rScan.error.tier === AFD_ERROR_TIER.AUTH_EXPIRED) {
                        authPaused = true;
                        setOrderRowsState(ctx, 'AUTH_PAUSED', rScan.error.userSummary, rScan.error);
                        return;
                    }
                    if (rScan.ok && rScan.data && rScan.data.data) {
                        const d = rScan.data.data;
                        asn = d.asn || d.inbound_id || d.asn_id || d.list?.[0]?.asn || d.list?.[0]?.inbound_id || '';
                        qcTaskId = qcTaskId || d.task_id || d.qc_task_id || d.list?.[0]?.task_id || d.list?.[0]?.qc_task_id || '';
                    }
                    if (!asn) {
                        const ordInfo = await resolveOrderInfo(ctx.tracking, '');
                        asn = ordInfo.asn || '';
                        qcTaskId = qcTaskId || ordInfo.qcTaskId || '';
                        notArrivedYet = Boolean(ordInfo.notArrivedYet);
                        unarrivedAsn = ordInfo.unarrivedAsn || '';
                    }
                }

                // Tự động Auto-Arrive nếu đơn đang ở cổng Arriving
                if (notArrivedYet && !asn) {
                    const arrRes = await wmsPipelineFetch('/api/apps/process/returninbound/arrival/create_accept_reject_arrival', {
                        method: 'POST',
                        body: {
                            inbound_id: unarrivedAsn || ctx.tracking,
                            sheet_id: ctx.tracking,
                            wh_code: selectedWh,
                            status: 1,
                            arrival_status: 1,
                            accept_reject_type: 1,
                            package_status: 1,
                            remark: ''
                        },
                        csrf,
                        whCode: selectedWh,
                        phase: 'QC'
                    });
                    if (arrRes.ok) {
                        asn = unarrivedAsn || (arrRes.data?.data?.inbound_id || '');
                        await sleepCancelable(800);
                        if (asn) qcTaskId = await fetchQcTaskId(asn, 2);
                    }
                }

                if (!asn) {
                    const err = classifyWmsError('QC', { explicitCode: 'NO_ASN', message: 'Không tìm thấy ASN trên WMS (Chưa Arrive hoặc sai kho)' });
                    ctx.failedPhase = 'QC';
                    setOrderRowsState(ctx, 'FAILED_HARD', err.userSummary, err);
                    logMsg(`  🔴 [Lô ${batchNum} - BỎ QUA] ${ctx.tracking}: ${err.message}`, 'err');
                    return;
                }

                // Kiểm tra sai kho theo tiền tố ASN — KHÔNG gọi switchWarehouse giữa chừng!
                const asnUp = asn.toUpperCase();
                if ((asnUp.includes('RIVNDB') && selectedWh === 'VNDL') || (asnUp.includes('RIVNDL') && selectedWh === 'VNDB')) {
                    const otherWh = asnUp.includes('RIVNDB') ? 'VNDB' : 'VNDL';
                    const err = classifyWmsError('QC', { explicitCode: 'WRONG_WAREHOUSE', message: `Đơn ${ctx.tracking} (${asn}) thuộc kho ${otherWh}` });
                    ctx.failedPhase = 'QC';
                    setOrderRowsState(ctx, 'FAILED_HARD', err.userSummary, err);
                    logMsg(`  🔴 [Lô ${batchNum} - SAI KHO] ${ctx.tracking} thuộc kho ${otherWh}!`, 'err');
                    return;
                }

                ctx.asn = asn;
                if (qcTaskId) ctx.qcTaskId = qcTaskId;

                // Chỉ bỏ qua nếu TOÀN BỘ SKU của đơn đều đã nằm trong Box chính
                if (await checkAllOrderSkusReceivedOnWms(asn, ctx.items, primaryBoxId)) {
                    ctx.qcDone = true;
                    ctx.judgeDone = true;
                    ctx.receiveDone = true;
                    setOrderRowsState(ctx, 'DONE_PRIMARY', `✅ Đã vào Box [${primaryBoxId}]`, null, primaryBoxId);
                    return;
                }

                if (!qcTaskId) {
                    qcTaskId = await fetchQcTaskId(asn, 1);
                    if (qcTaskId) ctx.qcTaskId = qcTaskId;
                }

                if (qcTaskId) {
                    for (const item of ctx.items) {
                        if (shouldStop()) return;
                        const skuQ = Number(item.skuQuality !== undefined ? item.skuQuality : (isDamageMode ? 1 : 0)) === 1 ? 1 : 0;
                        const dmgType = skuQ === 1 ? Number(item.damageType || bData.damageType || DEFAULT_DAMAGE_TYPE || 6) : 0;
                        const dmgDeg = skuQ === 1 ? Number(item.damageDegree || bData.damageDegree || DEFAULT_DAMAGE_DEGREE || 1) : 0;
                        const itemRem = String(item.remark !== undefined ? item.remark : (bData.remark || '')).trim();
                        const qcBody = {
                            task_id: qcTaskId,
                            sku_id: item.sku,
                            batch_qty: item.receiveQty,
                            sku_quality: skuQ,
                            lifecycle: 0,
                            production_date: null,
                            expiration_date: null,
                            remark: itemRem,
                            return_qc_images: [],
                            return_qc_videos: [],
                            return_qc_check_list: [],
                            return_reason: 0,
                            uid: ''
                        };
                        if (skuQ === 1) {
                            qcBody.damage_type = dmgType > 0 ? dmgType : 6;
                            qcBody.damage_degree = dmgDeg > 0 ? dmgDeg : 1;
                        }
                        const sendQc = (prodDate, expDate, lifeDays) => wmsPipelineFetch('/api/apps/process/returninbound/riqc/save_qc_batch', {
                            method: 'POST',
                            body: Object.assign({}, qcBody, {
                                lifecycle: lifeDays,
                                production_date: prodDate,
                                expiration_date: expDate
                            }),
                            csrf,
                            whCode: selectedWh,
                            phase: 'QC'
                        });
                        let rQc = await sendQc(null, null, 0);
                        if (!rQc.ok && String(rQc.data?.message || '').includes('Lifecycle')) {
                            rQc = await sendQc(null, null, 0);
                        }
                        if (rQc.error && rQc.error.tier === AFD_ERROR_TIER.AUTH_EXPIRED) {
                            authPaused = true;
                            setOrderRowsState(ctx, 'AUTH_PAUSED', rQc.error.userSummary, rQc.error);
                            return;
                        }
                        if (!rQc.ok) {
                            const msg = String(rQc.data?.message || '');
                            const mLow = msg.toLowerCase();
                            if (!mLow.includes('already') && !mLow.includes('complete') && !mLow.includes('finished') && !mLow.includes('checked')) {
                                const err = rQc.error || classifyWmsError('QC', { retcode: rQc.data?.retcode, httpStatus: rQc.httpStatus, message: `QC SKU ${item.sku}: ${msg}` });
                                if (err.tier === AFD_ERROR_TIER.TIER1_TRANSIENT) {
                                    ctx.failedPhase = 'QC';
                                    setOrderRowsState(ctx, 'RETRY_QUEUED', `🟡 Chờ retry QC: ${msg.slice(0, 35)}`, err);
                                    return;
                                }
                            }
                        }
                    }

                    // QC Complete + Auto Judge
                    await wmsPipelineFetch(`/api/apps/process/returninbound/riqc/pre_complete_qc_task?task_id=${encodeURIComponent(qcTaskId)}`, {
                        method: 'GET', whCode: selectedWh, phase: 'QC'
                    });
                    const rComp = await wmsPipelineFetch('/api/apps/process/returninbound/riqc/complete_qc_task', {
                        method: 'POST',
                        body: { task_id: qcTaskId, return_reason: 0 },
                        csrf,
                        whCode: selectedWh,
                        phase: 'QC'
                    });
                    if (rComp.error && rComp.error.tier === AFD_ERROR_TIER.AUTH_EXPIRED) {
                        authPaused = true;
                        setOrderRowsState(ctx, 'AUTH_PAUSED', rComp.error.userSummary, rComp.error);
                        return;
                    }
                    if (!rComp.ok) {
                        const retc = rComp.data?.retcode;
                        const msg = String(rComp.data?.message || '');
                        if (retc === -3042000 || (rComp.error && rComp.error.tier === AFD_ERROR_TIER.TIER1_TRANSIENT)) {
                            const err = rComp.error || classifyWmsError('QC', { retcode: retc, httpStatus: rComp.httpStatus, message: msg });
                            ctx.failedPhase = 'QC';
                            setOrderRowsState(ctx, 'RETRY_QUEUED', '🟡 WMS bận (-3042000) — chờ retry', err);
                            return;
                        }
                    } else if (Array.isArray(rComp.data?.data?.qc_judge_item_list) && rComp.data.data.qc_judge_item_list.length > 0) {
                        const autoItems = rComp.data.data.qc_judge_item_list.map(it => ({
                            item_no: it.item_no,
                            judge_result: it.judge_result,
                            follow_up_action: it.follow_up_action,
                            quality: it.quality,
                            is_shortage: it.is_shortage,
                            suggest_follow_up: it.suggest_follow_up
                        }));
                        await wmsPipelineFetch('/api/apps/process/returninbound/riqc/confirm_auto_judge', {
                            method: 'POST',
                            body: { inbound_id: asn, auto_judge_item_list: autoItems },
                            csrf,
                            whCode: selectedWh,
                            phase: 'QC'
                        });
                    }
                }

                ctx.qcDone = true;
                setOrderRowsState(ctx, 'QC_DONE', '✔️ Xong Pha 1 (QC)');
            }

            async function runWave2Judge(ctx) {
                if (shouldStop() || !ctx.qcDone || ctx.judgeDone || ctx.receiveDone) return;
                setOrderRowsState(ctx, 'WAVE2_JUDGE', '⚖️ Pha 2: Judging...');
                const targetId = ctx.asn || ctx.tracking;

                const rScanJ = await wmsPipelineFetch('/api/apps/process/returninbound/judge/scan_sheet_id', {
                    method: 'POST',
                    body: { sheet_id: ctx.tracking, pageno: 1, count: 1000 },
                    csrf,
                    whCode: selectedWh,
                    phase: 'JUDGE'
                });
                if (rScanJ.error && rScanJ.error.tier === AFD_ERROR_TIER.AUTH_EXPIRED) {
                    authPaused = true;
                    setOrderRowsState(ctx, 'AUTH_PAUSED', rScanJ.error.userSummary, rScanJ.error);
                    return;
                }

                let isAllJudged = false;
                const rAllJ = await wmsPipelineFetch(`/api/apps/process/returninbound/judge/check_is_all_judged?inbound_id=${encodeURIComponent(targetId)}`, {
                    method: 'GET', whCode: selectedWh, phase: 'JUDGE'
                });
                if (rAllJ.ok && rAllJ.data?.data && (rAllJ.data.data.is_all_judged === true || rAllJ.data.data === true)) {
                    isAllJudged = true;
                }

                // Tải judgeMap lưu qcItemNo & actual_sku_id_and_qty_list cho Pha 3 Receive
                const registerJItem = (jIt) => {
                    if (!jIt || typeof jIt !== 'object') return;
                    const jSku = cleanCodeStr(jIt.sku_id || jIt.sku);
                    const jNo = cleanCodeStr(jIt.qc_item_no || jIt.item_no);
                    const actList = Array.isArray(jIt.actual_sku_id_and_qty_list) ? jIt.actual_sku_id_and_qty_list : [];
                    if (jSku && jNo) {
                        ctx.judgeMap[jSku.toUpperCase()] = { judgeSkuId: jSku, qcItemNo: jNo, actualList: actList, isJudged: jIt.is_judged };
                        if (Array.isArray(jIt.outbound_sku_id_list)) {
                            jIt.outbound_sku_id_list.forEach(outS => {
                                const k = cleanCodeStr(outS).toUpperCase();
                                if (k && !ctx.judgeMap[k]) {
                                    ctx.judgeMap[k] = { judgeSkuId: jSku, qcItemNo: jNo, actualList: actList, isJudged: jIt.is_judged };
                                }
                            });
                        }
                    }
                };

                const rJWork = await wmsPipelineFetch(`/api/apps/process/returninbound/judge/get_working_list?inbound_id=${encodeURIComponent(targetId)}&pageno=1&count=100`, {
                    method: 'GET', whCode: selectedWh, phase: 'JUDGE'
                });
                if (rJWork.ok && Array.isArray(rJWork.data?.data?.list)) {
                    rJWork.data.data.list.forEach(registerJItem);
                }

                if (!isAllJudged) {
                    for (const item of ctx.items) {
                        if (shouldStop()) return;
                        const normSku = item.sku.trim().toUpperCase();
                        let jInfo = ctx.judgeMap[normSku] || null;
                        if (jInfo && jInfo.isJudged === 1) continue;

                        if (!jInfo || !jInfo.qcItemNo) {
                            await wmsPipelineFetch('/api/apps/process/returninbound/judge/scan_sku_id', {
                                method: 'POST',
                                body: { inbound_id: targetId, sku_id: item.sku },
                                csrf,
                                whCode: selectedWh,
                                phase: 'JUDGE'
                            });
                            const rChk = await wmsPipelineFetch(
                                `/api/apps/process/returninbound/judge/search_sku_checked_list?inbound_id=${encodeURIComponent(targetId)}&sku_id=${encodeURIComponent(item.sku)}&qc_item_no=&pageno=1&count=1000`,
                                { method: 'GET', whCode: selectedWh, phase: 'JUDGE' }
                            );
                            if (rChk.ok && Array.isArray(rChk.data?.data?.list)) {
                                rChk.data.data.list.forEach(registerJItem);
                                jInfo = ctx.judgeMap[normSku] || (rChk.data.data.list[0] ? {
                                    judgeSkuId: cleanCodeStr(rChk.data.data.list[0].sku_id || item.sku),
                                    qcItemNo: cleanCodeStr(rChk.data.data.list[0].qc_item_no || rChk.data.data.list[0].item_no),
                                    actualList: rChk.data.data.list[0].actual_sku_id_and_qty_list || []
                                } : null);
                            }
                        }

                        const judgeSkuId = (jInfo && jInfo.judgeSkuId) || item.sku;
                        const qcItemNo = (jInfo && jInfo.qcItemNo) || '';
                        const judgeRemark = String(item.remark !== undefined ? item.remark : (bData.remark || '')).trim();

                        const postJudge = (followUp, isShortage) => wmsPipelineFetch('/api/apps/process/returninbound/judge/next_item_judge', {
                            method: 'POST',
                            body: {
                                pageno: 1,
                                count: 1000,
                                inbound_id: targetId,
                                sku_id: judgeSkuId,
                                qc_item_no: qcItemNo,
                                is_skip_judge_result: true,
                                claim_images: [],
                                dispute_reason_code: null,
                                need_3pl_claim: 0,
                                suggest_follow_up: followUp,
                                follow_up: followUp,
                                follow_up_remark: judgeRemark,
                                is_shortage: isShortage,
                                judge_result: 0,
                                is_fast_flow: 0
                            },
                            csrf,
                            whCode: selectedWh,
                            phase: 'JUDGE'
                        });

                        let rNext = await postJudge(4, 0);
                        if (!rNext.ok && String(rNext.data?.message || '').toLowerCase().includes('shortagereturn')) {
                            rNext = await postJudge(1, 1);
                        }
                        if (rNext.error && rNext.error.tier === AFD_ERROR_TIER.AUTH_EXPIRED) {
                            authPaused = true;
                            setOrderRowsState(ctx, 'AUTH_PAUSED', rNext.error.userSummary, rNext.error);
                            return;
                        }
                        if (!rNext.ok) {
                            const msg = String(rNext.data?.message || '');
                            const mLow = msg.toLowerCase();
                            if (!mLow.includes('already') && !mLow.includes('done') && !mLow.includes('all judged') && !mLow.includes('not ongoing')) {
                                const err = rNext.error || classifyWmsError('JUDGE', { retcode: rNext.data?.retcode, httpStatus: rNext.httpStatus, message: `Judge SKU ${item.sku}: ${msg}` });
                                ctx.failedPhase = 'JUDGE';
                                const st = err.tier === AFD_ERROR_TIER.TIER1_TRANSIENT ? 'RETRY_QUEUED' : 'FAILED_HARD';
                                setOrderRowsState(ctx, st, err.userSummary, err);
                                return;
                            }
                        }
                    }

                    const rConf = await wmsPipelineFetch('/api/apps/process/returninbound/judge/confirm_judge', {
                        method: 'POST',
                        body: { inbound_id: targetId },
                        csrf,
                        whCode: selectedWh,
                        phase: 'JUDGE'
                    });
                    if (rConf.error && rConf.error.tier === AFD_ERROR_TIER.AUTH_EXPIRED) {
                        authPaused = true;
                        setOrderRowsState(ctx, 'AUTH_PAUSED', rConf.error.userSummary, rConf.error);
                        return;
                    }
                    if (!rConf.ok && rConf.error && rConf.error.tier === AFD_ERROR_TIER.TIER1_TRANSIENT) {
                        ctx.failedPhase = 'JUDGE';
                        setOrderRowsState(ctx, 'RETRY_QUEUED', rConf.error.userSummary, rConf.error);
                        return;
                    }
                }

                ctx.judgeDone = true;
                setOrderRowsState(ctx, 'JUDGE_DONE', '⚖️ Xong Pha 2 (Judge)');
            }

            async function runWave3Receive(ctx, targetBox, isFallbackWave = false) {
                if (shouldStop() || !ctx.qcDone || !ctx.judgeDone || ctx.receiveDone) return;
                setOrderRowsState(ctx, 'WAVE3_RECEIVE', isFallbackWave ? `📦 Đẩy Box phụ [${targetBox}]...` : `📦 Pha 3: Vào Box [${targetBox}]...`);
                const targetId = ctx.asn || ctx.tracking;

                // 1 lượt nhanh select_receiving_asn (+ fallback scan_sheet_id 1 lần).
                // Nếu WMS chưa kịp tạo receiveTask (-3071009) -> trả TIER1_TRANSIENT để Pass 2 Auto-Retry!
                let rSel = await wmsPipelineFetch('/api/apps/process/returninbound/receiving/select_receiving_asn', {
                    method: 'POST',
                    body: { inbound_id: targetId },
                    csrf,
                    whCode: selectedWh,
                    deviceId: targetBox,
                    phase: 'RECEIVE'
                });
                if (rSel.error && rSel.error.tier === AFD_ERROR_TIER.AUTH_EXPIRED) {
                    authPaused = true;
                    setOrderRowsState(ctx, 'AUTH_PAUSED', rSel.error.userSummary, rSel.error);
                    return;
                }
                if (!rSel.ok) {
                    if (await checkAllOrderSkusReceivedOnWms(targetId, ctx.items, targetBox)) {
                        ctx.receiveDone = true;
                        setOrderRowsState(ctx, isFallbackWave ? 'DONE_FALLBACK' : 'DONE_PRIMARY', `✅ Đã vào Box [${targetBox}]`, null, targetBox);
                        return;
                    }
                    await wmsPipelineFetch('/api/apps/process/returninbound/receiving/scan_sheet_id', {
                        method: 'POST',
                        body: { sheet_id: ctx.tracking },
                        csrf,
                        whCode: selectedWh,
                        deviceId: targetBox,
                        phase: 'RECEIVE'
                    });
                    rSel = await wmsPipelineFetch('/api/apps/process/returninbound/receiving/select_receiving_asn', {
                        method: 'POST',
                        body: { inbound_id: targetId },
                        csrf,
                        whCode: selectedWh,
                        deviceId: targetBox,
                        phase: 'RECEIVE'
                    });
                    if (!rSel.ok) {
                        const err = rSel.error || classifyWmsError('RECEIVE', {
                            retcode: rSel.data?.retcode,
                            httpStatus: rSel.httpStatus,
                            message: rSel.data?.message || 'Lỗi kích hoạt nhận hàng'
                        });
                        ctx.failedPhase = 'RECEIVE';
                        const st = err.tier === AFD_ERROR_TIER.TIER1_TRANSIENT ? 'RETRY_QUEUED'
                            : (err.tier === AFD_ERROR_TIER.TIER2_BOX_CONSTRAINT ? 'DEFERRED_BOX' : 'FAILED_HARD');
                        setOrderRowsState(ctx, st, err.userSummary, err);
                        return;
                    }
                }

                for (const item of ctx.items) {
                    if (shouldStop()) return;
                    const normSku = item.sku.trim().toUpperCase();
                    if (ctx.receivedSkus.has(normSku)) continue;
                    if (item.receiveQty <= 0) continue;

                    let receiveItemNo = '';
                    let receiveSkuId = item.sku;

                    const rScanRcv = await wmsPipelineFetch('/api/apps/process/returninbound/receiving/scan_sku_id', {
                        method: 'POST',
                        body: { device_id: targetBox, inbound_id: targetId, sku_id: item.sku },
                        csrf,
                        whCode: selectedWh,
                        deviceId: targetBox,
                        phase: 'RECEIVE'
                    });
                    if (rScanRcv.ok && rScanRcv.data?.data) {
                        const dS = rScanRcv.data.data;
                        const firstS = dS.list?.[0] || {};
                        receiveItemNo = dS.item_no || dS.qc_item_no || firstS.item_no || firstS.qc_item_no || '';
                    }

                    if (!receiveItemNo) {
                        const rToRcv = await wmsPipelineFetch(
                            `/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id=${encodeURIComponent(targetId)}&sku_id=${encodeURIComponent(item.sku)}&qc_item_no=`,
                            { method: 'GET', whCode: selectedWh, deviceId: targetBox, phase: 'RECEIVE' }
                        );
                        if (rToRcv.ok && rToRcv.data?.data?.list?.length > 0) {
                            const fRcv = rToRcv.data.data.list[0];
                            receiveItemNo = fRcv.item_no || fRcv.qc_item_no || '';
                            receiveSkuId = fRcv.sku_id || receiveSkuId;
                        }
                    }

                    const jInfo = ctx.judgeMap[normSku] || null;
                    if (!receiveItemNo && jInfo && jInfo.qcItemNo) {
                        receiveItemNo = jInfo.qcItemNo;
                    }

                    const postSave = (skuToSave, qtyToSave) => wmsPipelineFetch('/api/apps/process/returninbound/receiving/save_received_item', {
                        method: 'POST',
                        body: {
                            device_id: targetBox,
                            inbound_id: targetId,
                            item_no: receiveItemNo,
                            sku_id: skuToSave,
                            qty: qtyToSave,
                            uid_list: []
                        },
                        csrf,
                        whCode: selectedWh,
                        deviceId: targetBox,
                        phase: 'RECEIVE'
                    });

                    let rSave = await postSave(receiveSkuId, item.receiveQty);
                    if (rSave.error && rSave.error.tier === AFD_ERROR_TIER.AUTH_EXPIRED) {
                        authPaused = true;
                        setOrderRowsState(ctx, 'AUTH_PAUSED', rSave.error.userSummary, rSave.error);
                        return;
                    }

                    // SKU Mapping fallback (đã sửa bug giữ lỗi nếu 1 SKU quy đổi thất bại)
                    if (!rSave.ok && jInfo && Array.isArray(jInfo.actualList) && jInfo.actualList.length > 0) {
                        let allMappedOk = true;
                        let lastFail = rSave;
                        for (const entry of jInfo.actualList) {
                            const sEnt = String(entry || '').trim();
                            const idxP = sEnt.lastIndexOf('(');
                            const actSku = idxP > 0 ? sEnt.slice(0, idxP).trim() : sEnt;
                            let actQty = item.receiveQty;
                            if (idxP > 0 && sEnt.endsWith(')')) {
                                const qParsed = parseInt(sEnt.slice(idxP + 1, -1), 10);
                                if (!isNaN(qParsed) && qParsed > 0) actQty = qParsed;
                            }
                            if (actSku) {
                                const rTry = await postSave(actSku, actQty);
                                if (!rTry.ok) {
                                    allMappedOk = false;
                                    lastFail = rTry;
                                }
                            }
                        }
                        if (allMappedOk) rSave = { ok: true, httpStatus: 200, data: { retcode: 0, message: 'success' }, error: null };
                        else rSave = lastFail;
                    }

                    const msg = String(rSave.data?.message || '');
                    const mLow = msg.toLowerCase();
                    const isOkOrAlready = rSave.ok
                        || mLow.includes('already')
                        || mLow.includes('over receivable qty')
                        || mLow.includes('has been received')
                        || (await checkSkuAlreadyReceivedOnWms(targetId, item.sku, targetBox));

                    if (isOkOrAlready) {
                        ctx.receivedSkus.add(normSku);
                    } else {
                        const err = rSave.error || classifyWmsError('RECEIVE', {
                            retcode: rSave.data?.retcode,
                            httpStatus: rSave.httpStatus,
                            message: `SKU ${item.sku}: ${msg}`
                        });
                        ctx.failedPhase = 'RECEIVE';
                        const st = err.tier === AFD_ERROR_TIER.TIER1_TRANSIENT ? 'RETRY_QUEUED'
                            : (err.tier === AFD_ERROR_TIER.TIER2_BOX_CONSTRAINT ? 'DEFERRED_BOX' : 'FAILED_HARD');
                        setOrderRowsState(ctx, st, err.userSummary, err);
                        return;
                    }
                }

                ctx.receiveDone = true;
                const finalState = isFallbackWave ? 'DONE_FALLBACK' : 'DONE_PRIMARY';
                const finalLabel = isFallbackWave ? `📦 Vào Box phụ [${targetBox}]` : `✅ Đã vào Box [${targetBox}]`;
                setOrderRowsState(ctx, finalState, finalLabel, null, targetBox);
            }

            // ── THỰC THI WAVE 1 -> WAVE 2 -> WAVE 3a ──────────────────────────
            const w1Targets = contexts.filter(c => !c.qcDone && !c.receiveDone);
            if (w1Targets.length > 0 && !shouldStop()) {
                logMsg(`━━━ [Lô ${batchNum}] Pha 1/3: QC (${w1Targets.length} đơn | ${cfg.qcWorkers} luồng) ━━━`);
                updateProgress(`Pha 1/3: QC`, 0, w1Targets.length);
                await runConcurrentPool(w1Targets, cfg.qcWorkers, shouldStop, runWave1Qc, (d, t) => updateProgress('Pha 1/3: QC', d, t));
            }

            const w2Targets = contexts.filter(c => c.qcDone && !c.judgeDone && !c.receiveDone && c.state !== 'FAILED_HARD' && c.state !== 'AUTH_PAUSED' && c.state !== 'RETRY_QUEUED');
            if (w2Targets.length > 0 && !shouldStop()) {
                logMsg(`━━━ [Lô ${batchNum}] Pha 2/3: Judging (${w2Targets.length} đơn | ${cfg.judgeWorkers} luồng) ━━━`);
                updateProgress(`Pha 2/3: Judging`, 0, w2Targets.length);
                await runConcurrentPool(w2Targets, cfg.judgeWorkers, shouldStop, runWave2Judge, (d, t) => updateProgress('Pha 2/3: Judging', d, t));
            }

            // Nếu lô ít đơn (< 5) trên WMS thật, chờ nhẹ 700ms để WMS sinh receiveTask; lô lớn tự đủ thời gian!
            const isLocalMock = (location.hostname === '127.0.0.1' || location.hostname === 'localhost') && !document.cookie.includes('wms_user_skey');
            if (w2Targets.length > 0 && w2Targets.length < 5 && !isLocalMock && !shouldStop()) {
                await sleepCancelable(700);
            }

            const w3Targets = contexts.filter(c => c.qcDone && c.judgeDone && !c.receiveDone && c.state !== 'FAILED_HARD' && c.state !== 'AUTH_PAUSED' && c.state !== 'RETRY_QUEUED');
            if (w3Targets.length > 0 && !shouldStop()) {
                logMsg(`━━━ [Lô ${batchNum}] Pha 3/3: Receive vào Box [${primaryBoxId}] (${w3Targets.length} đơn | ${cfg.receiveWorkers} luồng) ━━━`);
                updateProgress(`Pha 3/3: Vào Box [${primaryBoxId}]`, 0, w3Targets.length);
                await runConcurrentPool(w3Targets, cfg.receiveWorkers, shouldStop, (c) => runWave3Receive(c, primaryBoxId, false), (d, t) => updateProgress(`Pha 3/3: Box ${primaryBoxId}`, d, t));
            }

            // ── PASS 2..N: AUTO-RETRY CHO ĐƠN LỖI TẦNG 1 (TRANSIENT) ──────────
            for (let round = 1; round <= cfg.maxRetries; round++) {
                if (shouldStop()) break;
                const retryList = contexts.filter(c => c.state === 'RETRY_QUEUED');
                if (retryList.length === 0) break;

                const waitMs = isLocalMock ? 250 : (1200 * round);
                logMsg(`🔄 [Lô ${batchNum} - AUTO-RETRY Lượt ${round}/${cfg.maxRetries}] Thử lại ${retryList.length} đơn lỗi tạm thời sau ${(waitMs / 1000).toFixed(1)}s...`, 'warn');
                updateProgress(`🔄 Auto-Retry lượt ${round}`, 0, retryList.length);
                await sleepCancelable(waitMs);
                if (shouldStop()) break;

                retryList.forEach(c => { c.retryCount = round; });
                const rQc = retryList.filter(c => !c.qcDone);
                if (rQc.length > 0 && !shouldStop()) await runConcurrentPool(rQc, Math.min(3, cfg.qcWorkers), shouldStop, runWave1Qc);

                const rJudge = retryList.filter(c => c.qcDone && !c.judgeDone && c.state !== 'FAILED_HARD' && c.state !== 'AUTH_PAUSED' && c.state !== 'RETRY_QUEUED');
                if (rJudge.length > 0 && !shouldStop()) await runConcurrentPool(rJudge, Math.min(3, cfg.judgeWorkers), shouldStop, runWave2Judge);

                const rRcv = retryList.filter(c => c.qcDone && c.judgeDone && !c.receiveDone && c.state !== 'FAILED_HARD' && c.state !== 'AUTH_PAUSED' && c.state !== 'DEFERRED_BOX');
                if (rRcv.length > 0 && !shouldStop()) {
                    await runConcurrentPool(rRcv, Math.min(2, cfg.receiveWorkers), shouldStop, (c) => runWave3Receive(c, primaryBoxId, false), (d, t) => updateProgress(`🔄 Retry lượt ${round}`, d, t));
                }
            }

            contexts.forEach(c => {
                if (c.state === 'RETRY_QUEUED') {
                    const err = c.lastError || classifyWmsError('RECEIVE', { message: 'Hết lượt thử lại' });
                    setOrderRowsState(c, 'FAILED_HARD', `🔴 Hết lượt retry: ${err.message.slice(0, 50)}`, err);
                }
            });

            // ── WAVE 3b: SUB-WAVE BOX PHỤ CHO NHÓM SIMILAR SKU ───────────────
            const deferredList = contexts.filter(c => c.state === 'DEFERRED_BOX' && c.qcDone && c.judgeDone);
            if (deferredList.length > 0 && fallbackBoxId && !shouldStop()) {
                logMsg(`📦 [Lô ${batchNum} - PHA 3b BOX PHỤ] Chuyển ${deferredList.length} đơn Similar SKU sang Box phụ [${fallbackBoxId}]...`, 'warn');
                await wmsPipelineFetch('/api/apps/process/returninbound/receiving/scan_device_id', {
                    method: 'POST',
                    body: { device_id: fallbackBoxId },
                    csrf,
                    whCode: selectedWh,
                    deviceId: fallbackBoxId,
                    phase: 'RECEIVE'
                });
                updateProgress(`📦 Pha 3b: Box phụ [${fallbackBoxId}]`, 0, deferredList.length);
                await runConcurrentPool(deferredList, Math.min(2, cfg.receiveWorkers), shouldStop, (c) => runWave3Receive(c, fallbackBoxId, true), (d, t) => updateProgress(`📦 Box phụ ${fallbackBoxId}`, d, t));
            }

            // ── TỔNG KẾT & GHI LỊCH SỬ HÀNG LOẠT (1 REQUEST DUY NHẤT) ─────────
            const summary = {
                batchNum,
                whCode: selectedWh,
                primaryBoxId,
                fallbackBoxId,
                totalOrders: contexts.length,
                donePrimary: [],
                doneFallback: [],
                deferredBox: [],
                failedHard: [],
                elapsedSec: ((Date.now() - startedAt) / 1000).toFixed(1),
                authPaused,
                stoppedByUser: Boolean(bData.isStopped)
            };

            const bulkHistoryRecords = [];
            contexts.forEach(c => {
                const err = c.lastError;
                const entry = {
                    tracking: c.tracking,
                    asn: c.asn,
                    actualBoxId: c.actualBoxId,
                    state: c.state,
                    errorTier: err ? err.tier : '',
                    errorCode: err ? err.code : '',
                    message: err ? err.message : '',
                    userSummary: err ? err.userSummary : '',
                    physicalAction: err ? err.physicalAction : ''
                };
                if (c.state === 'DONE_PRIMARY') summary.donePrimary.push(entry);
                else if (c.state === 'DONE_FALLBACK') summary.doneFallback.push(entry);
                else if (c.state === 'DEFERRED_BOX') summary.deferredBox.push(entry);
                else summary.failedHard.push(entry);

                const isDone = c.state === 'DONE_PRIMARY' || c.state === 'DONE_FALLBACK';
                bulkHistoryRecords.push({
                    tracking: c.tracking,
                    wh_code: selectedWh,
                    box_id: c.actualBoxId || primaryBoxId,
                    actual_box_id: c.actualBoxId || '',
                    items: c.items.map(r => ({
                        sku: r.sku,
                        sku_name: r.sku_name || '',
                        asn: c.asn || '',
                        return_qty: Number(r.returnQty) || 1,
                        receive_qty: Number(r.receiveQty) || 1
                    })),
                    is_done: isDone,
                    check_status: c.items[0]?.checkStatus || 'Đủ ✓',
                    wms_status: c.items[0]?.wmsResult || '',
                    error_tier: isDone ? '' : (err ? err.tier : ''),
                    failed_stage: isDone ? '' : c.failedPhase,
                    error_detail: isDone ? '' : (err ? err.message : ''),
                    retry_count: c.retryCount
                });
            });

            bData.lastRunSummary = summary;
            bData.progress = {
                visible: true,
                pct: 100,
                label: `🏁 Hoàn tất (${summary.elapsedSec}s): ✅ ${summary.donePrimary.length} | 📦 phụ: ${summary.doneFallback.length} | 🟠 chờ Box: ${summary.deferredBox.length} | 🔴 lỗi: ${summary.failedHard.length}`
            };

            if (typeof window.__afdSyncBatchBulkToHistory === 'function') {
                await window.__afdSyncBatchBulkToHistory(bData, bulkHistoryRecords);
            }

            logMsg(`🏁 [KẾT THÚC Lô ${batchNum} - ${summary.elapsedSec}s] ✅ Box chính [${primaryBoxId}]: ${summary.donePrimary.length} | 📦 Box phụ: ${summary.doneFallback.length} | 🟠 Chờ Box: ${summary.deferredBox.length} | 🔴 Lỗi: ${summary.failedHard.length}`, 'ok');

            const hasProblems = summary.failedHard.length > 0 || summary.deferredBox.length > 0;
            const hasFallback = summary.doneFallback.length > 0;
            if (batchNum === activeBatch) {
                if (hasProblems || hasFallback) playPhysicalAlertSound();
                else playSuccessDing();
                if (typeof window.__afdOpenBatchSummaryModal === 'function') {
                    window.__afdOpenBatchSummaryModal(bData);
                }
            } else {
                // Focus-Safe: Người dùng đang quét ở Lô khác -> KHÔNG cướp focus, chỉ nháy badge & toast!
                bData.hasUnreadResult = true;
                afdToast(
                    `Lô ${batchNum} xong trong ${summary.elapsedSec}s! ✅ ${summary.donePrimary.length} OK` +
                    (hasFallback ? ` | 📦 ${summary.doneFallback.length} Box phụ` : '') +
                    (hasProblems ? ` | ⚠️ ${summary.failedHard.length + summary.deferredBox.length} lỗi (bấm vào Lô ${batchNum} để xem)` : ''),
                    hasProblems ? 'warn' : 'ok',
                    `Hoàn tất Lô ${batchNum}`,
                    7000
                );
            }
        } finally {
            bData.isRunning = false;
            jsWarehouseCoordinator.releaseBatch(batchNum);
            isWmsRunning = jsWarehouseCoordinator.hasRunning();
            scheduleRender(true);
            updateBatchPillsUI();
            syncActiveBatchControls();
        }
    }
    window.__afdRunBatchWms = runBatchWms;

    if (qcBtnStart) {
        qcBtnStart.addEventListener('click', () => runBatchWms(getCurrentBatch(), {}));
    }

    if (qcBtnStop) {
        qcBtnStop.addEventListener('click', () => {
            const b = getCurrentBatch();
            if (b.isQueued) {
                jsWarehouseCoordinator.releaseBatch(b.batchNum);
                b.isQueued = false;
                b.progress = { visible: false, pct: 0, label: 'Đã hủy hàng đợi' };
                syncActiveBatchControls();
                updateBatchPillsUI();
                logMsg(`⏹️ [Lô ${b.batchNum}] Đã hủy xếp hàng đợi.`, 'warn');
                afdToast(`Đã hủy xếp hàng đợi Lô ${b.batchNum}.`, 'info', 'Đã hủy');
                return;
            }
            if (b.isRunning) {
                b.isStopped = true;
                logMsg(`⏳ [Lô ${b.batchNum}] Đang dừng Lô ${b.batchNum} sau các yêu cầu đang gửi...`, 'warn');
                afdToast(`Đang gửi lệnh dừng riêng Lô ${b.batchNum}...`, 'warn', 'Đang dừng');
            }
        });
    }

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


