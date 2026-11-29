/* Delivery Center Web BI Dashboard Engine (D1-D6, W1-W2, TT, DT) */
(function () {
  "use strict";

  const D = window.DC_DATA;
  if (!D) {
    const err = document.getElementById("js-error-banner");
    if (err) {
      err.style.display = "block";
      err.textContent = "Không tải được tệp dữ liệu ./data.js.";
    }
    return;
  }

  const M = D.meta;
  const CHARTS = {};

  // Shared global filter state (-1 = Tất cả)
  const STATE = {
    page: "d1",
    m: -1,
    c: -1,
    ch: -1,
    sg: -1,
    r: -1,
    // Page-specific slicers
    pg: -1,    // D2: Nhóm thanh toán
    pk: -1,    // D3: Khung giờ cao điểm
    mod: -1,   // D4: Loại phương tiện
    tb: -1,    // W1: Nhóm nhiệt độ
    // Interactive visual states
    d1TrendMode: "month",   // "month" | "week"
    d1ShowAllHubs: false,
    d3StageMode: "daypart", // "daypart" | "hour"
    d4RegionMode: "region", // "region" | "city"
    d5Growth: 0.10,
    d5FeeAdj: 1.5,
    d6RowDim: "city",
    d6ColDim: "month",
    d6Measure: "orders",
    d6DecompDims: ["city", "cancelStage", "rain"],
    d6DecompSel: [], // selected values along decomp path [{dim, valIdx}]
    d6ExpandedRegions: { Sudeste: true, Sul: false },
    d6ExpandedCities: {},
  };

  const PAGES = [
    { id: "d1", tab: "D1 · Tổng quan", title: "D1 · Tổng quan" },
    { id: "d2", tab: "D2 · Doanh thu", title: "D2 · Doanh thu và thanh toán" },
    { id: "d3", tab: "D3 · Vòng đời", title: "D3 · Vòng đời và hủy đơn" },
    { id: "d4", tab: "D4 · Giao vận", title: "D4 · Giao vận và đội tài xế" },
    { id: "d5", tab: "D5 · Dự báo", title: "D5 · Mùa vụ, xu thế và dự báo" },
    { id: "d6", tab: "D6 · OLAP", title: "D6 · Khám phá đa chiều OLAP" },
    { id: "w1", tab: "W1 · Mưa & nhu cầu", title: "W1 · Thời tiết: nhu cầu" },
    { id: "w2", tab: "W2 · Mưa & vận hành", title: "W2 · Thời tiết: vận hành" },
  ];

  // Canonical Index Constants
  const IDX = {
    NO_RAIN: M.rains.indexOf("Không mưa"),
    LIGHT_RAIN: M.rains.indexOf("Mưa nhẹ"),
    MOD_RAIN: M.rains.indexOf("Mưa vừa"),
    HEAVY_RAIN: M.rains.indexOf("Mưa lớn"),
    MISS_RAIN: M.rains.indexOf("Thiếu dữ liệu thời tiết"),
    DEC: M.months.indexOf("December"),
    UNK_M: M.months.indexOf("UNKNOWN"),
    UNK_C: M.cities.indexOf("UNKNOWN"),
    UNK_CH: M.channelTypes.indexOf("UNKNOWN"),
    UNK_SG: M.segments.indexOf("UNKNOWN"),
    FOOD: M.segments.indexOf("FOOD"),
    GOOD: M.segments.indexOf("GOOD"),
    FIN_STAGE: M.cancelStages.indexOf("Completed (Not Canceled)"),
    MISS_TEMP: M.tempBands.indexOf("Thiếu dữ liệu thời tiết"),
  };

  // Formatters (Vietnamese grouping . and decimal ,)
  const fmtInt = (v) => (v == null || isNaN(v) ? "—" : Math.round(v).toLocaleString("vi-VN"));
  const fmtDec = (v, d = 1) =>
    v == null || isNaN(v)
      ? "—"
      : Number(v).toLocaleString("vi-VN", { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtBRL = (v, d = 0) => {
    if (v == null || isNaN(v)) return "—";
    const sign = v < 0 ? "-" : "";
    return `${sign}R$ ${Math.abs(v).toLocaleString("vi-VN", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
  };
  const fmtPct = (r, d = 1) =>
    r == null || isNaN(r) ? "—" : `${(r * 100).toLocaleString("vi-VN", { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
  const fmtSignedPct = (r, d = 1) => {
    if (r == null || isNaN(r)) return "—";
    const p = r * 100;
    const s = p > 0 ? "+" : "";
    return `${s}${p.toLocaleString("vi-VN", { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
  };
  const fmtMin = (v, d = 1) => (v == null || isNaN(v) ? "—" : `${fmtDec(v, d)} phút`);

  // Safe color rules from _Measures.tmdl
  const COLORS = {
    navy: "#1B365D",
    blue: "#2563EB",
    teal: "#0D9488",
    purple: "#7C3AED",
    indigo: "#4F46E5",
    sky: "#0EA5E9",
    pink: "#DB2777",
    good: "#2E7D4F",
    warn: "#D9731A",
    bad: "#B23A3A",
    slate: "#64748B",
  };

  // Active ISO weeks within core delivery scope (2020-W53 .. 2021-W17)
  const ACTIVE_WEEKS = M.weeks.filter((w) => w <= "2021-W17");
  const N_ACTIVE_WEEKS = ACTIVE_WEEKS.length;

  // Chart.js inline plugin to draw SLA 4% (warn) and 6% (bad) dashed reference lines
  const slaRefLinesPlugin = {
    id: "slaRefLines",
    afterDraw(chart) {
      const yScale = chart.scales.y;
      if (!yScale) return;
      const { ctx, chartArea } = chart;
      for (const [val, col] of [[4, COLORS.warn], [6, COLORS.bad]]) {
        if (val < yScale.min || val > yScale.max) continue;
        const py = yScale.getPixelForValue(val);
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(chartArea.left, py);
        ctx.lineTo(chartArea.right, py);
        ctx.stroke();
        ctx.restore();
      }
    },
  };

  function cancelColor(r) {
    if (r == null) return COLORS.slate;
    return r >= 0.06 ? COLORS.bad : r >= 0.045 ? COLORS.warn : COLORS.good;
  }
  function lateColor(r) {
    if (r == null) return COLORS.slate;
    return r >= 0.06 ? COLORS.bad : r >= 0.04 ? COLORS.warn : COLORS.good;
  }
  function lossColor(r) {
    if (r == null) return COLORS.slate;
    return r >= 0.55 ? COLORS.bad : r >= 0.40 ? COLORS.warn : COLORS.good;
  }
  function cbBg(r) {
    if (r == null || r === 0) return "#FFFFFF";
    return r >= 0.005 ? "#FEE2E2" : r >= 0.001 ? "#FEF3C7" : "#FFFFFF";
  }
  function compBg(r) {
    if (r == null) return "#FFFFFF";
    return r >= 0.98 ? "#DCFCE7" : r >= 0.90 ? "#FEF3C7" : "#FEE2E2";
  }

  function evalHistQuantile(histArrays, q = 0.5) {
    const merged = new Int32Array(M.qBins.length);
    let tot = 0;
    for (const flat of histArrays) {
      if (!flat) continue;
      for (let i = 0; i < flat.length; i += 2) {
        const b = flat[i];
        const c = flat[i + 1];
        merged[b] += c;
        tot += c;
      }
    }
    if (tot === 0) return null;
    const target = (tot - 1) * q;
    let cum = 0;
    for (let b = 0; b < merged.length; b++) {
      const c = merged[b];
      if (!c) continue;
      if (cum + c > target) return M.qBins[b];
      cum += c;
    }
    return M.qBins[M.qBins.length - 1];
  }

  function destroyCharts() {
    for (const k of Object.keys(CHARTS)) {
      try {
        CHARTS[k].destroy();
      } catch (_) {}
      delete CHARTS[k];
    }
  }

  function makeChart(canvasId, config) {
    const el = document.getElementById(canvasId);
    if (!el || !window.Chart) return null;
    if (CHARTS[canvasId]) {
      CHARTS[canvasId].destroy();
    }
    config.options = config.options || {};
    config.options.responsive = true;
    config.options.maintainAspectRatio = false;
    CHARTS[canvasId] = new Chart(el.getContext("2d"), config);
    return CHARTS[canvasId];
  }

  // Global Match Checkers
  const matchGlobal = (m, c, ch, sg, r) =>
    (STATE.m === -1 || m === STATE.m) &&
    (STATE.c === -1 || c === STATE.c) &&
    (STATE.ch === -1 || ch === STATE.ch) &&
    (STATE.sg === -1 || sg === STATE.sg) &&
    (STATE.r === -1 || r === STATE.r);

  const matchGlobalNoRain = (m, c, ch, sg) =>
    (STATE.m === -1 || m === STATE.m) &&
    (STATE.c === -1 || c === STATE.c) &&
    (STATE.ch === -1 || ch === STATE.ch) &&
    (STATE.sg === -1 || sg === STATE.sg);

  function sumOrderStats(extraFilterFn) {
    const acc = new Float64Array(33);
    for (const row of D.orderCube) {
      if (!matchGlobal(row[0], row[1], row[2], row[3], row[4])) continue;
      if (extraFilterFn && !extraFilterFn(row)) continue;
      for (let i = 0; i < 33; i++) acc[i] += row[5 + i];
    }
    return {
      orders: acc[0],
      fin: acc[1],
      can: acc[2],
      gmv: acc[3],
      gmvCnt: acc[4],
      late: acc[5],
      slaElig: acc[6],
      fLate: acc[7],
      fSla: acc[8],
      gLate: acc[9],
      gSla: acc[10],
      feeSum: acc[11],
      costSum: acc[12],
      marginSum: acc[13],
      lossCnt: acc[14],
      lossElig: acc[15],
      h1: acc[16],
      h2: acc[17],
      h3: acc[18],
      h4: acc[19],
      h34Gmv: acc[20],
      multiDel: acc[21],
      lossAdj: Array.from(acc.slice(22, 33)),
    };
  }

  function hubMedians(hi) {
    // Quick lookup for TT popover using exact hubDetails
    return D.hubDetails[String(hi)] || { medCycle: null, p90Cycle: null, weekly: [], chStages: [], samples: [] };
  }

  // Monthly comparison subtitle logic (D1 KPIs: matches _Measures.tmdl lines 527-643)
  function getMonthContextData() {
    const monthIndices = [0, 1, 2, 3]; // Jan=0, Feb=1, Mar=2, Apr=3 (>= 20210101)
    const byM = {};
    for (const mi of monthIndices) {
      let orders = 0, gmv = 0, gmvCnt = 0;
      for (const row of D.orderCube) {
        if (row[0] !== mi) continue;
        if ((STATE.c !== -1 && row[1] !== STATE.c) ||
            (STATE.ch !== -1 && row[2] !== STATE.ch) ||
            (STATE.sg !== -1 && row[3] !== STATE.sg) ||
            (STATE.r !== -1 && row[4] !== STATE.r)) continue;
        orders += row[5];
        gmv += row[8];
        gmvCnt += row[9];
      }
      byM[mi] = { orders, gmv, gmvCnt };
    }
    let targetM = STATE.m !== -1 && STATE.m <= 3 ? STATE.m : -1;
    if (targetM === -1) {
      for (let m = 3; m >= 0; m--) {
        if (byM[m].orders > 0) { targetM = m; break; }
      }
    }
    if (targetM === -1) return null;
    const tLabel = `T${targetM + 1}/2021`;
    const prevMs = [];
    for (let m = Math.max(0, targetM - 3); m < targetM; m++) {
      if (byM[m].orders > 0) prevMs.push(m);
    }
    if (prevMs.length === 0) {
      return {
        tLabel,
        ordSub: `${tLabel}: chưa đủ dữ liệu so sánh`,
        ordCol: COLORS.slate,
        gmvSub: `${tLabel}: chưa đủ dữ liệu so sánh`,
        gmvCol: COLORS.slate,
        aovSub: `${tLabel}: ${fmtDec(byM[targetM].gmv / (byM[targetM].gmvCnt || 1), 1)} BRL · chưa đủ dữ liệu so sánh`,
      };
    }
    const avgOrdPrev = prevMs.reduce((s, m) => s + byM[m].orders, 0) / prevMs.length;
    const avgGmvPrev = prevMs.reduce((s, m) => s + byM[m].gmv, 0) / prevMs.length;
    const prevGmvSum = prevMs.reduce((s, m) => s + byM[m].gmv, 0);
    const prevCntSum = prevMs.reduce((s, m) => s + byM[m].gmvCnt, 0);
    const pOrd = avgOrdPrev > 0 ? (byM[targetM].orders - avgOrdPrev) / avgOrdPrev : null;
    const pGmv = avgGmvPrev > 0 ? (byM[targetM].gmv - avgGmvPrev) / avgGmvPrev : null;
    const curAov = byM[targetM].gmvCnt > 0 ? byM[targetM].gmv / byM[targetM].gmvCnt : null;
    const prevAov = prevCntSum > 0 ? prevGmvSum / prevCntSum : null;
    const badge = (p) => (p > 0.1 ? "▲" : p < -0.1 ? "▼" : "●");
    const bCol = (p) => (p == null ? COLORS.slate : p < -0.1 ? COLORS.bad : p <= 0.1 ? COLORS.warn : COLORS.good);
    return {
      tLabel,
      ordSub: pOrd == null ? `${tLabel}: chưa đủ dữ liệu` : `${tLabel} ${badge(pOrd)} ${fmtSignedPct(pOrd, 1)} so với TB 3 tháng trước`,
      ordCol: bCol(pOrd),
      gmvSub: pGmv == null ? `${tLabel}: chưa đủ dữ liệu` : `${tLabel} ${badge(pGmv)} ${fmtSignedPct(pGmv, 1)} so với TB 3 tháng trước`,
      gmvCol: bCol(pGmv),
      aovSub: prevAov == null
        ? `${tLabel}: ${fmtDec(curAov, 1)} BRL`
        : `${tLabel}: ${fmtDec(curAov, 1)} BRL · 3 tháng trước ${fmtDec(prevAov, 1)} BRL`,
    };
  }

  // Filter Slicer Rendering
  function renderSlicers() {
    const bar = document.getElementById("slicer-bar");
    const p = STATE.page;
    const defs = [
      {
        key: "m",
        label: "Tháng (BRT)",
        options: M.months
          .map((val, idx) => ({ idx, label: M.monthLabels[idx] || val, val }))
          .filter((o) => o.val !== "UNKNOWN"),
      },
      {
        key: "c",
        label: "Thành phố",
        options: M.cities
          .map((val, idx) => ({ idx, label: M.cityDisplay[idx] || val, val }))
          .filter((o) => o.val !== "UNKNOWN"),
      },
    ];
    if (p !== "w1") {
      defs.push({
        key: "ch",
        label: "Loại kênh bán",
        options: M.channelTypes
          .map((val, idx) => ({ idx, label: val, val }))
          .filter((o) => o.val !== "UNKNOWN"),
      });
    }
    if (p !== "w1") {
      defs.push({
        key: "sg",
        label: "Ngành hàng",
        options: M.segments
          .map((val, idx) => ({ idx, label: val, val }))
          .filter((o) => o.val !== "UNKNOWN"),
      });
    }
    if (p !== "d2" && p !== "d5") {
      defs.push({
        key: "r",
        label: "Cường độ mưa",
        options: M.rains.map((val, idx) => ({ idx, label: val, val })),
      });
    }
    if (p === "d2") {
      defs.push({
        key: "pg",
        label: "Nhóm thanh toán",
        options: M.payGroups
          .map((val, idx) => ({ idx, label: val, val }))
          .filter((o) => o.val !== "UNKNOWN"),
      });
    }
    if (p === "d3") {
      defs.push({
        key: "pk",
        label: "Khung giờ cao điểm",
        options: M.peaks
          .map((val, idx) => ({ idx, label: val === "Peak" ? "Giờ cao điểm (Peak)" : "Ngoài cao điểm (Off-Peak)", val }))
          .filter((o) => o.val !== "UNKNOWN"),
      });
    }
    if (p === "d4") {
      defs.push({
        key: "mod",
        label: "Loại phương tiện",
        options: M.modals
          .map((val, idx) => ({ idx, label: val, val }))
          .filter((o) => o.val !== "UNASSIGNED"),
      });
    }
    if (p === "w1") {
      defs.push({
        key: "tb",
        label: "Nhóm nhiệt độ (°C)",
        options: M.tempBands
          .map((val, idx) => ({ idx, label: val, val }))
          .filter((o) => o.val !== "Thiếu dữ liệu thời tiết"),
      });
    }

    bar.innerHTML = defs
      .map(
        (d) => `
      <div class="slicer-box">
        <label for="sl-${d.key}">${d.label}</label>
        <select id="sl-${d.key}" data-key="${d.key}">
          <option value="-1" ${STATE[d.key] === -1 ? "selected" : ""}>Tất cả</option>
          ${d.options
            .map(
              (o) => `<option value="${o.idx}" ${STATE[d.key] === o.idx ? "selected" : ""}>${o.label}</option>`
            )
            .join("")}
        </select>
      </div>`
      )
      .join("");

    bar.querySelectorAll("select").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        STATE[e.target.dataset.key] = parseInt(e.target.value, 10);
        renderCurrentPage();
      });
    });
  }

  function renderNav() {
    const nav = document.getElementById("nav-tabs");
    nav.innerHTML = PAGES.map(
      (pg) =>
        `<button type="button" class="nav-btn ${STATE.page === pg.id ? "active" : ""}" data-page="${pg.id}">${pg.tab}</button>`
    ).join("");
    nav.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => {
        STATE.page = b.dataset.page;
        try {
          const u = new URL(window.location.href);
          u.searchParams.set("page", STATE.page);
          window.history.replaceState({}, "", u);
        } catch (_) {}
        renderNav();
        renderSlicers();
        renderCurrentPage();
      });
    });
    const cur = PAGES.find((x) => x.id === STATE.page) || PAGES[0];
    document.getElementById("page-title").textContent = cur.title;
  }

  function kpiCardHtml({ label, value, sub, subColor, valColor, icon }) {
    return `
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">${label}</span>
          ${icon ? `<img class="kpi-icon" src="./assets/${icon}" alt="" />` : ""}
        </div>
        <div class="kpi-value" style="${valColor ? `color:${valColor}` : ""}">${value}</div>
        <div class="kpi-sub" style="${subColor ? `color:${subColor}` : ""}">${sub || ""}</div>
      </div>
    `;
  }

  // =========================================================================
  // RICH TOOLTIP (TT) + DRILLTHROUGH MODAL (DT)
  // =========================================================================
  function getHubRowStats(hi) {
    let orders = 0, fin = 0, can = 0, gmv = 0, gmvCnt = 0, late = 0, sla = 0, mgn = 0, loss = 0, losse = 0, h1 = 0, h2 = 0, h3 = 0, h4 = 0;
    for (const r of D.hubCube) {
      if (r[0] !== hi) continue;
      if ((STATE.m !== -1 && r[1] !== STATE.m) ||
          (STATE.ch !== -1 && r[2] !== STATE.ch) ||
          (STATE.sg !== -1 && r[3] !== STATE.sg) ||
          (STATE.r !== -1 && r[4] !== STATE.r) ||
          (STATE.page === "d4" && STATE.mod !== -1 && r[5] !== STATE.mod)) continue;
      orders += r[6]; fin += r[7]; can += r[8]; gmv += r[9]; gmvCnt += r[10];
      late += r[11]; sla += r[12]; mgn += r[13]; loss += r[14]; losse += r[15];
      h1 += r[16]; h2 += r[17]; h3 += r[18]; h4 += r[19];
    }
    return { hi, orders, fin, can, gmv, gmvCnt, late, sla, mgn, loss, losse, h1, h2, h3, h4 };
  }

  function showHubTooltip(hi, evt) {
    const pop = document.getElementById("tt-popover");
    const hm = M.hubs[hi];
    const st = getHubRowStats(hi);
    const det = hubMedians(hi);
    const cr = st.orders > 0 ? st.can / st.orders : 0;
    const maxH = Math.max(st.h1, st.h2, st.h3, st.h4, 1);
    const stages = [
      ["H1 · Tạo đơn", st.h1],
      ["H2 · Chuẩn bị", st.h2],
      ["H3 · Lấy hàng", st.h3],
      ["H4 · Giao/Trễ", st.h4],
    ];
    pop.innerHTML = `
      <div class="tt-head">Tóm tắt chất lượng đơn · ${hm.name} (${hm.cityDisp})</div>
      <div class="tt-kpis">
        <div class="tt-kpi"><div class="l">Số đơn</div><div class="v">${fmtInt(st.orders)}</div></div>
        <div class="tt-kpi"><div class="l">Tỷ lệ hủy</div><div class="v" style="color:${cancelColor(cr)}">${fmtPct(cr, 1)}</div></div>
        <div class="tt-kpi"><div class="l">Trung vị</div><div class="v">${det.medCycle ? fmtDec(det.medCycle, 0) + "p" : "—"}</div></div>
      </div>
      <div style="font-size:11px;font-weight:700;color:#475569;margin-bottom:5px;">Đơn hủy theo chặng (H1–H4) · Nhấn để mở chi tiết DT</div>
      ${stages
        .map(
          ([lbl, v]) => `
        <div class="tt-stage-row">
          <span>${lbl}</span>
          <div class="tt-stage-track"><div class="tt-stage-bar" style="width:${(v / maxH) * 100}%"></div></div>
          <span class="num" style="font-weight:700">${fmtInt(v)}</span>
        </div>`
        )
        .join("")}
    `;
    pop.style.display = "block";
    positionTooltip(evt);
  }

  function positionTooltip(evt) {
    const pop = document.getElementById("tt-popover");
    if (!pop || pop.style.display === "none") return;
    const x = Math.min(window.innerWidth - 330, Math.max(10, evt.clientX + 16));
    const y = Math.min(window.innerHeight - 230, Math.max(10, evt.clientY - 12));
    pop.style.left = x + "px";
    pop.style.top = y + "px";
  }

  function hideTooltip() {
    const pop = document.getElementById("tt-popover");
    if (pop) pop.style.display = "none";
  }

  function openHubDetailModal(hi) {
    hideTooltip();
    const hm = M.hubs[hi];
    const st = getHubRowStats(hi);
    const det = hubMedians(hi);
    const backdrop = document.getElementById("dt-modal-backdrop");
    document.getElementById("dt-modal-title").textContent = `Hồ sơ chi tiết: ${hm.name} (${hm.cityDisp} · ${hm.region})`;
    document.getElementById("dt-modal-sub").textContent = `DT · Chi tiết Hub & Store · Phân tích xu hướng tuần, 4 chặng và đơn hàng mẫu kèm thời tiết`;

    const cr = st.orders > 0 ? st.can / st.orders : 0;
    const lr = st.losse > 0 ? st.loss / st.losse : 0;
    const body = document.getElementById("dt-modal-body");
    body.innerHTML = `
      <div class="kpi-grid">
        ${kpiCardHtml({ label: "Số đơn tại Hub (theo lọc)", value: fmtInt(st.orders), sub: `${fmtInt(st.fin)} hoàn tất · ${fmtInt(st.can)} hủy`, icon: "ic_orders.png" })}
        ${kpiCardHtml({ label: "GMV hoàn tất", value: fmtBRL(st.gmv, 0), sub: `AOV: ${fmtBRL(st.gmv / (st.gmvCnt || 1), 1)}`, icon: "ic_revenue.png" })}
        ${kpiCardHtml({ label: "Tỷ lệ hủy đơn", value: fmtPct(cr, 1), valColor: cancelColor(cr), sub: `H3–H4: ${fmtInt(st.h3 + st.h4)} đơn`, icon: "ic_cancel.png" })}
        ${kpiCardHtml({ label: "Chu kỳ trung vị (toàn Hub)", value: fmtMin(det.medCycle, 0), sub: `P90: ${fmtMin(det.p90Cycle, 0)}`, icon: "ic_clock.png" })}
        ${kpiCardHtml({ label: "Tỷ lệ lỗ phí giao", value: fmtPct(lr, 0), valColor: lossColor(lr), sub: `Biên TB: ${fmtBRL(st.mgn / (st.losse || 1), 1)}/đơn`, icon: "ic_truck.png" })}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Tổng đơn và đơn hủy theo tuần (${hm.name})</h3></div>
          <div class="chart-box"><canvas id="dt-weekly-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Thời gian trung vị 4 chặng theo kênh bán (phút, kênh ≥ 20 đơn)</h3></div>
          <div class="chart-box"><canvas id="dt-channel-chart"></canvas></div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Chi tiết đơn hàng mẫu tại ${hm.name} (kèm ngữ cảnh thời tiết Open-Meteo)</h3>
          <span class="hint-pill">${det.samples.length} đơn đầu kỳ trích xuất từ fact_order</span>
        </div>
        <div class="tbl-wrap" style="max-height:260px;">
          <table class="bi-table">
            <thead>
              <tr>
                <th>Mã đơn</th><th>Ngày tạo BRT</th><th>Cửa hàng</th><th>Kênh bán</th><th>Trạng thái</th>
                <th class="num">Giá trị (BRL)</th><th class="num">Biên giao</th><th class="num">Chu kỳ</th>
                <th>Cường độ mưa</th><th class="num">Nhiệt độ</th><th class="num">Mưa (mm)</th><th>Trạng thái TT</th>
              </tr>
            </thead>
            <tbody>
              ${det.samples
                .map(
                  (s) => `
                <tr>
                  <td><strong>#${s[0]}</strong></td>
                  <td>${s[1]}</td>
                  <td>${s[2]}</td>
                  <td>${s[3]}</td>
                  <td><span class="badge ${s[4] === "FIN" ? "badge-good" : "badge-bad"}">${s[4]}</span></td>
                  <td class="num">${fmtDec(s[5], 2)}</td>
                  <td class="num" style="color:${s[6] != null && s[6] < 0 ? COLORS.bad : COLORS.good}">${s[6] != null ? fmtDec(s[6], 2) : "—"}</td>
                  <td class="num">${s[7] != null ? fmtDec(s[7], 1) + "p" : "—"}</td>
                  <td>${s[8]}</td>
                  <td class="num">${s[9] != null ? fmtDec(s[9], 1) + "°C" : "—"}</td>
                  <td class="num">${s[10] != null ? fmtDec(s[10], 2) : "—"}</td>
                  <td>${s[11]}</td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    backdrop.style.display = "flex";

    // Render DT Weekly chart (trimmed to active weeks <= 2021-W17)
    const dtWeeks = det.weekly.filter((x) => M.weeks[x[0]] <= "2021-W17");
    const wLabels = dtWeeks.map((x) => M.weeks[x[0]]);
    makeChart("dt-weekly-chart", {
      type: "line",
      data: {
        labels: wLabels,
        datasets: [
          {
            label: "Tổng số đơn",
            data: dtWeeks.map((x) => x[1]),
            borderColor: COLORS.blue,
            backgroundColor: "rgba(37,99,235,0.12)",
            fill: true,
            tension: 0.25,
            yAxisID: "y",
          },
          {
            label: "Đơn hủy",
            data: dtWeeks.map((x) => x[2]),
            borderColor: COLORS.bad,
            backgroundColor: COLORS.bad,
            tension: 0.25,
            yAxisID: "y1",
          },
        ],
      },
      options: {
        scales: {
          y: { position: "left", title: { display: true, text: "Tổng đơn" } },
          y1: { position: "right", grid: { drawOnChartArea: false }, title: { display: true, text: "Đơn hủy" } },
        },
      },
    });

    // Render DT Channel 4-stage bar
    const chRows = det.chStages.slice(0, 8);
    makeChart("dt-channel-chart", {
      type: "bar",
      data: {
        labels: chRows.map((x) => x[0]),
        datasets: [
          { label: "1. Xác nhận", data: chRows.map((x) => x[3]), backgroundColor: COLORS.sky },
          { label: "2. Chuẩn bị", data: chRows.map((x) => x[4]), backgroundColor: COLORS.teal },
          { label: "3. Điều phối", data: chRows.map((x) => x[5]), backgroundColor: COLORS.warn },
          { label: "4. Vận chuyển", data: chRows.map((x) => x[6]), backgroundColor: COLORS.navy },
        ],
      },
      options: {
        indexAxis: "y",
        scales: {
          x: { stacked: true, title: { display: true, text: "Phút trung vị" } },
          y: { stacked: true },
        },
      },
    });
  }

  document.getElementById("dt-close-btn").addEventListener("click", () => {
    document.getElementById("dt-modal-backdrop").style.display = "none";
  });
  document.getElementById("dt-modal-backdrop").addEventListener("click", (e) => {
    if (e.target.id === "dt-modal-backdrop") e.target.style.display = "none";
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") document.getElementById("dt-modal-backdrop").style.display = "none";
  });

  // =========================================================================
  // PAGE D1 · TỔNG QUAN
  // =========================================================================
  function renderD1(root) {
    const s = sumOrderStats();
    const ctx = getMonthContextData();
    const cr = s.orders > 0 ? s.can / s.orders : null;
    const lr = s.slaElig > 0 ? s.late / s.slaElig : null;
    const aov = s.gmvCnt > 0 ? s.gmv / s.gmvCnt : null;
    const h34PctTot = s.orders > 0 ? (s.h3 + s.h4) / s.orders : 0;
    const lossRate = s.lossElig > 0 ? s.lossCnt / s.lossElig : 0;

    const lateSub = lr == null ? "" : `${lr >= 0.06 ? "▲ Vượt ngưỡng 6%" : lr >= 0.04 ? "● Theo dõi (4–6%)" : "✓ Đạt (<4%)"} · FOOD >90p, GOOD >24h`;
    const canSub = cr == null ? "" : `${cr >= 0.06 ? "▲ Vượt ngưỡng 6%" : cr >= 0.045 ? "● Cần theo dõi (4,5–6%)" : "✓ Đạt (dưới 4,5%)"}`;

    const nBad = (cr >= 0.06 ? 1 : 0) + (lr >= 0.06 ? 1 : 0) + (h34PctTot >= 0.011 ? 1 : 0);
    const nWarn = (cr >= 0.045 ? 1 : 0) + (lr >= 0.04 ? 1 : 0);
    const alertBg = nBad > 0 ? "#F6E3E3" : nWarn > 0 ? "#FBEEDF" : "#E7F2EB";
    const alertPrefix = nBad > 0 ? "▲ Vượt ngưỡng: " : nWarn > 0 ? "● Cần theo dõi: " : "✓ Vận hành đạt: ";
    const alertMsg = `${alertPrefix}Hủy ${fmtPct(cr, 1)} (ngưỡng 4,5–6%) · Giao trễ ${fmtPct(lr, 1)} (ngưỡng 4–6%) · Hủy sau sẵn sàng ${fmtPct(h34PctTot, 2)} tổng đơn · Lỗ phí giao ${fmtPct(lossRate, 0)} số đơn (vấn đề bảng giá, theo dõi ở D4)`;

    // Dynamic Trend subtitle ignoring Month slicer (matching Tiêu đề D1 Xu hướng)
    let janFeb = 0, marApr = 0;
    for (const r of D.orderCube) {
      if ((STATE.c !== -1 && r[1] !== STATE.c) || (STATE.ch !== -1 && r[2] !== STATE.ch) || (STATE.sg !== -1 && r[3] !== STATE.sg) || (STATE.r !== -1 && r[4] !== STATE.r)) continue;
      if (r[0] === 0 || r[0] === 1) janFeb += r[5];
      if (r[0] === 2 || r[0] === 3) marApr += r[5];
    }
    const gRatio = janFeb > 0 ? (marApr - janFeb) / janFeb : null;
    const trendSubtitle = gRatio == null
      ? "Số đơn và GMV theo thời gian"
      : `Cả kỳ 01–04/2021, không theo bộ lọc Tháng: số đơn ${gRatio >= 0 ? "tăng" : "giảm"} ${fmtPct(Math.abs(gRatio), 0)} từ T3 so với T1–T2 (${fmtInt(janFeb / 2000)}k → ${fmtInt(marApr / 2000)}k đơn/tháng)`;

    // Hub aggregation across selected filters
    const hubMap = new Map();
    for (const r of D.hubCube) {
      if ((STATE.m !== -1 && r[1] !== STATE.m) || (STATE.ch !== -1 && r[2] !== STATE.ch) || (STATE.sg !== -1 && r[3] !== STATE.sg) || (STATE.r !== -1 && r[4] !== STATE.r)) continue;
      const hi = r[0];
      if (!M.hubs[hi] || M.hubs[hi].name === "UNKNOWN") continue;
      let o = hubMap.get(hi);
      if (!o) {
        o = { hi, name: M.hubs[hi].name, city: M.hubs[hi].cityDisp, orders: 0, can: 0, gmv: 0, late: 0, sla: 0, loss: 0, losse: 0 };
        hubMap.set(hi, o);
      }
      o.orders += r[6]; o.can += r[8]; o.gmv += r[9]; o.late += r[11]; o.sla += r[12]; o.loss += r[14]; o.losse += r[15];
    }
    const hubList = Array.from(hubMap.values()).map((h) => {
      const hcr = h.orders > 0 ? h.can / h.orders : 0;
      const hlr = h.sla > 0 ? h.late / h.sla : 0;
      const issues = h.can + h.late;
      const status = h.orders < 1000 ? "Ít dữ liệu" : hcr >= 0.06 || hlr >= 0.06 ? "▲ Vượt ngưỡng" : hcr >= 0.045 || hlr >= 0.04 ? "● Theo dõi" : "✓ Đạt";
      const badgeCls = status.startsWith("▲") ? "badge-bad" : status.startsWith("●") ? "badge-warn" : status.startsWith("✓") ? "badge-good" : "badge-muted";
      return { ...h, cr: hcr, lr: hlr, issues, status, badgeCls };
    });
    hubList.sort((a, b) => b.issues - a.issues);
    const displayedHubs = STATE.d1ShowAllHubs ? hubList : hubList.slice(0, 7);

    // City table
    const cityStats = [];
    for (let ci = 0; ci < M.cities.length; ci++) {
      if (ci === IDX.UNK_C || (STATE.c !== -1 && ci !== STATE.c)) continue;
      const st = sumOrderStats((r) => r[1] === ci);
      if (st.orders > 0) {
        cityStats.push({
          city: M.cityDisplay[ci],
          orders: st.orders,
          gmv: st.gmv,
          canRate: st.can / st.orders,
          lossRate: st.lossElig > 0 ? st.lossCnt / st.lossElig : 0,
        });
      }
    }
    cityStats.sort((a, b) => b.orders - a.orders);

    // Channel type share footer text
    let mktOrd = 0, ownOrd = 0;
    for (const r of D.orderCube) {
      if (!matchGlobal(r[0], r[1], r[2], r[3], r[4])) continue;
      const ctn = M.channelTypes[r[2]];
      if (ctn === "MARKETPLACE") mktOrd += r[5];
      else if (ctn === "OWN CHANNEL") ownOrd += r[5];
    }
    const totChOrd = mktOrd + ownOrd || 1;
    const chShareTxt = `Tỷ trọng số đơn theo loại kênh: MARKETPLACE ${fmtPct(mktOrd / totChOrd, 1)} · OWN CHANNEL ${fmtPct(ownOrd / totChOrd, 1)}`;

    root.innerHTML = `
      <div class="kpi-grid">
        ${kpiCardHtml({ label: "Tổng số đơn hàng", value: fmtInt(s.orders), sub: ctx?.ordSub, subColor: ctx?.ordCol, icon: "ic_orders.png" })}
        ${kpiCardHtml({ label: "Doanh thu hoàn tất (GMV)", value: fmtBRL(s.gmv, 0), sub: ctx?.gmvSub, subColor: ctx?.gmvCol, icon: "ic_revenue.png" })}
        ${kpiCardHtml({ label: "Giá trị đơn TB (AOV)", value: fmtBRL(aov, 1), sub: ctx?.aovSub, icon: "ic_wallet.png" })}
        ${kpiCardHtml({ label: "Tỷ lệ giao trễ SLA", value: fmtPct(lr, 1), valColor: lateColor(lr), sub: lateSub, subColor: lateColor(lr), icon: "ic_clock.png" })}
        ${kpiCardHtml({ label: "Tỷ lệ hủy đơn", value: fmtPct(cr, 1), valColor: cancelColor(cr), sub: canSub, subColor: cancelColor(cr), icon: "ic_cancel.png" })}
      </div>

      <div class="grid-d1-top">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Số đơn và GMV theo ${STATE.d1TrendMode === "month" ? "tháng" : "tuần ISO"}</h3>
              <div class="card-subtitle">${trendSubtitle}</div>
            </div>
            <div class="card-tools">
              <div class="pill-toggle">
                <button type="button" id="d1-tm-month" class="${STATE.d1TrendMode === "month" ? "active" : ""}">Theo tháng</button>
                <button type="button" id="d1-tm-week" class="${STATE.d1TrendMode === "week" ? "active" : ""}">Theo tuần</button>
              </div>
            </div>
          </div>
          <div class="chart-box-tall"><canvas id="d1-trend-chart"></canvas></div>
        </div>

        <div style="display:flex; flex-direction:column; gap:12px;">
          <div class="card" style="flex:1;">
            <div class="card-header">
              <div>
                <h3 class="card-title">Hub cần chú ý theo đơn hủy và trễ</h3>
                <div class="card-subtitle">Di chuột xem tóm tắt (TT) · Bấm vào dòng mở chi tiết Hub (DT)</div>
              </div>
              <button type="button" id="d1-hub-toggle" class="btn-outline" style="padding:3px 8px;font-size:11px;">
                ${STATE.d1ShowAllHubs ? "Chỉ Top 7" : `Xem hết (${hubList.length})`}
              </button>
            </div>
            <div class="tbl-wrap" style="max-height:245px;">
              <table class="bi-table" id="d1-hub-table">
                <thead>
                  <tr><th>Hub</th><th class="num">Số đơn</th><th class="num">Hủy+Trễ</th><th class="num">% Hủy</th><th class="num">% Trễ</th><th>Trạng thái</th></tr>
                </thead>
                <tbody>
                  ${displayedHubs
                    .map(
                      (h) => `
                    <tr class="clickable" data-hi="${h.hi}">
                      <td><strong>${h.name}</strong></td>
                      <td class="num">${fmtInt(h.orders)}</td>
                      <td class="num">${fmtInt(h.issues)}</td>
                      <td class="num" style="font-weight:700;color:${cancelColor(h.cr)}">${fmtPct(h.cr, 1)}</td>
                      <td class="num" style="font-weight:700;color:${lateColor(h.lr)}">${fmtPct(h.lr, 1)}</td>
                      <td><span class="badge ${h.badgeCls}">${h.status}</span></td>
                    </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>
          <div class="alert-banner" style="background:${alertBg}; margin-bottom:0;">
            <span>${alertMsg}</span>
          </div>
        </div>
      </div>

      <div class="grid-d1-bot">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Số đơn và tỷ lệ giao trễ theo hub (hub từ 50 đơn)</h3>
              <div class="card-subtitle">Kích thước bong bóng = GMV · Bấm vào điểm hub để xem chi tiết (DT)</div>
            </div>
          </div>
          <div class="chart-box"><canvas id="d1-scatter-chart"></canvas></div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Doanh thu (GMV) theo loại kênh và ngành hàng</h3>
          </div>
          <div class="chart-box"><canvas id="d1-channel-chart"></canvas></div>
          <div class="chart-footer-note">${chShareTxt}</div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Chỉ số chính theo thành phố</h3>
          </div>
          <div class="tbl-wrap" style="max-height:295px;">
            <table class="bi-table">
              <thead>
                <tr><th>Thành phố</th><th class="num">Số đơn</th><th class="num">GMV (BRL)</th><th class="num">Tỷ lệ hủy</th><th class="num">Lỗ phí giao</th></tr>
              </thead>
              <tbody>
                ${cityStats
                  .map(
                    (c) => `
                  <tr>
                    <td><strong>${c.city}</strong></td>
                    <td class="num">${fmtInt(c.orders)}</td>
                    <td class="num">${fmtBRL(c.gmv, 0)}</td>
                    <td class="num" style="font-weight:700;color:${cancelColor(c.canRate)}">${fmtPct(c.canRate, 1)}</td>
                    <td class="num" style="font-weight:700;color:${lossColor(c.lossRate)}">${fmtPct(c.lossRate, 0)}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
              <tfoot>
                <tr>
                  <td>Tổng (toàn bộ lọc)</td>
                  <td class="num">${fmtInt(s.orders)}</td>
                  <td class="num">${fmtBRL(s.gmv, 0)}</td>
                  <td class="num">${fmtPct(cr, 1)}</td>
                  <td class="num">${fmtPct(lossRate, 0)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    `;

    // Wire events
    document.getElementById("d1-tm-month").onclick = () => { STATE.d1TrendMode = "month"; renderD1(root); };
    document.getElementById("d1-tm-week").onclick = () => { STATE.d1TrendMode = "week"; renderD1(root); };
    document.getElementById("d1-hub-toggle").onclick = () => { STATE.d1ShowAllHubs = !STATE.d1ShowAllHubs; renderD1(root); };
    root.querySelectorAll("#d1-hub-table tbody tr").forEach((tr) => {
      const hi = parseInt(tr.dataset.hi, 10);
      tr.addEventListener("mouseenter", (e) => showHubTooltip(hi, e));
      tr.addEventListener("mousemove", positionTooltip);
      tr.addEventListener("mouseleave", hideTooltip);
      tr.addEventListener("click", () => openHubDetailModal(hi));
    });

    // Chart 1: D1 Trend (Month or Week, ignores Month slicer per DAX subtitle)
    if (STATE.d1TrendMode === "month") {
      const ms = [0, 1, 2, 3];
      const lbls = ms.map((i) => M.monthLabels[i]);
      const ords = ms.map((mi) => {
        let v = 0;
        for (const r of D.orderCube) if (r[0] === mi && (STATE.c === -1 || r[1] === STATE.c) && (STATE.ch === -1 || r[2] === STATE.ch) && (STATE.sg === -1 || r[3] === STATE.sg) && (STATE.r === -1 || r[4] === STATE.r)) v += r[5];
        return v;
      });
      const gmvs = ms.map((mi) => {
        let v = 0;
        for (const r of D.orderCube) if (r[0] === mi && (STATE.c === -1 || r[1] === STATE.c) && (STATE.ch === -1 || r[2] === STATE.ch) && (STATE.sg === -1 || r[3] === STATE.sg) && (STATE.r === -1 || r[4] === STATE.r)) v += r[8];
        return v;
      });
      makeChart("d1-trend-chart", {
        type: "bar",
        data: {
          labels: lbls,
          datasets: [
            {
              label: "Tổng số đơn",
              data: ords,
              backgroundColor: ms.map((mi) => (STATE.m === -1 || STATE.m === mi ? COLORS.blue : "#CBD5E1")),
              borderRadius: 6,
              order: 1,
              yAxisID: "y",
            },
            {
              label: "Doanh thu hoàn tất (GMV)",
              data: gmvs,
              type: "line",
              borderColor: COLORS.teal,
              backgroundColor: COLORS.teal,
              borderWidth: 3,
              pointRadius: 5,
              tension: 0.25,
              order: 0,
              yAxisID: "y1",
            },
          ],
        },
        options: {
          scales: {
            y: { beginAtZero: true, title: { display: true, text: "Số đơn" } },
            y1: { beginAtZero: true, position: "right", grid: { drawOnChartArea: false }, title: { display: true, text: "GMV (BRL)" } },
          },
        },
      });
    } else {
      const wOrds = new Array(N_ACTIVE_WEEKS).fill(0);
      const wGmvs = new Array(N_ACTIVE_WEEKS).fill(0);
      for (const r of D.weeklyCube) {
        if (r[0] >= N_ACTIVE_WEEKS) continue;
        if ((STATE.c !== -1 && r[2] !== STATE.c) || (STATE.ch !== -1 && r[3] !== STATE.ch) || (STATE.sg !== -1 && r[4] !== STATE.sg) || (STATE.r !== -1 && r[5] !== STATE.r)) continue;
        wOrds[r[0]] += r[7];
        wGmvs[r[0]] += r[10];
      }
      makeChart("d1-trend-chart", {
        type: "bar",
        data: {
          labels: ACTIVE_WEEKS,
          datasets: [
            { label: "Tổng số đơn", data: wOrds, backgroundColor: COLORS.blue, borderRadius: 4, order: 1, yAxisID: "y" },
            { label: "GMV (BRL)", data: wGmvs, type: "line", borderColor: COLORS.teal, backgroundColor: COLORS.teal, borderWidth: 2.5, pointRadius: 3, order: 0, yAxisID: "y1" },
          ],
        },
        options: {
          scales: {
            y: { beginAtZero: true },
            y1: { beginAtZero: true, position: "right", grid: { drawOnChartArea: false } },
          },
        },
      });
    }

    // Chart 2: Hub Scatter (orders >= 50)
    const scHubs = hubList.filter((h) => h.orders >= 50);
    const maxGmv = Math.max(...scHubs.map((h) => h.gmv), 1);
    makeChart("d1-scatter-chart", {
      type: "bubble",
      data: {
        datasets: [
          {
            label: "Hub (>= 50 đơn)",
            data: scHubs.map((h) => ({
              x: h.orders,
              y: +(h.lr * 100).toFixed(2),
              r: Math.max(5, Math.min(20, Math.sqrt(h.gmv / maxGmv) * 18)),
              _hub: h,
            })),
            backgroundColor: scHubs.map((h) => {
              const col = h.status.startsWith("▲") ? COLORS.bad : h.status.startsWith("●") ? COLORS.warn : h.status.startsWith("✓") ? COLORS.good : COLORS.slate;
              return col + "BB";
            }),
            borderColor: scHubs.map((h) => (h.status.startsWith("▲") ? COLORS.bad : h.status.startsWith("●") ? COLORS.warn : h.status.startsWith("✓") ? COLORS.good : COLORS.slate)),
            borderWidth: 1.5,
          },
        ],
      },
      options: {
        onClick: (_, els) => {
          if (els.length > 0) {
            const pt = scHubs[els[0].index];
            if (pt) openHubDetailModal(pt.hi);
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const h = ctx.raw._hub;
                return `${h.name} (${h.city}): ${fmtInt(h.orders)} đơn · Trễ SLA ${fmtPct(h.lr, 1)} · GMV ${fmtBRL(h.gmv, 0)}`;
              },
            },
          },
        },
        scales: {
          x: { title: { display: true, text: "Số đơn" } },
          y: { title: { display: true, text: "% Giao trễ SLA" } },
        },
      },
    });

    // Chart 3: Channel type x Segment horizontal bar
    const chCats = ["MARKETPLACE", "OWN CHANNEL"];
    const segCats = ["FOOD", "GOOD"];
    const chData = {};
    for (const ct of chCats) for (const sg of segCats) chData[`${ct}|${sg}`] = 0;
    for (const r of D.orderCube) {
      if (!matchGlobal(r[0], r[1], r[2], r[3], r[4])) continue;
      const ct = M.channelTypes[r[2]], sg = M.segments[r[3]];
      if (chData[`${ct}|${sg}`] != null) chData[`${ct}|${sg}`] += r[8];
    }
    makeChart("d1-channel-chart", {
      type: "bar",
      data: {
        labels: chCats,
        datasets: [
          { label: "FOOD", data: chCats.map((c) => chData[`${c}|FOOD`]), backgroundColor: COLORS.blue, borderRadius: 5 },
          { label: "GOOD", data: chCats.map((c) => chData[`${c}|GOOD`]), backgroundColor: COLORS.teal, borderRadius: 5 },
        ],
      },
      options: {
        indexAxis: "y",
        scales: { x: { beginAtZero: true, title: { display: true, text: "GMV hoàn tất (BRL)" } } },
      },
    });
  }

  // =========================================================================
  // PAGE D2 · DOANH THU VÀ THANH TOÁN
  // =========================================================================
  function renderD2(root) {
    // 1. Order GMV & AOV stats (without payment group slicer since fact_payment -> dim_payment)
    const ordStats = sumOrderStats();

    // 2. Payment stats respecting pg slicer
    let payCnt = 0, paidAmt = 0, payFee = 0, netPay = 0, cbCnt = 0, cbAmt = 0;
    const matrixMap = new Map(); // (pg, pm) -> { PAID:[cnt,cb], AWAITING:[...], CHARGEBACK:[...] }
    for (const r of D.paymentCube) {
      const [pgi, pmi, psi, mi, ci, chi, sgi, cnt, paid, fee, net, cb, cbv] = r;
      if (!matchGlobalNoRain(mi, ci, chi, sgi)) continue;
      if (STATE.pg !== -1 && pgi !== STATE.pg) continue;
      payCnt += cnt; paidAmt += paid; payFee += fee; netPay += net; cbCnt += cb; cbAmt += cbv;
      const key = `${pgi}|${pmi}`;
      let obj = matrixMap.get(key);
      if (!obj) {
        obj = { group: M.payGroups[pgi], method: M.payMethods[pmi], totCnt: 0, totCb: 0, st: {} };
        matrixMap.set(key, obj);
      }
      const stLbl = M.payStatuses[psi];
      obj.st[stLbl] = (obj.st[stLbl] || 0) + cnt;
      obj.totCnt += cnt;
      obj.totCb += cb;
    }

    // Split pay exact counts
    let splitOrders = 0, payOrders = 0;
    if (STATE.pg === -1) {
      for (const [k, v] of Object.entries(D.splitCube)) {
        const [mi, ci, chi, sgi] = k.split("|").map(Number);
        if (!matchGlobalNoRain(mi, ci, chi, sgi)) continue;
        splitOrders += v[0]; payOrders += v[1];
      }
    } else {
      for (const [k, v] of Object.entries(D.splitPgCube)) {
        const [mi, ci, chi, sgi, pgi] = k.split("|").map(Number);
        if (!matchGlobalNoRain(mi, ci, chi, sgi) || pgi !== STATE.pg) continue;
        splitOrders += v[0]; payOrders += v[1];
      }
    }
    const splitRate = payOrders > 0 ? splitOrders / payOrders : 0;
    const cbRate = payCnt > 0 ? cbCnt / payCnt : 0;

    root.innerHTML = `
      <div class="kpi-grid">
        ${kpiCardHtml({ label: "Tổng giá trị PAID", value: fmtBRL(paidAmt, 0), sub: ordStats.gmv > 0 ? `Bằng ${fmtPct(paidAmt / ordStats.gmv, 0)} GMV hoàn tất · PAID gồm mọi đơn` : "", icon: "ic_wallet.png" })}
        ${kpiCardHtml({ label: "Doanh thu thuần thanh toán", value: fmtBRL(netPay, 0), sub: paidAmt > 0 ? `Còn ${fmtPct(netPay / paidAmt, 1)} tiền thu PAID sau phí` : "", icon: "ic_revenue.png" })}
        ${kpiCardHtml({ label: "Tổng phí cổng thanh toán", value: fmtBRL(payFee, 0), sub: paidAmt > 0 ? `Bằng ${fmtPct(payFee / paidAmt, 2)} tiền thu PAID` : "", icon: "ic_orders.png" })}
        ${kpiCardHtml({ label: "Đơn tách thanh toán", value: fmtPct(splitRate, 1), sub: `${fmtInt(splitOrders)} đơn trả bằng từ 2 giao dịch trở lên`, icon: "ic_check.png" })}
        ${kpiCardHtml({ label: "Số ca chargeback", value: fmtInt(cbCnt), valColor: cbRate >= 0.005 ? COLORS.bad : COLORS.navy, sub: `${fmtPct(cbRate, 2)} lượt thanh toán · ${fmtBRL(cbAmt, 0)} bị đòi hoàn`, subColor: cbRate >= 0.005 ? COLORS.bad : COLORS.warn, icon: "ic_cancel.png" })}
      </div>

      <div class="grid-d2-top">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Top 10 kênh bán theo GMV (Pareto)</h3></div>
          <div class="chart-box"><canvas id="d2-pareto-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Doanh thu (GMV) và AOV theo gói dịch vụ</h3></div>
          <div class="chart-box"><canvas id="d2-tier-chart"></canvas></div>
        </div>
      </div>

      <div class="grid-d2-bot">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Top 10 thương hiệu theo GMV</h3></div>
          <div class="chart-box"><canvas id="d2-brand-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Tiền thu PAID và số ca chargeback theo tuần</h3></div>
          <div class="chart-box"><canvas id="d2-weekly-pay-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Đối soát giao dịch theo phương thức và trạng thái</h3></div>
          <div class="tbl-wrap" style="max-height:290px;">
            <table class="bi-table">
              <thead>
                <tr><th>Nhóm</th><th>Phương thức</th><th class="num">PAID</th><th class="num">WAIT</th><th class="num">CB</th><th class="num">Tổng</th><th class="num">% CB</th></tr>
              </thead>
              <tbody>
                ${Array.from(matrixMap.values())
                  .sort((a, b) => b.totCnt - a.totCnt)
                  .map((x) => {
                    const r = x.totCnt > 0 ? x.totCb / x.totCnt : 0;
                    const shortGrp = x.group.replace("Voucher & Benefit", "Voucher");
                    return `
                    <tr>
                      <td><strong>${shortGrp}</strong></td>
                      <td style="font-size:11px;">${x.method}</td>
                      <td class="num">${fmtInt(x.st.PAID || 0)}</td>
                      <td class="num">${fmtInt(x.st.AWAITING || 0)}</td>
                      <td class="num">${fmtInt(x.st.CHARGEBACK || 0)}</td>
                      <td class="num"><strong>${fmtInt(x.totCnt)}</strong></td>
                      <td class="num" style="background:${cbBg(r)};font-weight:700">${fmtPct(r, 2)}</td>
                    </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    // Chart 1: Top 10 Channels Pareto
    const chGmv = new Array(M.channels.length).fill(0);
    for (const r of D.channelCube) {
      const [cIdxI, mi, ci, sgi, ri, , gmv] = r;
      if ((STATE.m !== -1 && mi !== STATE.m) || (STATE.c !== -1 && ci !== STATE.c) || (STATE.sg !== -1 && sgi !== STATE.sg) || (STATE.r !== -1 && ri !== STATE.r)) continue;
      if (STATE.ch !== -1 && M.channelTypeOfCh && M.channelTypeOfCh[cIdxI] !== STATE.ch) continue;
      chGmv[cIdxI] += gmv;
    }
    const chSorted = chGmv
      .map((g, i) => ({ name: M.channels[i], gmv: g }))
      .filter((x) => x.gmv > 0 && x.name !== "UNKNOWN")
      .sort((a, b) => b.gmv - a.gmv);
    const totalChGmv = chSorted.reduce((s, x) => s + x.gmv, 0) || 1;
    const top10Ch = chSorted.slice(0, 10);
    let cum = 0;
    const paretoPct = top10Ch.map((x) => {
      cum += x.gmv;
      return +((cum / totalChGmv) * 100).toFixed(1);
    });
    makeChart("d2-pareto-chart", {
      type: "bar",
      data: {
        labels: top10Ch.map((x) => x.name),
        datasets: [
          { label: "GMV (BRL)", data: top10Ch.map((x) => x.gmv), backgroundColor: COLORS.teal, borderRadius: 5, order: 1, yAxisID: "y" },
          { label: "GMV lũy kế Pareto %", data: paretoPct, type: "line", borderColor: COLORS.purple, backgroundColor: COLORS.purple, borderWidth: 2.5, pointRadius: 4, order: 0, yAxisID: "y1" },
        ],
      },
      options: {
        scales: {
          y: { beginAtZero: true },
          y1: { beginAtZero: true, max: 105, position: "right", grid: { drawOnChartArea: false }, ticks: { callback: (v) => v + "%" } },
        },
      },
    });

    // Chart 2: Plan Tier GMV & AOV (matching exact dim_store.plan_tier values)
    const tierOrder = ["Unconfigured", "Free (0 BRL)", "Basic (0.01-20 BRL)", "Standard (20-39 BRL)", "Premium (>=39 BRL)"];
    const tierAgg = tierOrder
      .map((t) => {
        const pti = M.planTiers.indexOf(t);
        if (pti < 0) return { name: t, gmv: 0, aov: 0 };
        let gmv = 0, cnt = 0;
        for (const r of D.planTierCube) {
          if (r[0] !== pti || !matchGlobalNoRain(r[1], r[2], r[3], r[4])) continue;
          gmv += r[6]; cnt += r[7];
        }
        return { name: t, gmv, aov: cnt > 0 ? gmv / cnt : 0 };
      })
      .filter((x) => x.gmv > 0);
    makeChart("d2-tier-chart", {
      type: "bar",
      data: {
        labels: tierAgg.map((x) => x.name),
        datasets: [
          { label: "GMV (BRL)", data: tierAgg.map((x) => x.gmv), backgroundColor: COLORS.blue, borderRadius: 6, order: 1, yAxisID: "y" },
          { label: "AOV (BRL)", data: tierAgg.map((x) => +x.aov.toFixed(1)), type: "line", borderColor: COLORS.warn, backgroundColor: COLORS.warn, borderWidth: 2.5, pointRadius: 5, order: 0, yAxisID: "y1" },
        ],
      },
      options: {
        scales: {
          y: { beginAtZero: true },
          y1: { beginAtZero: true, position: "right", grid: { drawOnChartArea: false } },
        },
      },
    });

    // Chart 3: Top 10 Brands
    const brGmv = new Array(M.brands.length).fill(0);
    for (const r of D.brandCube) {
      if (!matchGlobalNoRain(r[1], r[2], r[3], r[4])) continue;
      brGmv[r[0]] += r[6];
    }
    const topBrands = brGmv
      .map((g, i) => ({ name: M.brands[i], gmv: g }))
      .filter((x) => x.gmv > 0)
      .sort((a, b) => b.gmv - a.gmv)
      .slice(0, 10);
    makeChart("d2-brand-chart", {
      type: "bar",
      data: {
        labels: topBrands.map((x) => x.name),
        datasets: [{ label: "GMV (BRL)", data: topBrands.map((x) => x.gmv), backgroundColor: COLORS.teal, borderRadius: 5 }],
      },
      options: { indexAxis: "y", plugins: { legend: { display: false } } },
    });

    // Chart 4: Weekly PAID & Chargeback (trimmed to ACTIVE_WEEKS <= 2021-W17)
    const wPaid = new Array(N_ACTIVE_WEEKS).fill(0);
    const wCb = new Array(N_ACTIVE_WEEKS).fill(0);
    for (const r of D.paymentWeekly) {
      const [wi, mi, ci, chi, sgi, pgi, pa, cbc] = r;
      if (wi >= N_ACTIVE_WEEKS) continue;
      if (!matchGlobalNoRain(mi, ci, chi, sgi)) continue;
      if (STATE.pg !== -1 && pgi !== STATE.pg) continue;
      wPaid[wi] += pa; wCb[wi] += cbc;
    }
    makeChart("d2-weekly-pay-chart", {
      type: "bar",
      data: {
        labels: ACTIVE_WEEKS,
        datasets: [
          { label: "Giá trị thanh toán PAID", data: wPaid, backgroundColor: COLORS.blue, borderRadius: 4, order: 1, yAxisID: "y" },
          { label: "Số ca Chargeback", data: wCb, type: "line", borderColor: COLORS.bad, backgroundColor: COLORS.bad, borderWidth: 2, pointRadius: 3.5, order: 0, yAxisID: "y1" },
        ],
      },
      options: {
        scales: {
          y: { beginAtZero: true },
          y1: { beginAtZero: true, position: "right", grid: { drawOnChartArea: false } },
        },
      },
    });
  }

  // =========================================================================
  // PAGE D3 · VÒNG ĐỜI VÀ HỦY ĐƠN
  // =========================================================================
  function renderD3(root) {
    let orders = 0, fin = 0, can = 0, late = 0, slaElig = 0, fLate = 0, fSla = 0, gLate = 0, gSla = 0, h34 = 0, h34Gmv = 0;
    for (const r of D.d3OrderCube) {
      if (!matchGlobal(r[0], r[1], r[2], r[3], r[4])) continue;
      if (STATE.pk !== -1 && r[5] !== STATE.pk) continue;
      orders += r[6]; fin += r[7]; can += r[8]; late += r[9]; slaElig += r[10];
      fLate += r[11]; fSla += r[12]; gLate += r[13]; gSla += r[14]; h34 += r[15]; h34Gmv += r[16];
    }

    // Also H1..H4 breakdown from orderCube when pk == -1 or from stage ratios
    const sAll = sumOrderStats();

    // Stage medians & Cycle P50/P90
    const collectHists = (segFilter, stageIdx) =>
      D.d3StageHists
        .filter(
          (r) =>
            (segFilter == null || r[0] === segFilter) &&
            (STATE.pk === -1 || r[1] === STATE.pk) &&
            (STATE.m === -1 || r[2] === STATE.m) &&
            (STATE.c === -1 || r[3] === STATE.c) &&
            (STATE.ch === -1 || r[4] === STATE.ch)
        )
        .map((r) => r[5][stageIdx]);

    const sgArg = STATE.sg !== -1 ? STATE.sg : null;
    const medCycle = evalHistQuantile(collectHists(sgArg, 0), 0.5);
    const p90Cycle = evalHistQuantile(collectHists(sgArg, 0), 0.9);

    const lateAll = slaElig > 0 ? late / slaElig : null;
    const lateFood = fSla > 0 ? fLate / fSla : null;
    const lateGood = gSla > 0 ? gLate / gSla : null;
    const h34PctTot = orders > 0 ? h34 / orders : null;
    const h34PctCan = can > 0 ? h34 / can : null;

    // 4 stages by FOOD and GOOD
    const fStages = [1, 2, 3, 4].map((si) => evalHistQuantile(collectHists(IDX.FOOD, si), 0.5) || 0);
    const gStages = [1, 2, 3, 4].map((si) => evalHistQuantile(collectHists(IDX.GOOD, si), 0.5) || 0);

    const top2Name = (vals) => {
      const names = ["Chờ xác nhận", "Chuẩn bị", "Điều phối", "Vận chuyển"];
      return vals
        .map((v, i) => ({ n: names[i], v, i }))
        .filter((x) => x.v > 0)
        .sort((a, b) => b.v - a.v)
        .slice(0, 2)
        .sort((a, b) => a.i - b.i)
        .map((x) => x.n)
        .join(" & ");
    };
    const subStages = `Trung vị 4 chặng: ${STATE.sg !== IDX.GOOD ? `FOOD chậm nhất ở ${top2Name(fStages)}` : ""}${STATE.sg === -1 ? ", " : ""}${STATE.sg !== IDX.FOOD ? `GOOD ở ${top2Name(gStages)}` : ""}`;

    // Heatmap Dow x Daypart/Hour
    const dowLabels = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const dowVn = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"];
    const dpCols = ["Late Night (00-05h)", "Morning (06-10h)", "Lunch Peak (11-14h)", "Afternoon (15-17h)", "Dinner Peak (18-23h)"];

    const heatMode = STATE.d3StageMode;
    const colKeys = heatMode === "daypart" ? dpCols : Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}h`);
    const gridCounts = {};
    let maxCell = 1;
    for (const r of D.d3HourCube) {
      const [dowi, dpi, hbrt, mi, ci, chi, sgi, ri, pki, cnt] = r;
      if (!matchGlobal(mi, ci, chi, sgi, ri)) continue;
      if (STATE.pk !== -1 && pki !== STATE.pk) continue;
      const dn = M.dows[dowi];
      const di = dowLabels.indexOf(dn);
      if (di < 0) continue;
      const colK = heatMode === "daypart" ? M.dayparts[dpi] : `${String(hbrt).padStart(2, "0")}h`;
      const k = `${di}|${colK}`;
      gridCounts[k] = (gridCounts[k] || 0) + cnt;
      if (gridCounts[k] > maxCell) maxCell = gridCounts[k];
    }

    root.innerHTML = `
      <div class="kpi-grid">
        ${kpiCardHtml({ label: "Chu kỳ đơn trung vị", value: fmtMin(medCycle, 0), sub: p90Cycle != null ? `P90: ${fmtMin(p90Cycle, 0)}` : "", icon: "ic_clock.png" })}
        ${kpiCardHtml({ label: "Tỷ lệ giao trễ chung", value: fmtPct(lateAll, 1), valColor: lateColor(lateAll), icon: "ic_truck.png" })}
        ${kpiCardHtml({ label: "Trễ ngành FOOD (>90p)", value: fmtPct(lateFood, 1), valColor: lateColor(lateFood), icon: "ic_cancel.png" })}
        ${kpiCardHtml({ label: "Trễ ngành GOOD (>24h)", value: fmtPct(lateGood, 1), valColor: lateColor(lateGood), icon: "ic_cancel.png" })}
        ${kpiCardHtml({ label: "Hủy sau sẵn sàng (% tổng đơn)", value: fmtPct(h34PctTot, 2), valColor: h34PctTot >= 0.011 ? COLORS.bad : COLORS.good, sub: `${fmtPct(h34PctCan, 1)} đơn hủy · ${fmtBRL(h34Gmv, 0)} thất thoát`, icon: "ic_revenue.png" })}
      </div>

      <div class="grid-d3">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Thời gian trung vị 4 chặng theo ngành hàng (phút)</h3>
              <div class="card-subtitle">${subStages}</div>
            </div>
          </div>
          <div class="chart-box"><canvas id="d3-stages-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Tỷ lệ giao trễ SLA và hủy đơn theo tuần</h3></div>
          <div class="chart-box"><canvas id="d3-weekly-chart"></canvas></div>
        </div>
      </div>

      <div class="grid-d3">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Đơn hủy theo chặng (H1–H4)</h3></div>
          <div class="chart-box"><canvas id="d3-cancel-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Mật độ đơn hàng theo thứ và khung giờ (BRT)</h3>
            <div class="pill-toggle">
              <button type="button" id="d3-hm-dp" class="${heatMode === "daypart" ? "active" : ""}">5 Khung giờ</button>
              <button type="button" id="d3-hm-hr" class="${heatMode === "hour" ? "active" : ""}">24 Giờ chi tiết</button>
            </div>
          </div>
          <div class="tbl-wrap" style="max-height:285px;">
            <table class="bi-table">
              <thead>
                <tr>
                  <th>Thứ</th>
                  ${colKeys.map((c) => `<th class="num">${c.replace(" (00-05h)", "").replace(" (06-10h)", "").replace(" (11-14h)", "").replace(" (15-17h)", "").replace(" (18-23h)", "")}</th>`).join("")}
                </tr>
              </thead>
              <tbody>
                ${dowVn
                  .map(
                    (dn, di) => `
                  <tr>
                    <td><strong>${dn}</strong></td>
                    ${colKeys
                      .map((ck) => {
                        const val = gridCounts[`${di}|${ck}`] || 0;
                        const alpha = val > 0 ? Math.min(0.85, 0.08 + (val / maxCell) * 0.78) : 0;
                        const bg = val > 0 ? `rgba(37, 99, 235, ${alpha.toFixed(2)})` : "#fff";
                        const col = alpha > 0.5 ? "#fff" : "#0F172A";
                        return `<td class="num" style="background:${bg};color:${col};font-weight:600">${fmtInt(val)}</td>`;
                      })
                      .join("")}
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById("d3-hm-dp").onclick = () => { STATE.d3StageMode = "daypart"; renderD3(root); };
    document.getElementById("d3-hm-hr").onclick = () => { STATE.d3StageMode = "hour"; renderD3(root); };

    // Chart 1: 4 stages by Segment
    const activeSegs = STATE.sg === IDX.FOOD ? ["FOOD"] : STATE.sg === IDX.GOOD ? ["GOOD"] : ["FOOD", "GOOD"];
    const getSegArr = (idx) => activeSegs.map((s) => (s === "FOOD" ? fStages[idx] : gStages[idx]));
    makeChart("d3-stages-chart", {
      type: "bar",
      data: {
        labels: activeSegs,
        datasets: [
          { label: "1. Xác nhận", data: getSegArr(0), backgroundColor: COLORS.sky },
          { label: "2. Chuẩn bị", data: getSegArr(1), backgroundColor: COLORS.teal },
          { label: "3. Điều phối", data: getSegArr(2), backgroundColor: COLORS.warn },
          { label: "4. Vận chuyển", data: getSegArr(3), backgroundColor: COLORS.navy },
        ],
      },
      options: {
        indexAxis: "y",
        scales: { x: { stacked: true, title: { display: true, text: "Phút trung vị" } }, y: { stacked: true } },
      },
    });

    // Chart 2: Weekly Late & Cancel (trimmed to ACTIVE_WEEKS <= 2021-W17)
    const wOrd = new Array(N_ACTIVE_WEEKS).fill(0), wCan = new Array(N_ACTIVE_WEEKS).fill(0), wLate = new Array(N_ACTIVE_WEEKS).fill(0), wSla = new Array(N_ACTIVE_WEEKS).fill(0);
    for (const r of D.weeklyCube) {
      if (r[0] >= N_ACTIVE_WEEKS) continue;
      if (!matchGlobal(r[1], r[2], r[3], r[4], r[5])) continue;
      wOrd[r[0]] += r[7]; wCan[r[0]] += r[9]; wLate[r[0]] += r[11]; wSla[r[0]] += r[12];
    }
    makeChart("d3-weekly-chart", {
      type: "line",
      data: {
        labels: ACTIVE_WEEKS,
        datasets: [
          { label: "Tỷ lệ giao trễ SLA (%)", data: wLate.map((v, i) => (wSla[i] > 0 ? +((v / wSla[i]) * 100).toFixed(2) : null)), borderColor: COLORS.warn, backgroundColor: COLORS.warn, borderWidth: 2.5, tension: 0.25 },
          { label: "Tỷ lệ hủy đơn (%)", data: wCan.map((v, i) => (wOrd[i] > 0 ? +((v / wOrd[i]) * 100).toFixed(2) : null)), borderColor: COLORS.bad, backgroundColor: COLORS.bad, borderWidth: 2.5, tension: 0.25 },
        ],
      },
      options: { scales: { y: { beginAtZero: true, ticks: { callback: (v) => v + "%" } } } },
    });

    // Chart 3: Cancels by stage H1..H4
    const hVals = [sAll.h1, sAll.h2, sAll.h3, sAll.h4];
    makeChart("d3-cancel-chart", {
      type: "bar",
      data: {
        labels: ["H1: Trước xác nhận", "H2: Đang chuẩn bị", "H3: Sau sẵn sàng / lấy hàng", "H4: Giai đoạn giao"],
        datasets: [{
          label: "Số đơn hủy",
          data: hVals,
          backgroundColor: [COLORS.slate, COLORS.warn, "#EA580C", COLORS.bad],
          borderRadius: 6,
        }],
      },
      options: { indexAxis: "y", plugins: { legend: { display: false } } },
    });
  }

  // =========================================================================
  // PAGE D4 · GIAO VẬN VÀ ĐỘI TÀI XẾ
  // =========================================================================
  function renderD4(root) {
    let delCnt = 0, distSum = 0, distCnt = 0;
    const distBandModal = {}; // `${dbi}|${modi}` -> cnt
    const contractStatus = {}; // `${dti}|${status}` -> cnt
    for (const r of D.deliveryCube) {
      const [mi, ci, chi, sgi, ri, modi, dti, dbi, cnt, deliv, can, dling, dsum, dcnt] = r;
      if (!matchGlobal(mi, ci, chi, sgi, ri)) continue;
      if (STATE.mod !== -1 && modi !== STATE.mod) continue;
      delCnt += cnt; distSum += dsum; distCnt += dcnt;
      distBandModal[`${dbi}|${modi}`] = (distBandModal[`${dbi}|${modi}`] || 0) + cnt;
      contractStatus[`${dti}|DELIVERED`] = (contractStatus[`${dti}|DELIVERED`] || 0) + deliv;
      contractStatus[`${dti}|CANCELLED`] = (contractStatus[`${dti}|CANCELLED`] || 0) + can;
      contractStatus[`${dti}|DELIVERING`] = (contractStatus[`${dti}|DELIVERING`] || 0) + dling;
    }

    let mgnSum = 0, lossCnt = 0, lossElig = 0;
    for (const r of D.d4OrderCube) {
      const [mi, ci, chi, sgi, ri, modi, , , mgn, lcnt, lelig] = r;
      if (!matchGlobal(mi, ci, chi, sgi, ri)) continue;
      if (STATE.mod !== -1 && modi !== STATE.mod) continue;
      mgnSum += mgn; lossCnt += lcnt; lossElig += lelig;
    }

    const dKey = `${STATE.m}|${STATE.c}|${STATE.ch}|${STATE.sg}|${STATE.r}|${STATE.mod}`;
    const activeDrivers = D.driverCntExact[dKey] || 0;
    const opdWeekly = D.weeklyOpdExact[dKey];
    const avgDist = distCnt > 0 ? distSum / distCnt : null;
    const avgMargin = lossElig > 0 ? mgnSum / lossElig : null;
    const lossRate = lossElig > 0 ? lossCnt / lossElig : null;

    // Hub table
    const hubMap = new Map();
    for (const r of D.hubCube) {
      if ((STATE.m !== -1 && r[1] !== STATE.m) || (STATE.ch !== -1 && r[2] !== STATE.ch) || (STATE.sg !== -1 && r[3] !== STATE.sg) || (STATE.r !== -1 && r[4] !== STATE.r) || (STATE.mod !== -1 && r[5] !== STATE.mod)) continue;
      const hi = r[0];
      if (!M.hubs[hi] || M.hubs[hi].name === "UNKNOWN") continue;
      if (STATE.c !== -1 && M.hubs[hi].city !== M.cities[STATE.c]) continue;
      let h = hubMap.get(hi);
      if (!h) { h = { hi, name: M.hubs[hi].name, city: M.hubs[hi].cityDisp, orders: 0, mgn: 0, loss: 0, losse: 0 }; hubMap.set(hi, h); }
      h.orders += r[6]; h.mgn += r[13]; h.loss += r[14]; h.losse += r[15];
    }
    const topLossHubs = Array.from(hubMap.values()).sort((a, b) => b.loss - a.loss).slice(0, 10);

    root.innerHTML = `
      <div class="kpi-grid">
        ${kpiCardHtml({ label: "Tổng lượt giao hàng", value: fmtInt(delCnt), icon: "ic_truck.png" })}
        ${kpiCardHtml({ label: "Tài xế có chuyến", value: fmtInt(activeDrivers), sub: opdWeekly != null ? `TB tuần: ${fmtDec(opdWeekly, 1)} đơn/tài xế` : "", icon: "ic_orders.png" })}
        ${kpiCardHtml({ label: "Khoảng cách giao TB", value: avgDist != null ? `${fmtDec(avgDist, 1)} km` : "—", icon: "ic_clock.png" })}
        ${kpiCardHtml({ label: "Biên phí giao TB / đơn", value: fmtBRL(avgMargin, 1), valColor: avgMargin < 0 ? COLORS.bad : COLORS.good, icon: "ic_wallet.png" })}
        ${kpiCardHtml({ label: "Tỷ lệ đơn lỗ phí giao", value: fmtPct(lossRate, 0), valColor: lossColor(lossRate), icon: "ic_cancel.png" })}
      </div>

      <div class="grid-d4-top">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Phí thu, chi phí giao và tỷ lệ lỗ theo ${STATE.d4RegionMode === "region" ? "vùng" : "thành phố"}</h3>
            <div class="pill-toggle">
              <button type="button" id="d4-rg-btn" class="${STATE.d4RegionMode === "region" ? "active" : ""}">Vùng</button>
              <button type="button" id="d4-ct-btn" class="${STATE.d4RegionMode === "city" ? "active" : ""}">Thành phố</button>
            </div>
          </div>
          <div class="chart-box"><canvas id="d4-region-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Lượt giao hàng theo nhóm khoảng cách và phương tiện</h3></div>
          <div class="chart-box"><canvas id="d4-dist-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Tỷ lệ lỗ phí giao và đơn giao nhiều lần theo tuần</h3></div>
          <div class="chart-box"><canvas id="d4-weekly-chart"></canvas></div>
        </div>
      </div>

      <div class="grid-d2-bot">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Tỷ lệ hoàn tất giao hàng theo loại hợp đồng tài xế</h3></div>
          <div class="chart-box"><canvas id="d4-contract-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Thời gian vận chuyển trung vị theo loại tài xế (phút)</h3></div>
          <div class="chart-box"><canvas id="d4-transit-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Top 10 hub lỗ phí giao</h3></div>
          <div class="tbl-wrap" style="max-height:285px;">
            <table class="bi-table" id="d4-hub-table">
              <thead><tr><th>Hub</th><th>Thành phố</th><th class="num">Số đơn</th><th class="num">Biên TB</th><th class="num">% Lỗ</th></tr></thead>
              <tbody>
                ${topLossHubs
                  .map((h) => {
                    const lr = h.losse > 0 ? h.loss / h.losse : 0;
                    const mb = h.losse > 0 ? h.mgn / h.losse : 0;
                    return `<tr class="clickable" data-hi="${h.hi}"><td><strong>${h.name}</strong></td><td>${h.city}</td><td class="num">${fmtInt(h.orders)}</td><td class="num">${fmtBRL(mb, 1)}</td><td class="num" style="font-weight:700;color:${lossColor(lr)}">${fmtPct(lr, 0)}</td></tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById("d4-rg-btn").onclick = () => { STATE.d4RegionMode = "region"; renderD4(root); };
    document.getElementById("d4-ct-btn").onclick = () => { STATE.d4RegionMode = "city"; renderD4(root); };
    root.querySelectorAll("#d4-hub-table tbody tr").forEach((tr) => {
      const hi = parseInt(tr.dataset.hi, 10);
      tr.addEventListener("mouseenter", (e) => showHubTooltip(hi, e));
      tr.addEventListener("mousemove", positionTooltip);
      tr.addEventListener("mouseleave", hideTooltip);
      tr.addEventListener("click", () => openHubDetailModal(hi));
    });

    // Chart 1: Fee/Cost/Loss by Region or City (respects modal slicer via proportional/direct d4OrderCube!)
    const grpKeys = STATE.d4RegionMode === "region" ? ["Sudeste", "Sul"] : M.cities.filter((c) => c !== "UNKNOWN");
    const grpLabels = STATE.d4RegionMode === "region" ? ["Sudeste", "Sul"] : M.cityDisplay.filter((c) => c !== "Unknown");
    const grpStats = grpKeys.map((gk) => {
      let fee = 0, cost = 0, lc = 0, le = 0;
      for (const r of D.d4OrderCube) {
        if (!matchGlobal(r[0], r[1], r[2], r[3], r[4])) continue;
        if (STATE.mod !== -1 && r[5] !== STATE.mod) continue;
        const cName = M.cities[r[1]];
        const matchG = STATE.d4RegionMode === "region"
          ? ((gk === "Sudeste" && (cName === "SÃO PAULO" || cName === "RIO DE JANEIRO")) || (gk === "Sul" && (cName === "CURITIBA" || cName === "PORTO ALEGRE")))
          : cName === gk;
        if (!matchG) continue;
        fee += r[12]; cost += r[13]; lc += r[9]; le += r[10];
      }
      return { fee, cost, lossPct: le > 0 ? +((lc / le) * 100).toFixed(1) : 0 };
    });
    makeChart("d4-region-chart", {
      type: "bar",
      data: {
        labels: grpLabels,
        datasets: [
          { label: "Phí giao thu khách", data: grpStats.map((x) => x.fee), backgroundColor: COLORS.blue, order: 1, yAxisID: "y" },
          { label: "Chi phí giao hàng", data: grpStats.map((x) => x.cost), backgroundColor: COLORS.indigo, order: 1, yAxisID: "y" },
          { label: "Tỷ lệ lỗ phí (%)", data: grpStats.map((x) => x.lossPct), type: "line", borderColor: COLORS.bad, backgroundColor: COLORS.bad, borderWidth: 2.5, pointRadius: 4, order: 0, yAxisID: "y1" },
        ],
      },
      options: { scales: { y: { beginAtZero: true }, y1: { beginAtZero: true, max: 80, position: "right", grid: { drawOnChartArea: false }, ticks: { callback: (v) => v + "%" } } } },
    });

    // Chart 2: Distance bands x Modal
    const modalColors = { MOTOBOY: COLORS.blue, BIKER: COLORS.teal, UNASSIGNED: COLORS.slate };
    makeChart("d4-dist-chart", {
      type: "bar",
      data: {
        labels: M.distBands,
        datasets: M.modals.map((mod, mi) => ({
          label: mod,
          data: M.distBands.map((_, dbi) => distBandModal[`${dbi}|${mi}`] || 0),
          backgroundColor: modalColors[mod],
        })),
      },
      options: { indexAxis: "y", scales: { x: { stacked: true }, y: { stacked: true } } },
    });

    // Chart 3: Weekly Loss & Multi-delivery (trimmed to ACTIVE_WEEKS <= 2021-W17)
    const wO = new Array(N_ACTIVE_WEEKS).fill(0), wLc = new Array(N_ACTIVE_WEEKS).fill(0), wLe = new Array(N_ACTIVE_WEEKS).fill(0), wMd = new Array(N_ACTIVE_WEEKS).fill(0);
    for (const r of D.weeklyCube) {
      if (r[0] >= N_ACTIVE_WEEKS) continue;
      if (!matchGlobal(r[1], r[2], r[3], r[4], r[5])) continue;
      if (STATE.mod !== -1 && r[6] !== STATE.mod) continue;
      wO[r[0]] += r[7]; wLc[r[0]] += r[13]; wLe[r[0]] += r[14]; wMd[r[0]] += r[15];
    }
    makeChart("d4-weekly-chart", {
      type: "line",
      data: {
        labels: ACTIVE_WEEKS,
        datasets: [
          { label: "% Lỗ phí giao", data: wLc.map((v, i) => (wLe[i] > 0 ? +((v / wLe[i]) * 100).toFixed(1) : null)), borderColor: COLORS.bad, backgroundColor: COLORS.bad, tension: 0.25 },
          { label: "% Giao nhiều lần", data: wMd.map((v, i) => (wO[i] > 0 ? +((v / wO[i]) * 100).toFixed(1) : null)), borderColor: COLORS.purple, backgroundColor: COLORS.purple, tension: 0.25 },
        ],
      },
      options: { scales: { y: { beginAtZero: true, ticks: { callback: (v) => v + "%" } } } },
    });

    // Chart 4: 100% stacked contract completion
    const ctNames = M.driverTypes;
    const pctSeries = (stName, col) => ({
      label: stName,
      data: ctNames.map((_, dti) => {
        const d = contractStatus[`${dti}|DELIVERED`] || 0;
        const c = contractStatus[`${dti}|CANCELLED`] || 0;
        const l = contractStatus[`${dti}|DELIVERING`] || 0;
        const tot = d + c + l || 1;
        return +(((contractStatus[`${dti}|${stName}`] || 0) / tot) * 100).toFixed(1);
      }),
      backgroundColor: col,
    });
    makeChart("d4-contract-chart", {
      type: "bar",
      data: {
        labels: ctNames,
        datasets: [
          pctSeries("DELIVERED", COLORS.good),
          pctSeries("DELIVERING", COLORS.warn),
          pctSeries("CANCELLED", COLORS.bad),
        ],
      },
      options: { indexAxis: "y", scales: { x: { stacked: true, max: 100, ticks: { callback: (v) => v + "%" } }, y: { stacked: true } } },
    });

    // Chart 5: Median transit time by contract & modal
    makeChart("d4-transit-chart", {
      type: "bar",
      data: {
        labels: ctNames,
        datasets: M.modals.map((mod, mi) => ({
          label: mod,
          data: ctNames.map((_, dti) => {
            const hists = D.d4TransitHists
              .filter((r) => r[0] === dti && r[1] === mi && matchGlobal(r[2], r[3], r[4], r[5], r[6]) && (STATE.mod === -1 || r[1] === STATE.mod))
              .map((r) => r[7]);
            const v = evalHistQuantile(hists, 0.5);
            return v != null ? +v.toFixed(1) : 0;
          }),
          backgroundColor: modalColors[mod],
          borderRadius: 4,
        })),
      },
      options: { indexAxis: "y", scales: { x: { beginAtZero: true, title: { display: true, text: "Phút trung vị" } } } },
    });
  }

  // =========================================================================
  // PAGE D5 · MÙA VỤ, XU THẾ VÀ DỰ BÁO (HOLT-WINTERS ETS + WHAT-IF)
  // =========================================================================
  function fitSeasonalETS14(y) {
    const n = y.length;
    if (n < 21) return { forecast: new Array(14).fill(y[n - 1] || 0), lower: new Array(14).fill(0), upper: new Array(14).fill(0) };
    const s = 7;
    const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
    const m1 = mean(y.slice(0, 7)), m2 = mean(y.slice(7, 14));
    const b0 = (m2 - m1) / 7;
    const l0 = m1;
    const initS = new Array(s).fill(0);
    for (let i = 0; i < s; i++) {
      let sum = 0, c = 0;
      for (let w = 0; w < 3 && w * s + i < n; w++) {
        const wMean = mean(y.slice(w * s, (w + 1) * s));
        sum += y[w * s + i] - wMean;
        c++;
      }
      initS[i] = c > 0 ? sum / c : 0;
    }

    let best = { sse: Infinity, a: 0.25, b: 0.05, g: 0.2, L: l0, T: b0, S: initS.slice(), resid: [] };
    for (const a of [0.15, 0.25, 0.35]) {
      for (const b of [0.02, 0.06, 0.12]) {
        for (const g of [0.1, 0.25, 0.4]) {
          let L = l0, T = b0, S = initS.slice(), sse = 0;
          const resid = [];
          for (let t = 0; t < n; t++) {
            const si = t % s;
            const yhat = L + T + S[si];
            const err = y[t] - yhat;
            if (t >= 14) { sse += err * err; resid.push(err); }
            const Lnext = a * (y[t] - S[si]) + (1 - a) * (L + T);
            const Tnext = b * (Lnext - L) + (1 - b) * T;
            const Snext = g * (y[t] - Lnext) + (1 - g) * S[si];
            L = Lnext; T = Tnext; S[si] = Snext;
          }
          if (sse < best.sse) best = { sse, a, b, g, L, T, S, resid };
        }
      }
    }

    const sigma = best.resid.length > 2 ? Math.sqrt(best.resid.reduce((s, e) => s + e * e, 0) / best.resid.length) : 0;
    const forecast = [], lower = [], upper = [];
    for (let h = 1; h <= 14; h++) {
      const si = (n + h - 1) % s;
      const val = Math.max(0, best.L + h * best.T + best.S[si]);
      const ci = 1.96 * sigma * Math.sqrt(1 + 0.06 * (h - 1));
      forecast.push(Math.round(val));
      lower.push(Math.max(0, Math.round(val - ci)));
      upper.push(Math.round(val + ci));
    }
    return { forecast, lower, upper };
  }

  function renderD5(root) {
    // 4-month orders/day (ignoring Month? Wait: DAX _Measures line 213 `Đơn hàng TB ngày` DOES respect Month, while `Đơn hàng 30 ngày gần nhất` has REMOVEFILTERS(dim_date)!)
    const dayOrdersMap = new Int32Array(M.dates4m.length);
    for (const r of D.dailyCube) {
      if ((STATE.c !== -1 && r[1] !== STATE.c) || (STATE.ch !== -1 && r[2] !== STATE.ch) || (STATE.sg !== -1 && r[3] !== STATE.sg)) continue;
      dayOrdersMap[r[0]] += r[4];
    }
    // Month-filtered orders >= 20210101
    let orders4m = 0, activeDays = 0;
    for (let i = 0; i < M.dates4m.length; i++) {
      const dtStr = M.dates4m[i]; // YYYY-MM-DD
      const mNum = parseInt(dtStr.slice(5, 7), 10) - 1; // Jan=0..Apr=3 matches MONTH_ORDER!
      if (STATE.m !== -1 && mNum !== STATE.m) continue;
      if (dayOrdersMap[i] > 0) {
        orders4m += dayOrdersMap[i];
        activeDays++;
      }
    }
    const avgDailyOrders = activeDays > 0 ? orders4m / activeDays : 0;

    // 30-day baseline (unaffected by Month)
    let o30 = 0, gmv30 = 0;
    for (const r of D.order30d) {
      if ((STATE.c !== -1 && r[0] !== STATE.c) || (STATE.ch !== -1 && r[1] !== STATE.ch) || (STATE.sg !== -1 && r[2] !== STATE.sg)) continue;
      o30 += r[4]; gmv30 += r[5];
    }
    const simOrders30 = Math.round(o30 * (1 + STATE.d5Growth));
    const simGmv30 = Math.round(gmv30 * (1 + STATE.d5Growth));

    // Fee margin & Simulated Loss from orderCube (respecting Month filter)
    const st = sumOrderStats();
    const curMargin = st.lossElig > 0 ? st.marginSum / st.lossElig : 0;
    const simMargin = curMargin + STATE.d5FeeAdj;
    const curLossRate = st.lossElig > 0 ? st.lossCnt / st.lossElig : 0;
    const adjIdx = Math.round(STATE.d5FeeAdj / 0.5);
    const simLossCnt = st.lossAdj[Math.max(0, Math.min(10, adjIdx))] || 0;
    const simLossRate = st.lossElig > 0 ? simLossCnt / st.lossElig : 0;

    root.innerHTML = `
      <div class="kpi-grid">
        ${kpiCardHtml({ label: "Đơn hàng TB ngày", value: fmtInt(avgDailyOrders), sub: `30 ngày gần nhất: ${fmtInt(o30 / 30)} đơn/ngày`, icon: "ic_orders.png" })}
        ${kpiCardHtml({ label: "Kịch bản đơn (30 ngày)", value: fmtInt(simOrders30), sub: `Gốc 30 ngày gần nhất ${fmtInt(o30)} đơn · tăng trưởng ${fmtSignedPct(STATE.d5Growth, 0)}`, icon: "ic_forecast.png" })}
        ${kpiCardHtml({ label: "Kịch bản GMV (30 ngày)", value: fmtBRL(simGmv30, 0), sub: `Gốc 30 ngày gần nhất ${fmtBRL(gmv30, 0)} · tăng trưởng ${fmtSignedPct(STATE.d5Growth, 0)}`, icon: "ic_revenue.png" })}
        ${kpiCardHtml({ label: "Biên phí mô phỏng / đơn", value: fmtBRL(simMargin, 1), valColor: simMargin >= 0 ? COLORS.good : COLORS.bad, sub: `Hiện tại ${fmtBRL(curMargin, 1)}/đơn · phí giao ${STATE.d5FeeAdj >= 0 ? "+" : ""}${fmtDec(STATE.d5FeeAdj, 1)} R$`, icon: "ic_wallet.png" })}
        ${kpiCardHtml({ label: "Tỷ lệ lỗ sau điều chỉnh", value: fmtPct(simLossRate, 0), valColor: lossColor(simLossRate), sub: `Hiện tại ${fmtPct(curLossRate, 0)} · ngưỡng theo dõi 40%, xấu 55%`, subColor: lossColor(simLossRate), icon: "ic_cancel.png" })}
      </div>

      <div class="grid-d5-top">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Dự báo số đơn 14 ngày (ETS, khoảng tin cậy 95%, dữ liệu 4 tháng)</h3></div>
          <div class="chart-box"><canvas id="d5-ets-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Số đơn thực tế và xu thế MA-7</h3></div>
          <div class="chart-box"><canvas id="d5-ma7-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Mô phỏng Kịch bản (What-If)</h3></div>
          <div class="whatif-box">
            <div class="slider-card">
              <div class="slider-head">
                <span class="slider-title">Giả lập tăng trưởng</span>
                <span class="slider-val" id="d5-gw-lbl">${fmtSignedPct(STATE.d5Growth, 0)}</span>
              </div>
              <input type="range" id="d5-gw-slider" min="-0.10" max="0.30" step="0.05" value="${STATE.d5Growth}" />
              <div class="slider-ticks"><span>-10%</span><span>0%</span><span>+10%</span><span>+20%</span><span>+30%</span></div>
            </div>
            <div class="slider-card">
              <div class="slider-head">
                <span class="slider-title">Tăng phí giao khách (BRL)</span>
                <span class="slider-val" id="d5-fee-lbl">+${fmtDec(STATE.d5FeeAdj, 1)} R$</span>
              </div>
              <input type="range" id="d5-fee-slider" min="0" max="5" step="0.5" value="${STATE.d5FeeAdj}" />
              <div class="slider-ticks"><span>0</span><span>+1,5</span><span>+3,0</span><span>+5,0 R$</span></div>
            </div>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Số đơn TB ngày và tỷ lệ hủy theo thứ</h3></div>
          <div class="chart-box"><canvas id="d5-dow-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Phân bổ đơn theo giờ (ngày thường và cuối tuần)</h3></div>
          <div class="chart-box"><canvas id="d5-hourly-chart"></canvas></div>
        </div>
      </div>
    `;

    // Wire What-If sliders live
    document.getElementById("d5-gw-slider").addEventListener("input", (e) => {
      STATE.d5Growth = parseFloat(e.target.value);
      renderD5(root);
    });
    document.getElementById("d5-fee-slider").addEventListener("input", (e) => {
      STATE.d5FeeAdj = parseFloat(e.target.value);
      renderD5(root);
    });

    // Chart 1: ETS 14-day forecast over 4 months actual
    const actualArr = Array.from(dayOrdersMap);
    const ets = fitSeasonalETS14(actualArr);
    const futDates = Array.from({ length: 14 }, (_, k) => `2021-05-${String(k + 1).padStart(2, "0")}`);
    const fullDates = M.dates4m.concat(futDates);
    const actualSeries = actualArr.concat(new Array(14).fill(null));
    const fcSeries = new Array(M.dates4m.length - 1).fill(null).concat([actualArr[actualArr.length - 1]], ets.forecast);
    const loSeries = new Array(M.dates4m.length - 1).fill(null).concat([actualArr[actualArr.length - 1]], ets.lower);
    const hiSeries = new Array(M.dates4m.length - 1).fill(null).concat([actualArr[actualArr.length - 1]], ets.upper);

    makeChart("d5-ets-chart", {
      type: "line",
      data: {
        labels: fullDates,
        datasets: [
          { label: "Thực tế (01–04/2021)", data: actualSeries, borderColor: COLORS.blue, borderWidth: 1.8, pointRadius: 0 },
          { label: "Cận trên 95%", data: hiSeries, borderColor: "transparent", backgroundColor: "rgba(13, 148, 136, 0.18)", fill: "+1", pointRadius: 0 },
          { label: "Cận dưới 95%", data: loSeries, borderColor: "transparent", backgroundColor: "rgba(13, 148, 136, 0.18)", fill: false, pointRadius: 0 },
          { label: "Dự báo ETS 14 ngày", data: fcSeries, borderColor: COLORS.teal, borderWidth: 2.5, borderDash: [5, 4], pointRadius: 2 },
        ],
      },
      options: {
        scales: { x: { ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true } },
        plugins: { legend: { labels: { filter: (i) => !i.text.startsWith("Cận") } } },
      },
    });

    // Chart 2: Actual vs MA-7
    const ma7 = actualArr.map((_, i) => {
      const slice = actualArr.slice(Math.max(0, i - 6), i + 1);
      return Math.round(slice.reduce((a, b) => a + b, 0) / slice.length);
    });
    makeChart("d5-ma7-chart", {
      type: "line",
      data: {
        labels: M.dates4m,
        datasets: [
          { label: "Tổng số đơn", data: actualArr, borderColor: "rgba(37, 99, 235, 0.45)", borderWidth: 1.4, pointRadius: 0 },
          { label: "Xu thế Đơn (MA 7 ngày)", data: ma7, borderColor: COLORS.navy, borderWidth: 2.5, pointRadius: 0 },
        ],
      },
      options: { scales: { x: { ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true } } },
    });

    // Chart 3: Average daily orders & cancel % by Day of Week (deduplicate dayCnt by mi!)
    const dowOrderNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const dowVnNames = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"];
    const dowStats = dowOrderNames.map((dn) => {
      const di = M.dows.indexOf(dn);
      let ord = 0, can = 0;
      const seenMonthDays = new Map();
      for (const r of D.d5DowCube) {
        if (r[0] !== di || !matchGlobalNoRain(r[1], r[2], r[3], r[4])) continue;
        ord += r[5]; can += r[6];
        seenMonthDays.set(r[1], r[7]);
      }
      let days = 0;
      seenMonthDays.forEach((d) => { days += d; });
      return { avg: days > 0 ? Math.round(ord / days) : 0, canRate: ord > 0 ? +((can / ord) * 100).toFixed(2) : 0 };
    });
    makeChart("d5-dow-chart", {
      type: "bar",
      data: {
        labels: dowVnNames,
        datasets: [
          { label: "Đơn hàng TB ngày", data: dowStats.map((x) => x.avg), backgroundColor: COLORS.blue, borderRadius: 6, order: 1, yAxisID: "y" },
          { label: "Tỷ lệ hủy (%)", data: dowStats.map((x) => x.canRate), type: "line", borderColor: COLORS.bad, backgroundColor: COLORS.bad, borderWidth: 2.5, pointRadius: 4, order: 0, yAxisID: "y1" },
        ],
      },
      options: {
        scales: { y: { beginAtZero: true }, y1: { beginAtZero: true, position: "right", grid: { drawOnChartArea: false }, ticks: { callback: (v) => v + "%" } } },
      },
    });

    // Chart 4: Hourly Weekday vs Weekend area chart
    const wdArr = new Array(24).fill(0), weArr = new Array(24).fill(0);
    for (const r of D.d5WkndHour) {
      const [wknd, h, mi, ci, chi, sgi, cnt] = r;
      if (!matchGlobalNoRain(mi, ci, chi, sgi)) continue;
      if (wknd === 0) wdArr[h] += cnt;
      else weArr[h] += cnt;
    }
    makeChart("d5-hourly-chart", {
      type: "line",
      data: {
        labels: Array.from({ length: 24 }, (_, h) => `${h}h`),
        datasets: [
          { label: "Ngày thường (Weekday)", data: wdArr, borderColor: COLORS.blue, backgroundColor: "rgba(37, 99, 235, 0.18)", fill: true, tension: 0.3 },
          { label: "Cuối tuần (Weekend)", data: weArr, borderColor: COLORS.teal, backgroundColor: "rgba(13, 148, 136, 0.20)", fill: true, tension: 0.3 },
        ],
      },
      options: { scales: { y: { beginAtZero: true } } },
    });
  }

  // =========================================================================
  // PAGE D6 · KHÁM PHÁ ĐA CHIỀU OLAP (13 ROW x 10 COL PIVOT + GEO MATRIX + DECOMP)
  // =========================================================================
  const OLAP_ROW_DIMS = [
    { id: "city", label: "Thành phố" },
    { id: "region", label: "Vùng" },
    { id: "hub", label: "Hub" },
    { id: "channelType", label: "Loại kênh" },
    { id: "segment", label: "Ngành hàng" },
    { id: "planTier", label: "Gói dịch vụ" },
    { id: "month", label: "Tháng" },
    { id: "cancelStage", label: "Chặng hủy" },
    { id: "modal", label: "Phương tiện" },
    { id: "rain", label: "Cường độ mưa" },
    { id: "weatherCond", label: "Trạng thái thời tiết" },
    { id: "tempBand", label: "Nhóm nhiệt độ" },
    { id: "humidityBand", label: "Nhóm độ ẩm" },
  ];
  const OLAP_COL_DIMS = [
    { id: "month", label: "Tháng" },
    { id: "city", label: "Thành phố" },
    { id: "channelType", label: "Loại kênh" },
    { id: "segment", label: "Ngành hàng" },
    { id: "modal", label: "Phương tiện" },
    { id: "daypart", label: "Khung giờ BRT" },
    { id: "rain", label: "Cường độ mưa" },
    { id: "weatherCond", label: "Trạng thái thời tiết" },
    { id: "tempBand", label: "Nhóm nhiệt độ" },
    { id: "humidityBand", label: "Nhóm độ ẩm" },
  ];
  const OLAP_MEASURES = [
    { id: "orders", label: "Tổng số đơn" },
    { id: "gmv", label: "Doanh thu hoàn tất (GMV)" },
    { id: "cancelRate", label: "Tỷ lệ hủy đơn" },
    { id: "lateRate", label: "Tỷ lệ giao trễ SLA" },
    { id: "lossRate", label: "Tỷ lệ đơn lỗ phí giao" },
    { id: "avgMargin", label: "Biên phí giao TB / đơn" },
  ];

  // Decode olapMicro once into flat typed arrays for instant (<5ms) Pivot & Decomposition queries
  let OLAP_ROWS = null;
  function getOlapRows() {
    if (OLAP_ROWS) return OLAP_ROWS;
    const hubCityIdx = M.hubs.map((h) => M.cities.indexOf(h.city));
    const hubRegIdx = M.hubs.map((h) => M.regions.indexOf(h.region));
    OLAP_ROWS = D.olapMicro.map((r) => {
      const k = r[0];
      const mi = parseInt(k[0], 36), hi = parseInt(k[1], 36), chi = parseInt(k[2], 36),
            sgi = parseInt(k[3], 36), pti = parseInt(k[4], 36), csi = parseInt(k[5], 36),
            modi = parseInt(k[6], 36), dpi = parseInt(k[7], 36), ri = parseInt(k[8], 36),
            wci = parseInt(k[9], 36), tbi = parseInt(k[10], 36), hbi = parseInt(k[11], 36);
      return {
        m: mi, hub: hi, city: hubCityIdx[hi], region: hubRegIdx[hi],
        ch: chi, sg: sgi, planTier: pti, cancelStage: csi, modal: modi,
        daypart: dpi, r: ri, weatherCond: wci, tempBand: tbi, humidityBand: hbi,
        orders: r[1], can: r[2], gmv: r[3], late: r[4], sla: r[5], mgn: r[6], loss: r[7], le: r[8],
      };
    });
    return OLAP_ROWS;
  }

  function olapDimVal(row, dimId) {
    switch (dimId) {
      case "city": return M.cityDisplay[row.city] || "Unknown";
      case "region": return M.regions[row.region] || "UNKNOWN";
      case "hub": return M.hubs[row.hub]?.name || "UNKNOWN";
      case "channelType": return M.channelTypes[row.ch];
      case "segment": return M.segments[row.sg];
      case "planTier": return M.planTiers[row.planTier];
      case "month": return M.monthLabels[row.m] || M.months[row.m];
      case "cancelStage": return M.cancelStages[row.cancelStage];
      case "modal": return M.modals[row.modal];
      case "daypart": return M.dayparts[row.daypart];
      case "rain": return M.rains[row.r];
      case "weatherCond": return M.weatherConds[row.weatherCond];
      case "tempBand": return M.tempBands[row.tempBand];
      case "humidityBand": return M.humidityBands[row.humidityBand];
      default: return "N/A";
    }
  }

  function calcOlapMeasure(acc, mId) {
    if (!acc || acc.orders === 0) return null;
    switch (mId) {
      case "orders": return acc.orders;
      case "gmv": return acc.gmv;
      case "cancelRate": return acc.orders > 0 ? acc.can / acc.orders : null;
      case "lateRate": return acc.sla > 0 ? acc.late / acc.sla : null;
      case "lossRate": return acc.le > 0 ? acc.loss / acc.le : null;
      case "avgMargin": return acc.le > 0 ? acc.mgn / acc.le : null;
      default: return null;
    }
  }
  function fmtOlapMeasure(v, mId) {
    if (v == null) return "—";
    if (mId === "orders") return fmtInt(v);
    if (mId === "gmv") return fmtBRL(v, 0);
    if (mId === "avgMargin") return fmtBRL(v, 1);
    return fmtPct(v, 1);
  }

  function renderD6(root) {
    const rows = getOlapRows().filter(
      (r) => matchGlobal(r.m, r.city, r.ch, r.sg, r.r)
    );

    // 1. Dynamic Pivot Table aggregation
    const colValsSet = new Set();
    const rowValsSet = new Set();
    const cellAcc = new Map();
    const rowTot = new Map();
    const colTot = new Map();
    const grandTot = { orders: 0, can: 0, gmv: 0, late: 0, sla: 0, mgn: 0, loss: 0, le: 0 };

    const addTo = (tgt, r) => {
      tgt.orders += r.orders; tgt.can += r.can; tgt.gmv += r.gmv;
      tgt.late += r.late; tgt.sla += r.sla; tgt.mgn += r.mgn; tgt.loss += r.loss; tgt.le += r.le;
    };

    for (const r of rows) {
      const rv = olapDimVal(r, STATE.d6RowDim);
      const cv = olapDimVal(r, STATE.d6ColDim);
      rowValsSet.add(rv);
      colValsSet.add(cv);
      const key = `${rv}|||${cv}`;
      let cObj = cellAcc.get(key);
      if (!cObj) { cObj = { orders: 0, can: 0, gmv: 0, late: 0, sla: 0, mgn: 0, loss: 0, le: 0 }; cellAcc.set(key, cObj); }
      addTo(cObj, r);
      let rObj = rowTot.get(rv);
      if (!rObj) { rObj = { orders: 0, can: 0, gmv: 0, late: 0, sla: 0, mgn: 0, loss: 0, le: 0 }; rowTot.set(rv, rObj); }
      addTo(rObj, r);
      let kObj = colTot.get(cv);
      if (!kObj) { kObj = { orders: 0, can: 0, gmv: 0, late: 0, sla: 0, mgn: 0, loss: 0, le: 0 }; colTot.set(cv, kObj); }
      addTo(kObj, r);
      addTo(grandTot, r);
    }

    const canonicalColList = {
      month: M.monthLabels,
      city: M.cityDisplay,
      channelType: M.channelTypes,
      segment: M.segments,
      modal: M.modals,
      daypart: M.dayparts,
      rain: M.rains,
      weatherCond: M.weatherConds,
      tempBand: M.tempBands,
      humidityBand: M.humidityBands,
    }[STATE.d6ColDim];
    const rowKeys = Array.from(rowValsSet).sort((a, b) => (rowTot.get(b)?.orders || 0) - (rowTot.get(a)?.orders || 0)).slice(0, 20);
    const colKeys = Array.from(colValsSet)
      .sort((a, b) => {
        if (!canonicalColList) return 0;
        const ia = canonicalColList.indexOf(a), ib = canonicalColList.indexOf(b);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      })
      .slice(0, 12);
    const maxCellOrder = Math.max(...Array.from(cellAcc.values()).map((c) => calcOlapMeasure(c, STATE.d6Measure) || 0), 1);

    // 2. Hierarchical Geo x Quarter/Month matrix
    const geoMap = new Map();
    const monthsAvail = [0, 1, 2, 3].filter((mi) => STATE.m === -1 || STATE.m === mi);
    for (const r of rows) {
      if (r.m > 3) continue; // full_date >= 2021-01-01
      const reg = M.regions[r.region];
      if (!reg || reg === "UNKNOWN") continue;
      const city = M.cityDisplay[r.city];
      const hub = M.hubs[r.hub]?.name;
      const addGeo = (k, lbl, lvl, regName, cityName, hi) => {
        let g = geoMap.get(k);
        if (!g) { g = { key: k, lbl, lvl, regName, cityName, hi, byM: { 0: [0,0], 1: [0,0], 2: [0,0], 3: [0,0] }, tot: [0, 0] }; geoMap.set(k, g); }
        g.byM[r.m][0] += r.orders; g.byM[r.m][1] += r.can;
        g.tot[0] += r.orders; g.tot[1] += r.can;
      };
      addGeo(`R|${reg}`, reg, 0, reg, null, null);
      addGeo(`C|${reg}|${city}`, city, 1, reg, city, null);
      addGeo(`H|${reg}|${city}|${r.hub}`, hub, 2, reg, city, r.hub);
    }
    const geoRows = [];
    for (const reg of ["Sudeste", "Sul"]) {
      const rObj = geoMap.get(`R|${reg}`);
      if (!rObj) continue;
      geoRows.push(rObj);
      if (STATE.d6ExpandedRegions[reg]) {
        const citiesInR = Array.from(geoMap.values()).filter((x) => x.lvl === 1 && x.regName === reg).sort((a, b) => b.tot[0] - a.tot[0]);
        for (const cObj of citiesInR) {
          geoRows.push(cObj);
          if (STATE.d6ExpandedCities[cObj.cityName]) {
            const hubsInC = Array.from(geoMap.values()).filter((x) => x.lvl === 2 && x.cityName === cObj.cityName).sort((a, b) => b.tot[0] - a.tot[0]);
            geoRows.push(...hubsInC);
          }
        }
      }
    }

    // 3. Cancellation Decomposition Tree (analyze Đơn hủy across up to 3 levels)
    const DECOMP_OPTS = [
      { id: "city", label: "Thành phố" },
      { id: "cancelStage", label: "Chặng hủy H1–H4" },
      { id: "hub", label: "Hub" },
      { id: "channelType", label: "Loại kênh" },
      { id: "segment", label: "Ngành hàng" },
      { id: "rain", label: "Cường độ mưa" },
      { id: "weatherCond", label: "Trạng thái thời tiết" },
    ];
    const canRows = rows.filter((r) => r.can > 0);
    const totCancels = canRows.reduce((s, r) => s + r.can, 0);

    const buildLevel = (lvlIdx) => {
      const dimId = STATE.d6DecompDims[lvlIdx];
      let filtered = canRows;
      for (let i = 0; i < lvlIdx; i++) {
        const sel = STATE.d6DecompSel[i];
        if (!sel) return { dimId, items: [], disabled: true };
        filtered = filtered.filter((r) => olapDimVal(r, sel.dim) === sel.val);
      }
      const counts = new Map();
      let subTot = 0;
      for (const r of filtered) {
        const v = olapDimVal(r, dimId);
        counts.set(v, (counts.get(v) || 0) + r.can);
        subTot += r.can;
      }
      const items = Array.from(counts.entries())
        .map(([val, cnt]) => ({ val, cnt, pct: subTot > 0 ? cnt / subTot : 0 }))
        .sort((a, b) => b.cnt - a.cnt)
        .slice(0, 8);
      if (items.length > 0 && (!STATE.d6DecompSel[lvlIdx] || STATE.d6DecompSel[lvlIdx].dim !== dimId || !items.some((x) => x.val === STATE.d6DecompSel[lvlIdx].val))) {
        STATE.d6DecompSel[lvlIdx] = { dim: dimId, val: items[0].val };
      }
      return { dimId, items, subTot, maxCnt: items[0]?.cnt || 1 };
    };

    const lvls = [0, 1, 2].map(buildLevel);

    root.innerHTML = `
      <div class="olap-controls">
        <div class="slicer-box">
          <label>1. Chiều Hàng (Row Pivot · 13 chiều)</label>
          <select id="d6-row-sel">${OLAP_ROW_DIMS.map((d) => `<option value="${d.id}" ${STATE.d6RowDim === d.id ? "selected" : ""}>${d.label}</option>`).join("")}</select>
        </div>
        <div class="slicer-box">
          <label>2. Chiều Cột (Column Pivot · 10 chiều)</label>
          <select id="d6-col-sel">${OLAP_COL_DIMS.map((d) => `<option value="${d.id}" ${STATE.d6ColDim === d.id ? "selected" : ""}>${d.label}</option>`).join("")}</select>
        </div>
        <div class="slicer-box">
          <label>3. Chỉ số Phân tích (Measure · 6 chỉ số)</label>
          <select id="d6-meas-sel">${OLAP_MEASURES.map((d) => `<option value="${d.id}" ${STATE.d6Measure === d.id ? "selected" : ""}>${d.label}</option>`).join("")}</select>
        </div>
      </div>

      <div class="grid-d6-top">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Bảng chéo OLAP (xoay trục): ${OLAP_ROW_DIMS.find((x) => x.id === STATE.d6RowDim)?.label} × ${OLAP_COL_DIMS.find((x) => x.id === STATE.d6ColDim)?.label}</h3>
            <span class="hint-pill">${OLAP_MEASURES.find((x) => x.id === STATE.d6Measure)?.label}</span>
          </div>
          <div class="tbl-wrap" style="max-height:335px;">
            <table class="bi-table">
              <thead>
                <tr>
                  <th>${OLAP_ROW_DIMS.find((x) => x.id === STATE.d6RowDim)?.label}</th>
                  ${colKeys.map((ck) => `<th class="num">${ck}</th>`).join("")}
                  <th class="num">Tổng hàng</th>
                </tr>
              </thead>
              <tbody>
                ${rowKeys
                  .map(
                    (rk) => `
                  <tr>
                    <td><strong>${rk}</strong></td>
                    ${colKeys
                      .map((ck) => {
                        const val = calcOlapMeasure(cellAcc.get(`${rk}|||${ck}`), STATE.d6Measure);
                        let bg = "#fff";
                        if (val != null && STATE.d6Measure === "orders") {
                          const a = Math.min(0.32, (val / maxCellOrder) * 0.32);
                          bg = `rgba(37, 99, 235, ${a.toFixed(2)})`;
                        }
                        return `<td class="num" style="background:${bg}">${fmtOlapMeasure(val, STATE.d6Measure)}</td>`;
                      })
                      .join("")}
                    <td class="num" style="font-weight:700;background:#F8FAFC">${fmtOlapMeasure(calcOlapMeasure(rowTot.get(rk), STATE.d6Measure), STATE.d6Measure)}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
              <tfoot>
                <tr>
                  <td>Tổng cộng</td>
                  ${colKeys.map((ck) => `<td class="num">${fmtOlapMeasure(calcOlapMeasure(colTot.get(ck), STATE.d6Measure), STATE.d6Measure)}</td>`).join("")}
                  <td class="num">${fmtOlapMeasure(calcOlapMeasure(grandTot, STATE.d6Measure), STATE.d6Measure)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Ma trận phân cấp địa lý và thời gian</h3>
              <div class="card-subtitle">Bấm Vùng / Thành phố để mở/đóng cấp Hub · Chỉ số: Đơn (Hủy%)</div>
            </div>
          </div>
          <div class="tbl-wrap" style="max-height:335px;">
            <table class="bi-table">
              <thead>
                <tr>
                  <th>Vùng / TP / Hub</th>
                  ${monthsAvail.map((m) => `<th class="num">T${m + 1}</th>`).join("")}
                  <th class="num">Tổng</th>
                </tr>
              </thead>
              <tbody>
                ${geoRows
                  .map((g) => {
                    const icon = g.lvl === 0 ? (STATE.d6ExpandedRegions[g.regName] ? "▾ " : "▸ ") : g.lvl === 1 ? (STATE.d6ExpandedCities[g.cityName] ? "▾ " : "▸ ") : "• ";
                    const pad = g.lvl * 11 + 6;
                    const cls = g.lvl < 2 ? "clickable geo-toggle" : "clickable geo-hub";
                    const dataAttr = g.lvl === 0 ? `data-reg="${g.regName}"` : g.lvl === 1 ? `data-city="${g.cityName}"` : `data-hi="${g.hi}"`;
                    return `
                    <tr class="${cls}" ${dataAttr}>
                      <td style="padding-left:${pad}px;white-space:nowrap;${g.lvl < 2 ? "font-weight:700;" : ""}">${icon}${g.lbl}</td>
                      ${monthsAvail
                        .map((m) => {
                          const [o, c] = g.byM[m];
                          return `<td class="num" style="font-size:11px;">${o > 0 ? `${fmtInt(o)} <span style="font-size:9.5px;color:${cancelColor(c / o)}">(${fmtPct(c / o, 1)})</span>` : "—"}</td>`;
                        })
                        .join("")}
                      <td class="num" style="font-size:11px;"><strong>${fmtInt(g.tot[0])}</strong></td>
                    </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Cây phân rã nguyên nhân đơn hủy (Decomposition Tree · ${fmtInt(totCancels)} đơn hủy)</h3>
            <div class="card-subtitle">Chọn chiều tách ở mỗi nhánh và bấm vào 1 mục để phân rã tiếp theo tầng sau</div>
          </div>
        </div>
        <div class="decomp-wrap">
          ${lvls
            .map(
              (lv, li) => `
            <div class="decomp-col">
              <div class="decomp-col-head">
                <strong style="font-size:12px;color:var(--navy)">Nhánh ${li + 1}${li > 0 && STATE.d6DecompSel[li - 1] ? ` · ${STATE.d6DecompSel[li - 1].val}` : ""}</strong>
                <select class="decomp-dim-sel" data-lvl="${li}">
                  ${DECOMP_OPTS.map((opt) => `<option value="${opt.id}" ${lv.dimId === opt.id ? "selected" : ""}>${opt.label}</option>`).join("")}
                </select>
              </div>
              ${lv.items
                .map(
                  (it) => `
                <div class="decomp-item ${STATE.d6DecompSel[li]?.val === it.val ? "selected" : ""}" data-lvl="${li}" data-val="${it.val.replace(/"/g, "&quot;")}">
                  <div class="decomp-row-top">
                    <span>${it.val}</span>
                    <span><strong>${fmtInt(it.cnt)}</strong> (${fmtPct(it.pct, 1)})</span>
                  </div>
                  <div class="decomp-bar-bg"><div class="decomp-bar-fill" style="width:${(it.cnt / lv.maxCnt) * 100}%"></div></div>
                </div>`
                )
                .join("")}
            </div>`
            )
            .join("")}
        </div>
      </div>
    `;

    document.getElementById("d6-row-sel").onchange = (e) => { STATE.d6RowDim = e.target.value; renderD6(root); };
    document.getElementById("d6-col-sel").onchange = (e) => { STATE.d6ColDim = e.target.value; renderD6(root); };
    document.getElementById("d6-meas-sel").onchange = (e) => { STATE.d6Measure = e.target.value; renderD6(root); };
    root.querySelectorAll(".geo-toggle").forEach((tr) => {
      tr.onclick = () => {
        if (tr.dataset.reg) STATE.d6ExpandedRegions[tr.dataset.reg] = !STATE.d6ExpandedRegions[tr.dataset.reg];
        if (tr.dataset.city) STATE.d6ExpandedCities[tr.dataset.city] = !STATE.d6ExpandedCities[tr.dataset.city];
        renderD6(root);
      };
    });
    root.querySelectorAll(".geo-hub").forEach((tr) => {
      tr.onclick = () => openHubDetailModal(parseInt(tr.dataset.hi, 10));
    });
    root.querySelectorAll(".decomp-dim-sel").forEach((sel) => {
      sel.onchange = (e) => {
        const li = parseInt(e.target.dataset.lvl, 10);
        STATE.d6DecompDims[li] = e.target.value;
        STATE.d6DecompSel = STATE.d6DecompSel.slice(0, li);
        renderD6(root);
      };
    });
    root.querySelectorAll(".decomp-item").forEach((el) => {
      el.onclick = () => {
        const li = parseInt(el.dataset.lvl, 10);
        STATE.d6DecompSel[li] = { dim: STATE.d6DecompDims[li], val: el.dataset.val };
        STATE.d6DecompSel = STATE.d6DecompSel.slice(0, li + 1);
        renderD6(root);
      };
    });
  }

  // =========================================================================
  // PAGE W1 · THỜI TIẾT: NHU CẦU (CITY-HOUR GRAIN + AOV SEGMENT COMPARISON)
  // =========================================================================
  function renderW1(root) {
    let hrs = 0, orders = 0, fin = 0, gmv = 0, tempSum = 0, rainSum = 0;
    const isRainIdx = new Set([IDX.LIGHT_RAIN, IDX.MOD_RAIN, IDX.HEAVY_RAIN]);
    const compStats = { rain: { h: 0, o: 0, f: 0, g: 0 }, noRain: { h: 0, o: 0, f: 0, g: 0 } };

    for (const r of D.w1Hourly) {
      const [mi, ci, ri, tbi, h, o, f, g, ts, rs] = r;
      if ((STATE.m !== -1 && mi !== STATE.m) || (STATE.c !== -1 && ci !== STATE.c)) continue;
      // Context subtitles compare Có mưa vs Không mưa keeping Month & City (REMOVEFILTERS dim_weather_context per DAX lines 800-816!)
      if (ri === IDX.NO_RAIN) { compStats.noRain.h += h; compStats.noRain.o += o; compStats.noRain.f += f; compStats.noRain.g += g; }
      else if (isRainIdx.has(ri)) { compStats.rain.h += h; compStats.rain.o += o; compStats.rain.f += f; compStats.rain.g += g; }

      if ((STATE.r !== -1 && ri !== STATE.r) || (STATE.tb !== -1 && tbi !== STATE.tb)) continue;
      hrs += h; orders += o; fin += f; gmv += g; tempSum += ts; rainSum += rs;
    }

    const opH = hrs > 0 ? orders / hrs : null;
    const gmvH = hrs > 0 ? gmv / hrs : null;
    const aovH = fin > 0 ? gmv / fin : null;
    const tempAvg = hrs > 0 ? tempSum / hrs : null;
    const rainAvg = hrs > 0 ? rainSum / hrs : null;

    const rOpH = compStats.rain.h > 0 ? compStats.rain.o / compStats.rain.h : 0;
    const nOpH = compStats.noRain.h > 0 ? compStats.noRain.o / compStats.noRain.h : 0;
    const rGmvH = compStats.rain.h > 0 ? compStats.rain.g / compStats.rain.h : 0;
    const nGmvH = compStats.noRain.h > 0 ? compStats.noRain.g / compStats.noRain.h : 0;
    const rAov = compStats.rain.f > 0 ? compStats.rain.g / compStats.rain.f : 0;
    const nAov = compStats.noRain.f > 0 ? compStats.noRain.g / compStats.noRain.f : 0;

    // City x Rain matrix
    const rainCols = [IDX.NO_RAIN, IDX.LIGHT_RAIN, IDX.MOD_RAIN, IDX.HEAVY_RAIN];
    const cityRows = [0, 1, 2, 3].filter((ci) => STATE.c === -1 || STATE.c === ci);
    const cellMap = {};
    let maxOpH = 1;
    for (const ci of cityRows) {
      let totH = 0, totO = 0;
      for (const ri of rainCols) {
        if (STATE.r !== -1 && ri !== STATE.r) continue;
        let h = 0, o = 0;
        for (const r of D.w1Hourly) {
          if (r[1] === ci && r[2] === ri && (STATE.m === -1 || r[0] === STATE.m) && (STATE.tb === -1 || r[3] === STATE.tb)) { h += r[4]; o += r[5]; }
        }
        const v = h > 0 ? o / h : null;
        cellMap[`${ci}|${ri}`] = { v, h };
        if (v != null && v > maxOpH) maxOpH = v;
        totH += h; totO += o;
      }
      cellMap[`${ci}|ALL`] = { v: totH > 0 ? totO / totH : null, h: totH };
    }

    const opHColorBg = (v) => {
      if (v == null) return "#FFFFFF";
      return v >= 60 ? "#7DD3FC" : v >= 40 ? "#BAE6FD" : v >= 20 ? "#E0F2FE" : v >= 10 ? "#F0F9FF" : "#F8FAFC";
    };

    root.innerHTML = `
      <div class="kpi-grid">
        ${kpiCardHtml({ label: "Số giờ quan sát (city-hour)", value: fmtInt(hrs), sub: "1 dòng = 1 thành phố × 1 giờ, gồm cả giờ 0 đơn", icon: "ic_clock.png" })}
        ${kpiCardHtml({ label: "Số đơn TB / thành phố-giờ", value: fmtDec(opH, 1), sub: `Có mưa ${fmtDec(rOpH, 1)} · không mưa ${fmtDec(nOpH, 1)} đơn/giờ`, icon: "ic_orders.png" })}
        ${kpiCardHtml({ label: "GMV TB / thành phố-giờ", value: fmtBRL(gmvH, 0), sub: `Có mưa ${fmtBRL(rGmvH, 0)} · không mưa ${fmtBRL(nGmvH, 0)}`, icon: "ic_revenue.png" })}
        ${kpiCardHtml({ label: "Giá trị đơn TB (AOV)", value: fmtBRL(aovH, 1), sub: `Có mưa ${fmtBRL(rAov, 1)} · không mưa ${fmtBRL(nAov, 1)}`, icon: "ic_wallet.png" })}
        ${kpiCardHtml({ label: "Nhiệt độ TB (°C)", value: tempAvg != null ? `${fmtDec(tempAvg, 1)} °C` : "—", sub: rainAvg != null ? `Lượng mưa TB ${fmtDec(rainAvg, 2)} mm/giờ` : "", icon: "ic_forecast.png" })}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Đơn và GMV trung bình theo nhóm nhiệt độ (°C)</h3></div>
          <div class="chart-box"><canvas id="w1-temp-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Đơn trung bình mỗi giờ theo thành phố và cường độ mưa</h3></div>
          <div class="tbl-wrap" style="max-height:290px;">
            <table class="bi-table">
              <thead>
                <tr>
                  <th>Thành phố</th>
                  ${rainCols.map((ri) => `<th class="num">${M.rains[ri]}</th>`).join("")}
                  <th class="num">Tổng</th>
                </tr>
              </thead>
              <tbody>
                ${cityRows
                  .map(
                    (ci) => `
                  <tr>
                    <td><strong>${M.cityDisplay[ci]}</strong></td>
                    ${[...rainCols, "ALL"]
                      .map((ri) => {
                        const c = cellMap[`${ci}|${ri}`];
                        return `<td class="num" style="background:${ri === "ALL" ? "#F8FAFC" : opHColorBg(c.v)}"><strong>${c.v != null ? fmtDec(c.v, 1) : "—"}</strong> <span style="font-size:10px;color:#64748B">(${fmtInt(c.h)}h)</span></td>`;
                      })
                      .join("")}
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">GMV trung bình mỗi giờ và AOV theo cường độ mưa</h3></div>
          <div class="chart-box"><canvas id="w1-rain-gmv-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Giá trị đơn trung bình (AOV) theo ngành hàng và cường độ mưa</h3></div>
          <div class="chart-box"><canvas id="w1-rain-aov-chart"></canvas></div>
        </div>
      </div>
    `;

    // Chart 1: By temp band
    const tBands = M.tempBands.filter((x) => x !== "Thiếu dữ liệu thời tiết");
    const tAgg = tBands.map((t) => {
      const ti = M.tempBands.indexOf(t);
      let h = 0, o = 0, g = 0;
      for (const r of D.w1Hourly) {
        if (r[3] === ti && (STATE.m === -1 || r[0] === STATE.m) && (STATE.c === -1 || r[1] === STATE.c) && (STATE.r === -1 || r[2] === STATE.r) && (STATE.tb === -1 || r[3] === STATE.tb)) { h += r[4]; o += r[5]; g += r[7]; }
      }
      return { opH: h > 0 ? +(o / h).toFixed(1) : null, gmvH: h > 0 ? Math.round(g / h) : null };
    });
    makeChart("w1-temp-chart", {
      type: "bar",
      data: {
        labels: tBands,
        datasets: [
          { label: "Đơn TB / thành phố-giờ", data: tAgg.map((x) => x.opH), backgroundColor: COLORS.blue, borderRadius: 6, order: 1, yAxisID: "y" },
          { label: "GMV TB / thành phố-giờ (BRL)", data: tAgg.map((x) => x.gmvH), type: "line", borderColor: COLORS.teal, backgroundColor: COLORS.teal, borderWidth: 2.5, pointRadius: 4, order: 0, yAxisID: "y1" },
        ],
      },
      options: { scales: { y: { beginAtZero: true }, y1: { beginAtZero: true, position: "right", grid: { drawOnChartArea: false } } } },
    });

    // Chart 2: GMV/hr and AOV by Rain category
    const rCats = rainCols.map((ri) => M.rains[ri]);
    const rAgg = rainCols.map((ri) => {
      let h = 0, f = 0, g = 0;
      for (const r of D.w1Hourly) {
        if (r[2] === ri && (STATE.m === -1 || r[0] === STATE.m) && (STATE.c === -1 || r[1] === STATE.c) && (STATE.r === -1 || r[2] === STATE.r) && (STATE.tb === -1 || r[3] === STATE.tb)) { h += r[4]; f += r[6]; g += r[7]; }
      }
      return { gmvH: h > 0 ? Math.round(g / h) : null, aov: f > 0 ? +(g / f).toFixed(1) : null };
    });
    makeChart("w1-rain-gmv-chart", {
      type: "bar",
      data: {
        labels: rCats,
        datasets: [
          { label: "GMV TB / thành phố-giờ", data: rAgg.map((x) => x.gmvH), backgroundColor: COLORS.teal, borderRadius: 6, order: 1, yAxisID: "y" },
          { label: "AOV (city-hour)", data: rAgg.map((x) => x.aov), type: "line", borderColor: COLORS.warn, backgroundColor: COLORS.warn, borderWidth: 2.5, pointRadius: 5, order: 0, yAxisID: "y1" },
        ],
      },
      options: { scales: { y: { beginAtZero: true }, y1: { beginAtZero: true, position: "right", grid: { drawOnChartArea: false } } } },
    });

    // Chart 3: AOV by Segment and Rain (from w1Aov / fact_order)
    const getSegRainAov = (sgIdx, ri) => {
      let g = 0, c = 0;
      for (const r of D.w1Aov) {
        if (r[3] === sgIdx && r[4] === ri && (STATE.m === -1 || r[0] === STATE.m) && (STATE.c === -1 || r[1] === STATE.c) && (STATE.r === -1 || r[4] === STATE.r) && (STATE.tb === -1 || r[5] === STATE.tb)) {
          g += r[6]; c += r[7];
        }
      }
      return c > 0 ? +(g / c).toFixed(1) : null;
    };
    makeChart("w1-rain-aov-chart", {
      type: "bar",
      data: {
        labels: rCats,
        datasets: [
          { label: "FOOD", data: rainCols.map((ri) => getSegRainAov(IDX.FOOD, ri)), backgroundColor: COLORS.blue, borderRadius: 5 },
          { label: "GOOD", data: rainCols.map((ri) => getSegRainAov(IDX.GOOD, ri)), backgroundColor: COLORS.purple, borderRadius: 5 },
        ],
      },
      options: { scales: { y: { beginAtZero: true, title: { display: true, text: "AOV (BRL)" } } } },
    });
  }

  // =========================================================================
  // PAGE W2 · THỜI TIẾT: VẬN HÀNH (2x3 GRID + DYNAMIC BANNER)
  // =========================================================================
  function renderW2(root) {
    const rainSet = new Set([IDX.LIGHT_RAIN, IDX.MOD_RAIN, IDX.HEAVY_RAIN]);
    // Compute W2 banner comparing Có mưa vs Không mưa (REMOVEFILTERS rain while keeping Month/City/Channel/Seg)
    const bannerStats = (isRain) => {
      let ord = 0, late = 0, sla = 0, loss = 0, le = 0;
      const trHists = [];
      for (const r of D.orderCube) {
        if (!matchGlobalNoRain(r[0], r[1], r[2], r[3])) continue;
        if (isRain ? !rainSet.has(r[4]) : r[4] !== IDX.NO_RAIN) continue;
        ord += r[5]; late += r[10]; sla += r[11]; loss += r[19]; le += r[20];
      }
      for (const r of D.w2StageHists) {
        if (!matchGlobalNoRain(r[1], r[2], r[3], r[4])) continue;
        if (isRain ? !rainSet.has(r[0]) : r[0] !== IDX.NO_RAIN) continue;
        trHists.push(r[5][3]);
      }
      return {
        ord,
        lr: sla > 0 ? late / sla : null,
        tr: evalHistQuantile(trHists, 0.5),
        xr: le > 0 ? loss / le : null,
      };
    };
    const bsR = bannerStats(true), bsN = bannerStats(false);
    let w2Msg = "Chưa đủ dữ liệu để so giờ có mưa với giờ không mưa trong phạm vi đang lọc";
    let w2Bg = "#F1F5F9";
    if (bsR.lr != null && bsN.lr != null) {
      const diffPts = (bsR.lr - bsN.lr) * 100;
      const smallSample = bsR.ord < 1000 ? " (mẫu nhỏ, đọc thận trọng)" : "";
      w2Msg = `KHI CÓ MƯA so với không mưa: giao trễ SLA ${fmtPct(bsR.lr, 1)} so với ${fmtPct(bsN.lr, 1)} (${diffPts >= 0 ? "+" : ""}${fmtDec(diffPts, 1)} điểm %) · vận chuyển trung vị ${fmtDec(bsR.tr, 1)} so với ${fmtDec(bsN.tr, 1)} phút · lỗ phí giao ${fmtPct(bsR.xr, 0)} so với ${fmtPct(bsN.xr, 0)} · ${fmtInt(bsR.ord)} đơn lúc có mưa${smallSample}`;
      w2Bg = bsR.lr >= 0.06 ? "#F6E3E3" : bsR.lr - bsN.lr > 0.01 || bsR.lr >= 0.04 ? "#FBEEDF" : "#E7F2EB";
    }

    const rainCols = [IDX.NO_RAIN, IDX.LIGHT_RAIN, IDX.MOD_RAIN, IDX.HEAVY_RAIN];
    const activeRainCols = STATE.r !== -1 ? rainCols.filter((ri) => ri === STATE.r) : rainCols;

    // Matrix 6: Driver contract x Rain completion
    const ctOrder = M.driverTypes;
    const matComp = {};
    for (let dti = 0; dti < ctOrder.length; dti++) {
      let allDeliv = 0, allTot = 0;
      for (const ri of activeRainCols) {
        let deliv = 0, tot = 0;
        for (const r of D.deliveryCube) {
          if (r[6] === dti && r[4] === ri && matchGlobal(r[0], r[1], r[2], r[3], r[4])) { deliv += r[9]; tot += r[8]; }
        }
        matComp[`${dti}|${ri}`] = tot > 0 ? deliv / tot : null;
        allDeliv += deliv; allTot += tot;
      }
      matComp[`${dti}|ALL`] = allTot > 0 ? allDeliv / allTot : null;
    }
    const totColComp = {};
    let gDeliv = 0, gTot = 0;
    for (const ri of activeRainCols) {
      let d = 0, t = 0;
      for (const r of D.deliveryCube) {
        if (r[4] === ri && matchGlobal(r[0], r[1], r[2], r[3], r[4])) { d += r[9]; t += r[8]; }
      }
      totColComp[ri] = t > 0 ? d / t : null;
      gDeliv += d; gTot += t;
    }
    totColComp.ALL = gTot > 0 ? gDeliv / gTot : null;

    root.innerHTML = `
      <div class="alert-banner" style="background:${w2Bg};">
        <span>${w2Msg}</span>
      </div>

      <div class="grid-3">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Thời gian trung vị 4 chặng theo cường độ mưa (phút)</h3></div>
          <div class="chart-box"><canvas id="w2-stage-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Tỷ lệ giao trễ SLA theo cường độ mưa</h3></div>
          <div class="chart-box"><canvas id="w2-sla-rain-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Tỷ lệ giao trễ SLA theo khung giờ (BRT) và mưa</h3></div>
          <div class="chart-box"><canvas id="w2-sla-dp-chart"></canvas></div>
        </div>
      </div>

      <div class="grid-3">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Phí thu, chi phí giao và tỷ lệ lỗ theo cường độ mưa</h3></div>
          <div class="chart-box"><canvas id="w2-fee-loss-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Tỷ lệ hủy đơn và biên phí giao theo nhóm nhiệt độ (°C)</h3></div>
          <div class="chart-box"><canvas id="w2-temp-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Tỷ lệ hoàn tất giao theo loại hợp đồng và cường độ mưa</h3></div>
          <div class="tbl-wrap" style="max-height:285px;">
            <table class="bi-table">
              <thead>
                <tr>
                  <th>Loại hợp đồng</th>
                  ${activeRainCols.map((ri) => `<th class="num">${M.rains[ri]}</th>`).join("")}
                  <th class="num">Tổng</th>
                </tr>
              </thead>
              <tbody>
                ${ctOrder
                  .map(
                    (dt, dti) => `
                  <tr>
                    <td><strong>${dt}</strong></td>
                    ${activeRainCols
                      .map((ri) => {
                        const v = matComp[`${dti}|${ri}`];
                        return `<td class="num" style="background:${compBg(v)};font-weight:700">${fmtPct(v, 1)}</td>`;
                      })
                      .join("")}
                    <td class="num" style="font-weight:800;background:#F8FAFC">${fmtPct(matComp[`${dti}|ALL`], 1)}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
              <tfoot>
                <tr>
                  <td>Tổng</td>
                  ${activeRainCols.map((ri) => `<td class="num">${fmtPct(totColComp[ri], 1)}</td>`).join("")}
                  <td class="num">${fmtPct(totColComp.ALL, 1)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    `;

    // Chart 1: 4 stages median by Rain (clustered/stacked horizontal bar matching PBIX)
    const rLbls = activeRainCols.map((ri) => M.rains[ri]);
    const stColors = [COLORS.sky, COLORS.teal, COLORS.warn, COLORS.navy];
    const stNames = ["1. Xác nhận", "2. Chuẩn bị", "3. Điều phối", "4. Vận chuyển"];
    makeChart("w2-stage-chart", {
      type: "bar",
      data: {
        labels: rLbls,
        datasets: [0, 1, 2, 3].map((si) => ({
          label: stNames[si],
          data: activeRainCols.map((ri) => {
            const hs = D.w2StageHists
              .filter((r) => r[0] === ri && matchGlobal(r[1], r[2], r[3], r[4], r[0]))
              .map((r) => r[5][si]);
            const v = evalHistQuantile(hs, 0.5);
            return v != null ? +v.toFixed(1) : 0;
          }),
          backgroundColor: stColors[si],
        })),
      },
      options: { indexAxis: "y", scales: { x: { beginAtZero: true, title: { display: true, text: "Phút trung vị" } }, y: { title: { display: false } } } },
    });

    // Chart 2: SLA Late % by Rain
    const rSlaVals = activeRainCols.map((ri) => {
      const s = sumOrderStats((r) => r[4] === ri);
      return s.slaElig > 0 ? +((s.late / s.slaElig) * 100).toFixed(1) : 0;
    });
    makeChart("w2-sla-rain-chart", {
      type: "bar",
      data: {
        labels: rLbls,
        datasets: [{
          label: "Tỷ lệ giao trễ SLA (%)",
          data: rSlaVals,
          backgroundColor: rSlaVals.map((v) => (v >= 6 ? COLORS.bad : v >= 4 ? COLORS.warn : COLORS.teal)),
          borderRadius: 6,
        }],
      },
      plugins: [slaRefLinesPlugin],
      options: { scales: { y: { beginAtZero: true, suggestedMax: 8, ticks: { callback: (v) => v + "%" } } } },
    });

    // Chart 3: SLA Late % by Daypart (BRT) & Rain Flag (Không mưa vs Có mưa)
    const dpCats = ["Late Night (00-05h)", "Morning (06-10h)", "Lunch Peak (11-14h)", "Afternoon (15-17h)", "Dinner Peak (18-23h)"];
    const getDpVal = (dpName, rfi) => {
      const dpi = M.dayparts.indexOf(dpName);
      let l = 0, e = 0;
      for (const r of D.w2DaypartRain) {
        if (r[0] === dpi && r[1] === rfi && matchGlobal(r[2], r[3], r[4], r[5], r[6])) { l += r[8]; e += r[9]; }
      }
      return e > 0 ? +((l / e) * 100).toFixed(1) : 0;
    };
    makeChart("w2-sla-dp-chart", {
      type: "bar",
      data: {
        labels: dpCats.map((s) => {
          const p = s.split(" (");
          return p.length === 2 ? [p[0], "(" + p[1]] : s;
        }),
        datasets: [
          { label: "Không mưa", data: dpCats.map((d) => getDpVal(d, M.rainFlags.indexOf("Không mưa"))), backgroundColor: "#94A3B8", borderRadius: 4 },
          { label: "Có mưa", data: dpCats.map((d) => getDpVal(d, M.rainFlags.indexOf("Có mưa"))), backgroundColor: COLORS.blue, borderRadius: 4 },
        ],
      },
      plugins: [slaRefLinesPlugin],
      options: { scales: { y: { beginAtZero: true, ticks: { callback: (v) => v + "%" } } } },
    });

    // Chart 4: Fee, Cost & Loss % by Rain Category
    const fcStats = activeRainCols.map((ri) => {
      let fs = 0, fc = 0, cs = 0, cc = 0, lc = 0, le = 0;
      for (const r of D.w2FeeCostCube) {
        if (r[0] === ri && matchGlobal(r[1], r[2], r[3], r[4], r[0])) {
          fs += r[5]; fc += r[6]; cs += r[7]; cc += r[8]; lc += r[9]; le += r[10];
        }
      }
      return {
        fee: fc > 0 ? +(fs / fc).toFixed(1) : 0,
        cost: cc > 0 ? +(cs / cc).toFixed(1) : 0,
        loss: le > 0 ? +((lc / le) * 100).toFixed(1) : 0,
      };
    });
    makeChart("w2-fee-loss-chart", {
      type: "bar",
      data: {
        labels: rLbls,
        datasets: [
          { label: "Phí giao thu TB / đơn", data: fcStats.map((x) => x.fee), backgroundColor: COLORS.sky, borderRadius: 4, order: 1, yAxisID: "y" },
          { label: "Chi phí giao TB / đơn", data: fcStats.map((x) => x.cost), backgroundColor: COLORS.indigo, borderRadius: 4, order: 1, yAxisID: "y" },
          { label: "Tỷ lệ đơn lỗ phí (%)", data: fcStats.map((x) => x.loss), type: "line", borderColor: COLORS.bad, backgroundColor: COLORS.bad, borderWidth: 2.5, pointRadius: 4, order: 0, yAxisID: "y1" },
        ],
      },
      options: { scales: { y: { beginAtZero: true }, y1: { min: 48, max: 58, position: "right", grid: { drawOnChartArea: false }, ticks: { callback: (v) => v + "%" } } } },
    });

    // Chart 5: Cancel % and Margin by Temp Band
    const tBands = M.tempBands.filter((t) => t !== "Thiếu dữ liệu thời tiết");
    const tStats = tBands.map((t) => {
      const ti = M.tempBands.indexOf(t);
      let o = 0, c = 0, m = 0, le = 0;
      for (const r of D.w2TempCube) {
        if (r[0] === ti && matchGlobal(r[1], r[2], r[3], r[4], r[5])) { o += r[6]; c += r[7]; m += r[8]; le += r[10]; }
      }
      return {
        mgn: le > 0 ? +(m / le).toFixed(1) : 0,
        can: o > 0 ? +((c / o) * 100).toFixed(1) : 0,
      };
    });
    const maxMgn = Math.max(...tStats.map((x) => x.mgn), 0);
    makeChart("w2-temp-chart", {
      type: "bar",
      data: {
        labels: tBands,
        datasets: [
          { label: "Biên phí giao TB / đơn (R$)", data: tStats.map((x) => x.mgn), backgroundColor: COLORS.good, borderRadius: 4, order: 1, yAxisID: "y" },
          { label: "Tỷ lệ hủy đơn (%)", data: tStats.map((x) => x.can), type: "line", borderColor: COLORS.bad, backgroundColor: COLORS.bad, borderWidth: 2.5, pointRadius: 4, order: 0, yAxisID: "y1" },
        ],
      },
      options: { scales: { y: { suggestedMin: -2.0, max: maxMgn <= 0 ? 0 : undefined }, y1: { beginAtZero: true, position: "right", grid: { drawOnChartArea: false }, ticks: { callback: (v) => v + "%" } } } },
    });
  }

  // =========================================================================
  // ROUTER & INITIALIZATION
  // =========================================================================
  function renderCurrentPage() {
    destroyCharts();
    hideTooltip();
    const root = document.getElementById("page-root");
    try {
      if (STATE.page === "d1") renderD1(root);
      else if (STATE.page === "d2") renderD2(root);
      else if (STATE.page === "d3") renderD3(root);
      else if (STATE.page === "d4") renderD4(root);
      else if (STATE.page === "d5") renderD5(root);
      else if (STATE.page === "d6") renderD6(root);
      else if (STATE.page === "w1") renderW1(root);
      else if (STATE.page === "w2") renderW2(root);
      else renderD1(root);
    } catch (err) {
      const b = document.getElementById("js-error-banner");
      if (b) {
        b.style.display = "block";
        b.textContent = "Lỗi render trang " + STATE.page + ": " + (err?.stack || err?.message || err);
      }
      console.error(err);
    }
  }

  document.getElementById("btn-reset").addEventListener("click", () => {
    STATE.m = STATE.c = STATE.ch = STATE.sg = STATE.r = STATE.pg = STATE.pk = STATE.mod = STATE.tb = -1;
    STATE.d5Growth = 0.10;
    STATE.d5FeeAdj = 1.5;
    renderSlicers();
    renderCurrentPage();
  });

  // Read URL params (?page=w2, ?hub=...)
  try {
    const params = new URLSearchParams(window.location.search);
    const pgParam = (params.get("page") || "").toLowerCase();
    if (PAGES.some((p) => p.id === pgParam)) STATE.page = pgParam;
    renderNav();
    renderSlicers();
    renderCurrentPage();
    const hubParam = params.get("hub");
    if (hubParam) {
      const hi = M.hubs.findIndex((h) => h.name === hubParam);
      if (hi >= 0) openHubDetailModal(hi);
    }
  } catch (err) {
    const b = document.getElementById("js-error-banner");
    if (b) {
      b.style.display = "block";
      b.textContent = "Lỗi khởi tạo Dashboard: " + (err?.stack || err?.message || err);
    }
    console.error(err);
  }
})();
