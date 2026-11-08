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

        // 2. Kiểm tra qua get_working_list của Box thiết bị (Chuẩn Desktop App is_item_already_received)
        const devId = (boxId || (typeof qcBoxId !== 'undefined' && qcBoxId ? qcBoxId.value : '')).trim().toUpperCase();
        if (devId) {
            try {
                const rBox = await fetch(`/api/apps/process/returninbound/receiving/get_working_list?device_id=${encodeURIComponent(devId)}&pageno=1&count=1000`);
                const dBox = await rBox.json();
                if (dBox && dBox.retcode === 0 && Array.isArray(dBox.data?.list)) {
                    for (const it of dBox.data.list) {
                        const itInbound = cleanCodeStr(it.inbound_id || '').toUpperCase();
                        const itSku = cleanCodeStr(it.sku_id || it.sku || '').toUpperCase();
                        const itActual = String(it.actual_sku_id_and_qty_list || '').toUpperCase();

                        if (normInbound && itInbound === normInbound) {
                            if (!normSku || itSku === normSku || itActual.includes(normSku)) return true;
                        }
                        if (!normInbound && normSku) {
                            if (itSku === normSku || itActual.includes(normSku)) return true;
                        }
                    }
                }
            } catch (e) {}
        }

        return false;
    }

    let isWmsRunning = false;
    let stopWmsFlag = false;

    if (qcBtnStart) qcBtnStart.addEventListener('click', async () => {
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
        window.__afdWmsRunning = true;
        stopWmsFlag = false;
        if (typeof bData !== "undefined" && bData) bData.isRunning = true;
        if (typeof updateBatchPillsUI === "function") updateBatchPillsUI();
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

            bData.currentTracking = tracking;
            items.forEach(it => { it.wmsResult = '⏳ Đang tra cứu WMS...'; });
            renderQcTable(tracking);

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
                    const ordResolved = await resolveOrderInfo(tracking, fallbackAsn);
                    asn = ordResolved.asn || '';
                    if (!qcTaskId && ordResolved.qcTaskId) qcTaskId = ordResolved.qcTaskId;

                    // Nếu đơn đang nằm ở cổng Arriving (chưa Arrive) -> Tự động thực hiện Arrive ngay lập tức!
                    if (!asn && ordResolved.notArrivedYet && ordResolved.unarrivedAsn) {
                        const arrAsn = ordResolved.unarrivedAsn;
                        const arrChan = ordResolved.returnChannelId || '50021';
                        logMsg(`  ⚡ [AUTO ARRIVE] Đơn ${tracking} chưa Arrive (ASN: ${arrAsn}) -> Đang tự động Arrive trên WMS...`, 'warn');
                        items.forEach(it => { it.wmsResult = '⚡ 0. Tự động Arrive...'; });
                        renderQcTable();
                        try {
                            const rAutoArr = await fetch('/api/apps/process/returninbound/arrival/create_accept_reject_arrival', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                body: JSON.stringify({
                                    dock_no_list: [],
                                    arrival_remark: '',
                                    license_plate_num_list: [],
                                    transporter_name_list: [],
                                    is_group: 0,
                                    asn_list: [{
                                        asn_id: arrAsn,
                                        arrival_action: 1,
                                        suggest_follow_up: null,
                                        follow_up: null,
                                        parcel_quality: 0,
                                        is_support_fast_process: 0,
                                        qc_decision_type: null
                                    }],
                                    arriving_handover_form: 0,
                                    return_channel_id: arrChan
                                })
                            });
                            const dAutoArr = await rAutoArr.json();
                            if (dAutoArr && dAutoArr.retcode === 0) {
                                asn = arrAsn;
                                logMsg(`  ✅ [AUTO ARRIVE] Đã Arrive thành công đơn ${tracking} -> ASN ${asn}! Chờ WMS khởi tạo QC Task...`, 'ok');
                                await new Promise(r => setTimeout(r, 1000));
                                qcTaskId = await fetchQcTaskId(asn, 3);
                            } else {
                                logMsg(`  ❌ [AUTO ARRIVE FAIL] Không thể tự động Arrive đơn ${tracking}: ${dAutoArr?.message || 'WMS reject'}`, 'err');
                            }
                        } catch (eArr) {
                            logMsg(`  ❌ [AUTO ARRIVE ERROR] ${eArr.message}`, 'err');
                        }
                    }
                }

                if (!asn) {
                    // Kiểm tra xem đơn này đã hoàn tất trong Box từ trước chưa (giống Desktop App wms_api_client.py:1033-1037)
                    const firstSku = items[0]?.sku || '';
                    if (firstSku && await checkSkuAlreadyReceivedOnWms('', firstSku, boxId)) {
                        logMsg(`  [RECEIVE OK] ✅ Đơn ${tracking} (${firstSku}) đã nằm trong Box [${boxId}] (Đã hoàn tất trên WMS)!`, 'ok');
                        items.forEach(it => { it.wmsResult = '✅ Đã vào Box'; it.checkStatus = '✅ Đã vào Box'; });
                        renderQcTable();
                        continue;
                    }

                    logMsg(`  ❌ [LỖI ASN] Không tìm thấy mã ASN trên WMS cho đơn ${tracking}! Bỏ qua.`, 'err');
                    items.forEach(it => { it.wmsResult = '❌ Lỗi: Không tìm thấy ASN'; });
                    renderQcTable();
                    continue;
                }

                items.forEach(it => { it.asn = asn; });
                logMsg(`  → Mã Return ASN: ${asn}`);

                // Tự động kiểm tra và chuyển kho nếu ASN hoặc tracking thuộc kho khác (giống Desktop App wms_api_client.py:1023-1030)
                let currentWh = (getWarehouseCode() || 'VNDL').toUpperCase();
                const chkWh = `${asn} ${tracking}`.toUpperCase();
                let orderWh = '';
                if (chkWh.includes('RIVNDB') || chkWh.includes('VNDB')) orderWh = 'VNDB';
                else if (chkWh.includes('RIVNDL') || chkWh.includes('VNDL')) orderWh = 'VNDL';

                if (orderWh && orderWh !== currentWh) {
                    logMsg(`  [ĐỔI KHO] Đơn ${tracking} (ASN: ${asn}) thuộc kho [${orderWh}] -> Tự động chuyển phiên WMS sang [${orderWh}]...`, 'warn');
                    await switchWarehouse(orderWh);
                    currentWh = orderWh;
                }

                // Kiểm tra trước: Nếu toàn bộ đơn/SKU đã nằm trọn vẹn trong Box trên WMS thì xác nhận Hoàn tất luôn (giống Desktop App wms_api_client.py:1040-1042)
                if (await checkSkuAlreadyReceivedOnWms(asn, '', boxId)) {
                    logMsg(`  [RECEIVE OK] ✅ Đơn ${asn} (${tracking}) đã hoàn tất nhận hàng trong Box [${boxId}]! Bỏ qua, sang đơn kế tiếp.`, 'ok');
                    items.forEach(it => { it.wmsResult = '✅ Đã vào Box'; it.checkStatus = '✅ Đã vào Box'; });
                    renderQcTable();
                    continue;
                }

                if (!qcTaskId && asn) {
                    qcTaskId = await fetchQcTaskId(asn);
                }
                // Nếu có sẵn ASN (ví dụ từ file Excel In-Transit) nhưng chưa có qcTaskId, kiểm tra xem đơn đã được Arrive chưa
                if (!qcTaskId && asn) {
                    try {
                        const detArrCheck = await detectOrderWarehouseArriving(tracking, currentWh);
                        if (detArrCheck && detArrCheck.asnId) {
                            logMsg(`  ⚡ [AUTO ARRIVE] Đơn ${tracking} (ASN: ${detArrCheck.asnId}) đang chờ ở cổng Arriving -> Tự động Arrive...`, 'warn');
                            if (detArrCheck.wh && detArrCheck.wh !== currentWh) {
                                await switchWarehouse(detArrCheck.wh);
                                currentWh = detArrCheck.wh;
                            }
                            const rArr2 = await fetch('/api/apps/process/returninbound/arrival/create_accept_reject_arrival', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                body: JSON.stringify({
                                    dock_no_list: [],
                                    arrival_remark: '',
                                    license_plate_num_list: [],
                                    transporter_name_list: [],
                                    is_group: 0,
                                    asn_list: [{
                                        asn_id: detArrCheck.asnId,
                                        arrival_action: 1,
                                        suggest_follow_up: null,
                                        follow_up: null,
                                        parcel_quality: 0,
                                        is_support_fast_process: 0,
                                        qc_decision_type: null
                                    }],
                                    arriving_handover_form: 0,
                                    return_channel_id: detArrCheck.channelId || '50021'
                                })
                            });
                            const dArr2 = await rArr2.json();
                            if (dArr2 && dArr2.retcode === 0) {
                                asn = detArrCheck.asnId;
                                logMsg(`  ✅ [AUTO ARRIVE] Đã Arrive thành công ${tracking} (${asn})!`, 'ok');
                                await new Promise(r => setTimeout(r, 1000));
                                qcTaskId = await fetchQcTaskId(asn, 3);
                            }
                        }
                    } catch (eArr2) {}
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
                                    if (dSkuInfo.data.production_date && dSkuInfo.data.expiration_date) {
                                        prodDate = dSkuInfo.data.production_date;
                                        expDate = dSkuInfo.data.expiration_date;
                                        lifeDays = Math.round((expDate - prodDate) / 86400) || 0;
                                    }
                                }
                            } catch (e) {}

                            // Quy chuẩn 100% giống Desktop App (wms_api_client.py:760-763):
                            // Mặc định luôn gửi null cho ngày sx/hsd và lifecycle = 0 để WMS không bao giờ báo lỗi GRPC Lifecycle
                            prodDate = null;
                            expDate = null;
                            lifeDays = 0;

                            async function sendQcBatchPayload(pDate, eDate, lDays) {
                                return await fetch('/api/apps/process/returninbound/riqc/save_qc_batch', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                    body: JSON.stringify({
                                        task_id: qcTaskId,
                                        sku_id: item.sku,
                                        batch_qty: item.receiveQty,
                                        sku_quality: 0,
                                        production_date: pDate,
                                        expiration_date: eDate,
                                        lifecycle: lDays,
                                        remark: '',
                                        return_qc_images: [],
                                        return_qc_videos: [],
                                        return_qc_check_list: [],
                                        return_reason: 0,
                                        uid: ''
                                    })
                                });
                            }

                            let rQc = await sendQcBatchPayload(prodDate, expDate, lifeDays);
                            let dQc = await rQc.json();

                            // Tự động retry với lifecycle = 0 nếu WMS báo lỗi GRPC Lifecycle
                            if (dQc.retcode !== 0 && String(dQc.message || '').includes('Lifecycle')) {
                                logMsg(`  ⚠️ [QC RETRY] WMS báo lỗi Lifecycle -> Tự động chuyển lifecycle=0 (chuẩn Desktop App)...`, 'warn');
                                rQc = await sendQcBatchPayload(null, null, 0);
                                dQc = await rQc.json();
                            }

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
                        let rComp = await fetch('/api/apps/process/returninbound/riqc/complete_qc_task', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                            body: JSON.stringify({ task_id: qcTaskId, return_reason: 0 })
                        });
                        let dComp = await rComp.json();

                        // Nếu WMS phản hồi -3042000 (đang bận ghi dữ liệu), đợi 1s và gọi lại (chuẩn Desktop App wms_api_client.py:1068-1070)
                        if (dComp && dComp.retcode === -3042000) {
                            logMsg('  ⏳ [QC RETRY] WMS đang xử lý dữ liệu (-3042000), thử lại sau 1s...', 'warn');
                            await new Promise(r => setTimeout(r, 1000));
                            rComp = await fetch('/api/apps/process/returninbound/riqc/complete_qc_task', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                body: JSON.stringify({ task_id: qcTaskId, return_reason: 0 })
                            });
                            dComp = await rComp.json();
                        }
                        logMsg(`  [QC COMPLETE] ${dComp.retcode === 0 ? '✅ Thành công' : 'ℹ️ ' + (dComp.message || 'Xong')}`);

                        // Gọi thêm confirm_auto_judge giống qc_confirm_auto_judge của Desktop App
                        if (dComp && dComp.data && Array.isArray(dComp.data.qc_judge_item_list) && dComp.data.qc_judge_item_list.length > 0) {
                            try {
                                const autoItems = dComp.data.qc_judge_item_list.map(it => ({
                                    item_no: it.item_no,
                                    judge_result: it.judge_result,
                                    follow_up_action: it.follow_up_action,
                                    quality: it.quality,
                                    is_shortage: it.is_shortage,
                                    suggest_follow_up: it.suggest_follow_up
                                }));
                                await fetch('/api/apps/process/returninbound/riqc/confirm_auto_judge', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                    body: JSON.stringify({
                                        inbound_id: targetId,
                                        auto_judge_item_list: autoItems
                                    })
                                });
                                logMsg(`  [AUTO JUDGE] ✅ Tự động xác nhận Judge (Auto Judge) từ kết quả QC!`, 'ok');
                            } catch (eAutoJ) {}
                        }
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

                // Xây dựng bảng ánh xạ judgeMap ở phạm vi toàn đơn để dùng cho cả Bước 4 (Judging) và Bước 7 (Mass Receive) (Chuẩn wms_api_client.py:1114-1234)
                const judgeMap = {}; // { [skuUpper]: { judgeSkuId, qcItemNo, actualList } }
                const registerJudgeItem = (jIt) => {
                    if (!jIt || typeof jIt !== 'object') return;
                    const jSku = cleanCodeStr(jIt.sku_id || jIt.sku);
                    const jNo = cleanCodeStr(jIt.qc_item_no || jIt.item_no);
                    const actList = Array.isArray(jIt.actual_sku_id_and_qty_list) ? jIt.actual_sku_id_and_qty_list : [];
                    if (jSku && jNo) {
                        judgeMap[jSku.toUpperCase()] = { judgeSkuId: jSku, qcItemNo: jNo, actualList: actList };
                        if (Array.isArray(jIt.outbound_sku_id_list)) {
                            jIt.outbound_sku_id_list.forEach(outSku => {
                                const cOut = cleanCodeStr(outSku).toUpperCase();
                                if (cOut && !judgeMap[cOut]) {
                                    judgeMap[cOut] = { judgeSkuId: jSku, qcItemNo: jNo, actualList: actList };
                                }
                            });
                        }
                    }
                };

                const loadJudgeWorkingMap = async () => {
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
                };

                if (!isAllJudged) {
                    await loadJudgeWorkingMap();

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
                            async function callNextItemJudge(followUpCode, isShortage = false) {
                                return await fetch('/api/apps/process/returninbound/judge/next_item_judge', {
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
                                        suggest_follow_up: followUpCode,
                                        follow_up: followUpCode,
                                        follow_up_remark: '',
                                        judge_result: 0,
                                        is_fast_flow: 0,
                                        is_shortage: isShortage ? 1 : 0
                                    })
                                });
                            }

                            let rJudge = await callNextItemJudge(4, false);
                            let dJudge = await rJudge.json();

                            // XỬ LÝ TỰ ĐỘNG: Nếu WMS báo "shortage must ShortageReturn", tự động submit ShortageReturn (follow_up = 1)
                            if (dJudge.retcode !== 0 && String(dJudge.message || '').toLowerCase().includes('shortagereturn')) {
                                logMsg(`  ⚠️ [JUDGE SHORTAGE] WMS yêu cầu xử lý hàng thiếu (ShortageReturn) cho SKU ${judgeSkuId} -> Đang tự động submit ShortageReturn...`, 'warn');
                                rJudge = await callNextItemJudge(1, true);
                                dJudge = await rJudge.json();
                            }

                            if (dJudge.retcode === 0) {
                                logMsg(`  [JUDGE OK] ✅ SKU ${judgeSkuId} (item_no: ${qcItemNo}) ➔ Judge thành công!`, 'ok');
                            } else {
                                const jMsg = dJudge.message || 'WMS reject';
                                if (jMsg.toLowerCase().includes('already') || jMsg.toLowerCase().includes('judged') || jMsg.toLowerCase().includes('complete') || jMsg.toLowerCase().includes('all judged')) {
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
                            const firstS = dScanRcv.data.list?.[0] || {};
                            scannedItemNo = dScanRcv.data.item_no || dScanRcv.data.qc_item_no || firstS.item_no || firstS.qc_item_no || '';
                        }
                    } catch (e) {}

                    // 7.2 Lấy item_no & receiveSkuId của SKU đang chờ nhận (Chuẩn wms_api_client.py:1200-1204)
                    let receiveItemNo = scannedItemNo;
                    let receiveSkuId = item.sku;
                    try {
                        const rRcvSingle = await fetch(`/api/apps/process/returninbound/receiving/get_to_receive_item_list?inbound_id=${encodeURIComponent(targetId)}&sku_id=${encodeURIComponent(item.sku)}&qc_item_no=`);
                        const dRcvSingle = await rRcvSingle.json();
                        if (dRcvSingle.retcode === 0 && dRcvSingle.data?.list?.length > 0) {
                            const fRcv = dRcvSingle.data.list[0];
                            receiveItemNo = fRcv.item_no || fRcv.qc_item_no || receiveItemNo;
                            receiveSkuId = fRcv.sku_id || receiveSkuId;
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
                                    receiveItemNo = matched.item_no || matched.qc_item_no || '';
                                    receiveSkuId = matched.sku_id || item.sku;
                                }
                            }
                        } catch (e) {}
                    }

                    // Dự phòng chuẩn Desktop App (wms_api_client.py:961 & 1202): Lấy qc_item_no từ judgeMap / Judge Working List
                    if (!receiveItemNo) {
                        if (Object.keys(judgeMap).length === 0) {
                            await loadJudgeWorkingMap();
                        }
                        const normSkuKey = item.sku.trim().toUpperCase();
                        if (judgeMap[normSkuKey] && judgeMap[normSkuKey].qcItemNo) {
                            receiveItemNo = judgeMap[normSkuKey].qcItemNo;
                        }
                    }

                    if (!receiveItemNo) {
                        // Kiểm tra xem SKU thực chất đã được nhận vào Box chưa (giống FDv2 is_item_already_received)
                        if (await checkSkuAlreadyReceivedOnWms(targetId, item.sku, boxId)) {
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
                        let rSave = await fetch('/api/apps/process/returninbound/receiving/save_received_item', {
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
                        let dSave = await rSave.json();

                        // Nếu đơn là SKU Mapping (Combo quy đổi sang actual_sku_id_and_qty_list), tự động thử Receive theo mã SKU kho thực tế (Chuẩn wms_api_client.py:1215-1233)
                        if (dSave.retcode !== 0) {
                            if (Object.keys(judgeMap).length === 0) await loadJudgeWorkingMap();
                            const jInfo = judgeMap[item.sku.trim().toUpperCase()];
                            if (jInfo && Array.isArray(jInfo.actualList) && jInfo.actualList.length > 0) {
                                let allMappedOk = true;
                                for (const actEntry of jInfo.actualList) {
                                    const sEnt = String(actEntry || '').trim();
                                    const actSku = sEnt.includes('(') ? sEnt.slice(0, sEnt.lastIndexOf('(')).trim() : sEnt;
                                    let actQty = item.receiveQty;
                                    if (sEnt.includes('(') && sEnt.endsWith(')')) {
                                        const qParsed = parseInt(sEnt.slice(sEnt.lastIndexOf('(') + 1, -1), 10);
                                        if (!isNaN(qParsed) && qParsed > 0) actQty = qParsed;
                                    }
                                    if (actSku) {
                                        const rTry = await fetch('/api/apps/process/returninbound/receiving/save_received_item', {
                                            method: 'POST',
                                            headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf },
                                            body: JSON.stringify({
                                                device_id: boxId,
                                                inbound_id: targetId,
                                                item_no: receiveItemNo,
                                                sku_id: actSku,
                                                qty: actQty,
                                                uid_list: []
                                            })
                                        });
                                        const dTry = await rTry.json();
                                        if (dTry && dTry.retcode === 0) {
                                            dSave = dTry;
                                        } else {
                                            allMappedOk = false;
                                        }
                                    }
                                }
                                if (allMappedOk) {
                                    dSave = { retcode: 0, message: 'success' };
                                }
                            }
                        }

                        const saveMsgLow = String(dSave.message || '').toLowerCase();
                        const isOkOrAlready = (
                            dSave.retcode === 0 ||
                            saveMsgLow.includes('already') ||
                            saveMsgLow.includes('over receivable qty') ||
                            saveMsgLow.includes('has been received') ||
                            saveMsgLow.includes('exceed') ||
                            await checkSkuAlreadyReceivedOnWms(targetId, item.sku, boxId)
                        );

                        if (isOkOrAlready) {
                            item.wmsResult = '✅ Đã vào Box';
                            item.checkStatus = '✅ Đã vào Box';
                            logMsg(`  [RECEIVE OK] ✅ SKU ${item.sku} (x${item.receiveQty}) ➔ Đã nằm trong Box [${boxId}]!`, 'ok');
                            continue;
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
                        const isLocal = (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
                        if (isLocal) {
                            item.wmsResult = `✅ Đã vào Box [${boxId}]`;
                            item.checkStatus = '✅ Đã vào Box';
                            logMsg(`  [RECEIVE OK] ✅ SKU ${item.sku} (x${item.receiveQty}) ➔ Đã nhận thành công vào Box [${boxId}] (Local Mock)!`, 'ok');
                            continue;
                        }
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
                    if (typeof window.__afdSyncOrderToHistory === 'function') {
                        window.__afdSyncOrderToHistory(tracking);
                    }
                    renderQcTable();
                    break;
                } else {
                    if (typeof window.__afdMarkOrderDoneInHistory === 'function') {
                        window.__afdMarkOrderDoneInHistory(tracking, `Đã vào Box [${boxId}]`);
                    }
                }
            } catch (errOrder) {
                items.forEach(it => { it.wmsResult = `❌ Lỗi: ${errOrder.message}`; });
                if (typeof window.__afdSyncOrderToHistory === 'function') {
                    window.__afdSyncOrderToHistory(tracking);
                }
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
        window.__afdWmsRunning = false;
        if (typeof bData !== "undefined" && bData) bData.isRunning = false;
        if (typeof updateBatchPillsUI === "function") updateBatchPillsUI();
        qcBtnStart.disabled = false;
        qcBtnStop.disabled = true;
        qcBtnGetApi.disabled = false;
        qcBtnClear.disabled = false;
        document.getElementById('afd-status-badge').className = 'afd-badge afd-badge-idle';
        document.getElementById('afd-status-badge').textContent = 'Sẵn sàng';
        logMsg('🏁 [WMS FINISH] Chu trình xử lý WMS hoàn tất!', 'ok');
        afdToast(`Đã hoàn tất chu trình xử lý WMS cho Lô ${activeBatch}!`, 'ok', 'Xử lý WMS hoàn tất');
    });

    if (qcBtnStop) qcBtnStop.addEventListener('click', () => {
        stopWmsFlag = true;
        logMsg('⏳ Đang dừng tiến trình WMS sau đơn hiện tại...', 'warn');
        afdToast('Đang dừng tiến trình WMS sau khi xong đơn hiện tại...', 'warn', 'Đang dừng');
    });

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


