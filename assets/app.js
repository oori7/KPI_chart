(() => {
  const pageNames = {
    overview: "국가별 무역 현황",
    industry: "HS 품목별 무역 현황",
    dependency: "HS 품목·국가별 분석"
  };
  const navItems = [...document.querySelectorAll(".nav-item")];
  const pages = [...document.querySelectorAll(".page")];
  const breadcrumb = document.getElementById("breadcrumbCurrent");
  const toast = document.getElementById("toast");
  const fmt = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0 });
  let tradeData = null;
  let toastTimer;

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 3000);
  }

  function showPage(key) {
    navItems.forEach(item => item.classList.toggle("active", item.dataset.page === key));
    pages.forEach(page => page.classList.toggle("active", page.id === `page-${key}`));
    breadcrumb.textContent = pageNames[key];
    document.getElementById("sidebar").classList.remove("open");
    window.scrollTo({ top: 0, behavior: "smooth" });
    renderActivePage();
  }

  navItems.forEach(item => item.addEventListener("click", () => showPage(item.dataset.page)));
  document.getElementById("mobileMenu").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
  });

  document.querySelectorAll(".segmented").forEach(group => {
    group.querySelectorAll("button").forEach(button => {
      button.addEventListener("click", () => {
        group.querySelectorAll("button").forEach(b => b.classList.remove("selected"));
        button.classList.add("selected");
        if (tradeData) renderActivePage();
        else showToast("실제 데이터 수집 후 선택한 기준으로 표시됩니다.");
      });
    });
  });

  document.getElementById("periodSelect").addEventListener("change", () => {
    document.querySelectorAll(".sync-period").forEach(el => { el.value = document.getElementById("periodSelect").value; });
    renderActivePage();
  });
  document.querySelectorAll(".sync-period").forEach(el => el.addEventListener("change", () => {
    document.getElementById("periodSelect").value = el.selectedIndex === 0 ? "5" : el.selectedIndex === 1 ? "3" : "1";
    renderActivePage();
  }));

  const dialog = document.getElementById("infoDialog");
  document.getElementById("infoButton").addEventListener("click", () => dialog.showModal());
  document.getElementById("closeDialog").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });

  document.getElementById("refreshButton").addEventListener("click", loadData);
  document.getElementById("industrySelect").addEventListener("change", renderDependency);

  function number(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  function yearOf(row) {
    const match = String(row.year || "").match(/^(\d{4})[./-]?/);
    return match ? Number(match[1]) : null;
  }
  function selectedYears() {
    const count = Number(document.getElementById("periodSelect").value || 5);
    const lastCompleteYear = new Date().getFullYear() - 1;
    return new Set(Array.from({ length: count }, (_, i) => lastCompleteYear - i));
  }
  function inSelectedPeriod(row, years) { return years.has(yearOf(row)); }
  function countryCode(row) { return String(row.countryCode || "").trim(); }
  function countryName(row) { return String(row.countryName || countryCode(row) || "미상").trim(); }
  function tradeValue(row, kind) {
    if (kind === "export") return number(row.exportUsd);
    if (kind === "import") return number(row.importUsd);
    return number(row.exportUsd) + number(row.importUsd);
  }
  function aggregateCountries(rows) {
    const map = new Map();
    rows.forEach(row => {
      const code = countryCode(row);
      if (!code || code === "-" || !countryName(row)) return;
      const item = map.get(code) || { code, name: countryName(row), exportUsd: 0, importUsd: 0 };
      item.exportUsd += number(row.exportUsd);
      item.importUsd += number(row.importUsd);
      map.set(code, item);
    });
    return [...map.values()].map(item => ({ ...item, tradeUsd: item.exportUsd + item.importUsd, balanceUsd: item.exportUsd - item.importUsd }));
  }
  function selectedMetric(groupName, fallback = "trade") {
    return document.querySelector(`.segmented[data-segment="${groupName}"] .selected`)?.dataset.value || fallback;
  }
  function formatUsd(value) { return `${fmt.format(Math.round(value / 1000))}K`; }
  function setText(element, value) { if (element) element.textContent = value; }
  function replaceEmpty(container, message) {
    if (!container) return;
    container.innerHTML = "";
    const p = document.createElement("p");
    p.className = "empty-message";
    p.textContent = message;
    container.appendChild(p);
  }
  function makeTable(rows, metric, limit = 10) {
    const wrap = document.createElement("div");
    wrap.className = "data-table-wrap";
    const table = document.createElement("table");
    table.className = "data-table";
    const thead = document.createElement("thead");
    const head = document.createElement("tr");
    ["순위", "국가", "수출액(USD·K)", "수입액(USD·K)", "교역액(USD·K)"].forEach(label => {
      const th = document.createElement("th"); th.textContent = label; head.appendChild(th);
    });
    thead.appendChild(head); table.appendChild(thead);
    const tbody = document.createElement("tbody");
    rows.sort((a, b) => tradeValue(b, metric) - tradeValue(a, metric)).slice(0, limit).forEach((row, index) => {
      const tr = document.createElement("tr");
      [String(index + 1), `${row.name} (${row.code})`, formatUsd(row.exportUsd), formatUsd(row.importUsd), formatUsd(row.tradeUsd)].forEach(value => {
        const td = document.createElement("td"); td.textContent = value; tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.append(thead, tbody); wrap.appendChild(table); return wrap;
  }
  const svgNS = "http://www.w3.org/2000/svg";
  let countryCoordinates = {};
  function renderTradeMap(countries) {
    const svg = document.querySelector(".world-outline");
    const layer = document.getElementById("tradeBubbles");
    const empty = document.querySelector(".map-empty");
    if (!svg || !layer) return;
    layer.innerHTML = "";
    const metric = selectedMetric("map", "trade");
    const plotted = countries.map(row => ({ ...row, value: tradeValue(row, metric), point: countryCoordinates[row.code] }))
      .filter(row => row.point && row.value > 0);
    if (empty) empty.hidden = plotted.length > 0;
    if (!plotted.length) return;
    const maxValue = Math.max(...plotted.map(row => row.value));
    plotted.forEach(row => {
      const x = 40 + ((row.point.lon + 180) / 360) * 820;
      const y = 20 + ((80 - row.point.lat) / 140) * 360;
      const radius = 3 + 15 * Math.sqrt(row.value / maxValue);
      const circle = document.createElementNS(svgNS, "circle");
      circle.setAttribute("cx", x.toFixed(1));
      circle.setAttribute("cy", y.toFixed(1));
      circle.setAttribute("r", radius.toFixed(1));
      circle.setAttribute("fill", metric === "export" ? "#4f83f1" : metric === "import" ? "#27b5a4" : "#6686d9");
      circle.setAttribute("fill-opacity", metric === "trade" ? "0.48" : "0.55");
      circle.setAttribute("stroke", "#ffffff");
      circle.setAttribute("stroke-width", "1.5");
      circle.setAttribute("class", "trade-bubble");
      circle.setAttribute("tabindex", "0");
      circle.setAttribute("aria-label", `${row.name} (${row.code}): ${formatUsd(row.value)}`);
      const title = document.createElementNS(svgNS, "title");
      title.textContent = `${row.name} (${row.code})\\n수출: ${formatUsd(row.exportUsd)}\\n수입: ${formatUsd(row.importUsd)}\\n교역: ${formatUsd(row.tradeUsd)}`;
      circle.appendChild(title);
      layer.appendChild(circle);
    });
    const legend = document.querySelector(".map-legend");
    if (legend) legend.innerHTML = `<span><i class="legend-dot ${metric === "import" ? "teal" : "blue"}"></i> ${metric === "export" ? "수출액" : metric === "import" ? "수입액" : "교역액"} 기준</span><span>원 크기: 금액 규모</span><span>${plotted.length.toLocaleString("ko-KR")}개국 표시</span>`;
  }

  function renderMapExtremes(countries) {
    const host = document.getElementById("mapExtremes");
    if (!host) return;
    host.innerHTML = "";
    const positive = countries.filter(row => row.exportUsd > 0 || row.importUsd > 0);
    if (!positive.length) return;
    const stats = [
      { label: "최대 수출국", row: [...positive].sort((a,b) => b.exportUsd-a.exportUsd)[0], key: "exportUsd" },
      { label: "최소 수출국", row: [...positive].filter(r => r.exportUsd > 0).sort((a,b) => a.exportUsd-b.exportUsd)[0], key: "exportUsd" },
      { label: "최대 수입국", row: [...positive].sort((a,b) => b.importUsd-a.importUsd)[0], key: "importUsd" },
      { label: "최소 수입국", row: [...positive].filter(r => r.importUsd > 0).sort((a,b) => a.importUsd-b.importUsd)[0], key: "importUsd" }
    ];
    stats.forEach(stat => {
      if (!stat.row) return;
      const card = document.createElement("div"); card.className = "map-extreme";
      const label = document.createElement("span"); label.textContent = stat.label;
      const country = document.createElement("b"); country.textContent = `${stat.row.name} (${stat.row.code})`;
      const value = document.createElement("strong"); value.textContent = formatUsd(stat.row[stat.key]);
      card.append(label, country, value); host.appendChild(card);
    });
  }

  function renderOverview() {
    const years = selectedYears();
    const rows = (tradeData.nationRows || []).filter(row => inSelectedPeriod(row, years));
    const countries = aggregateCountries(rows);
    renderTradeMap(countries);
    renderMapExtremes(countries);
    const totalExport = countries.reduce((sum, row) => sum + row.exportUsd, 0);
    const totalImport = countries.reduce((sum, row) => sum + row.importUsd, 0);
    const kpis = document.querySelectorAll("#page-overview .kpi-card .kpi-value");
    [totalExport, totalImport, totalExport + totalImport, totalExport - totalImport].forEach((value, i) => setText(kpis[i], formatUsd(value)));
    const selectedRank = selectedMetric("country-rank", "trade");
    const emptyTable = document.querySelector(".ranking-panel .empty-table");
    if (emptyTable) { emptyTable.innerHTML = ""; emptyTable.appendChild(makeTable(countries, selectedRank)); }
    const exportLeader = [...countries].sort((a, b) => b.exportUsd - a.exportUsd)[0];
    const importLeader = [...countries].sort((a, b) => b.importUsd - a.importUsd)[0];
    const mini = document.querySelectorAll(".insight-panel .mini-stat b");
    setText(mini[0], exportLeader ? `${exportLeader.name} (${exportLeader.code})` : "—");
    setText(mini[1], importLeader ? `${importLeader.name} (${importLeader.code})` : "—");
    const hhi = (key, total) => total ? countries.reduce((sum, row) => sum + Math.pow(row[key] / total * 100, 2), 0) : null;
    const hhiPanel = document.querySelector(".insight-panel .empty-chart");
    if (hhiPanel) {
      hhiPanel.innerHTML = "";
      const title = document.createElement("b"); title.textContent = countries.length ? "국가별 수출·수입 HHI" : "분석할 데이터가 없습니다";
      const desc = document.createElement("p");
      desc.textContent = countries.length ? `수출 HHI ${fmt.format(hhi("exportUsd", totalExport))} · 수입 HHI ${fmt.format(hhi("importUsd", totalImport))} (0~10,000)` : "국가별 수출입 비중이 계산되면 집중도 지표를 확인할 수 있습니다.";
      hhiPanel.append(title, desc);
    }
    const tag = document.querySelector("#page-overview .data-tag");
    if (tag) tag.textContent = `데이터 연결 완료 · ${rows.length.toLocaleString("ko-KR")}개 관측치`;
    kpis.forEach(el => el.classList.remove("muted-value"));
  }
  function aggregateItems(rows) {
    const map = new Map();
    rows.forEach(row => {
      const code = String(row.hsCode || "").trim();
      if (!code || code === "-") return;
      const item = map.get(code) || { code, name: row.itemName || "품목명 미제공", exportUsd: 0, importUsd: 0 };
      item.exportUsd += number(row.exportUsd);
      item.importUsd += number(row.importUsd);
      map.set(code, item);
    });
    return [...map.values()].map(item => ({ ...item, tradeUsd: item.exportUsd + item.importUsd }));
  }
  function renderIndustry() {
    const years = selectedYears();
    const rows = (tradeData.itemRows || []).filter(row => inSelectedPeriod(row, years));
    const items = aggregateItems(rows);
    const byLength = new Map();
    items.forEach(item => {
      const list = byLength.get(item.code.length) || [];
      list.push(item); byLength.set(item.code.length, list);
    });
    const target = document.querySelector("#page-industry .chart-panel .large-empty");
    if (target) {
      target.innerHTML = "";
      if (!items.length) replaceEmpty(target, "품목별 국가별 API 데이터가 아직 수집되지 않았습니다.");
      else {
        const note = document.createElement("p"); note.className = "mapping-note";
        note.textContent = "아래는 HS 코드별 품목 통계입니다. 검증된 HS-MTI 매핑 전이므로 산업별 통계로 해석하지 않습니다.";
        target.appendChild(note);
        [...byLength.keys()].sort((a, b) => a - b).forEach(length => {
          const heading = document.createElement("h3"); heading.textContent = `HS ${length}단위 TOP 10`;
          target.appendChild(heading);
          const table = document.createElement("div"); table.className = "hs-rank-list";
          const metric = selectedMetric("industry-rank", "trade");
          byLength.get(length).sort((a, b) => tradeValue(b, metric) - tradeValue(a, metric)).slice(0, 10).forEach(item => {
            const line = document.createElement("div"); line.className = "hs-rank-row";
            const label = document.createElement("span"); label.textContent = `${item.code} · ${item.name}`;
            const value = document.createElement("b"); value.textContent = formatUsd(item.tradeUsd);
            line.append(label, value); table.appendChild(line);
          });
          target.appendChild(table);
        });
      }
    }
    const fourDigitMap = new Map();
    items.forEach(item => {
      const code = item.code.slice(0, 4);
      if (code.length !== 4) return;
      const group = fourDigitMap.get(code) || { code, name: item.name, exportUsd: 0, importUsd: 0 };
      group.exportUsd += item.exportUsd;
      group.importUsd += item.importUsd;
      fourDigitMap.set(code, group);
    });
    const fourDigit = [...fourDigitMap.values()].map(item => ({ ...item, tradeUsd: item.exportUsd + item.importUsd }));
    const kpis = document.querySelectorAll("#page-industry .kpi-card .kpi-value");
    document.querySelector("#page-industry .data-tag")?.replaceChildren(document.createTextNode(`데이터 연결 완료 · ${rows.length.toLocaleString("ko-KR")}개 품목 관측치`));
    const maxExport = [...fourDigit].sort((a, b) => b.exportUsd - a.exportUsd)[0];
    const maxImport = [...fourDigit].sort((a, b) => b.importUsd - a.importUsd)[0];
    const maxTrade = [...fourDigit].sort((a, b) => b.tradeUsd - a.tradeUsd)[0];
    [maxExport, maxImport, maxTrade].forEach((item, i) => { setText(kpis[i], item ? `${item.code} ${item.name}` : "—"); if (item) kpis[i].classList.remove("muted-value"); });
  }
  function renderDependency() {
    if (!tradeData) return;
    const years = selectedYears();
    const rows = (tradeData.itemRows || []).filter(row => inSelectedPeriod(row, years));
    const selector = document.getElementById("industrySelect");
    const selected = selector.value;
    const codes = new Map();
    rows.forEach(row => {
      if (!row.hsCode) return;
      const code = String(row.hsCode);
      const item = codes.get(code) || { name: row.itemName || "품목명 미제공", trade: 0 };
      item.trade += number(row.exportUsd) + number(row.importUsd);
      codes.set(code, item);
    });
    const rankedCodes = [...codes.entries()].sort((a, b) => b[1].trade - a[1].trade);
    selector.innerHTML = "";
    const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = "HS 품목코드 선택"; selector.appendChild(placeholder);
    rankedCodes.forEach(([code, item]) => {
      const option = document.createElement("option"); option.value = code; option.textContent = `${code} · ${item.name}`; selector.appendChild(option);
    });
    selector.value = codes.has(selected) ? selected : (rankedCodes[0]?.[0] || "");
    const code = selector.value;
    const countryRows = code ? rows.filter(row => String(row.hsCode) === code) : [];
    const map = new Map();
    countryRows.forEach(row => {
      const key = row.countryCode;
      if (!key) return;
      const value = map.get(key) || { code: key, name: row.countryName || key, exportUsd: 0, importUsd: 0 };
      value.exportUsd += number(row.exportUsd); value.importUsd += number(row.importUsd); map.set(key, value);
    });
    const countries = [...map.values()].map(row => ({ ...row, tradeUsd: row.exportUsd + row.importUsd }));
    const topTarget = document.querySelector("#page-dependency .chart-panel .large-empty");
    const shareTarget = document.querySelectorAll("#page-dependency .chart-panel .large-empty")[1];
    if (topTarget) {
      topTarget.innerHTML = "";
      if (!code) replaceEmpty(topTarget, "HS 품목코드를 선택하면 해당 품목의 국가별 교역 순위를 표시합니다.");
      else topTarget.appendChild(makeTable(countries, "trade", 20));
    }
    if (shareTarget) {
      shareTarget.innerHTML = "";
      if (!code || !countries.length) replaceEmpty(shareTarget, "선택한 HS 품목의 국가별 비중 데이터가 없습니다.");
      else {
        const totalExport = countries.reduce((sum, row) => sum + row.exportUsd, 0);
        const totalImport = countries.reduce((sum, row) => sum + row.importUsd, 0);
        const table = document.createElement("div"); table.className = "hs-rank-list";
        countries.sort((a, b) => b.tradeUsd - a.tradeUsd).slice(0, 20).forEach(row => {
          const line = document.createElement("div"); line.className = "hs-rank-row";
          const label = document.createElement("span"); label.textContent = `${row.name} (${row.code}) · 수출 ${totalExport ? (row.exportUsd / totalExport * 100).toFixed(2) : "0.00"}% / 수입 ${totalImport ? (row.importUsd / totalImport * 100).toFixed(2) : "0.00"}%`;
          const value = document.createElement("b"); value.textContent = formatUsd(row.tradeUsd);
          line.append(label, value); table.appendChild(line);
        });
        shareTarget.appendChild(table);
      }
    }
  }
  function renderActivePage() {
    if (!tradeData) return;
    const active = document.querySelector(".page.active")?.id;
    if (active === "page-overview") renderOverview();
    else if (active === "page-industry") renderIndustry();
    else if (active === "page-dependency") renderDependency();
  }

  async function loadData() {
    const status = document.querySelector(".status-card .status-top");
    try {
      if (status) status.textContent = "데이터 확인 중";
      const stampQuery = Date.now();
      const manifestResponse = await fetch(`data/manifest.json?ts=${stampQuery}`, { cache: "no-store" });
      if (!manifestResponse.ok) throw new Error(`manifest HTTP ${manifestResponse.status}`);
      const manifest = await manifestResponse.json();
      if (!manifest || manifest.status !== "ready" || !Array.isArray(manifest.files)) {
        throw new Error("아직 수집된 데이터가 없습니다.");
      }
      const coordinateResponse = await fetch(`data/country-coordinates.json?ts=${stampQuery}`, { cache: "no-store" });
      if (!coordinateResponse.ok) throw new Error(`country-coordinates.json HTTP ${coordinateResponse.status}`);
      countryCoordinates = await coordinateResponse.json();
      const shardPayloads = await Promise.all(manifest.files.map(async file => {
        const response = await fetch(`data/${encodeURIComponent(file)}?ts=${stampQuery}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`${file} HTTP ${response.status}`);
        return response.json();
      }));
      tradeData = {
        ...manifest,
        nationRows: shardPayloads.flatMap(shard => shard.nationRows || []),
        itemRows: shardPayloads.flatMap(shard => shard.itemRows || [])
      };
      if (status) status.textContent = "데이터 연결 완료";
      const statusMessage = document.querySelector(".status-card p");
      if (statusMessage) statusMessage.textContent = "관세청 실제 데이터가 연결되었습니다. 페이지별 분석 화면에서 확인할 수 있습니다.";
      document.querySelector(".live-indicator").innerHTML = "<i></i> 데이터 연결";
      document.querySelector(".status-card .status-dot")?.style.setProperty("background", "#24b6a4");
      document.querySelectorAll(".data-tag i, .live-indicator i").forEach(dot => dot.style.setProperty("background", "#24b6a4"));
      const stamp = manifest.meta?.collectedAt ? new Date(manifest.meta.collectedAt).toLocaleString("ko-KR") : "수집일 미상";
      const foot = document.querySelector(".sidebar-foot");
      if (foot) foot.innerHTML = `K-TRADE INSIGHT <span>${stamp}</span>`;
      renderActivePage();
      showToast(`관세청 데이터 ${stamp} 기준으로 불러왔습니다.`);
    } catch (error) {
      tradeData = null;
      if (status) status.textContent = "데이터 연결 실패";
      const statusMessage = document.querySelector(".status-card p");
      if (statusMessage) statusMessage.textContent = "데이터 파일을 불러오지 못했습니다. 새로고침 후에도 반복되면 Actions 실행 상태를 확인해 주세요.";
      document.querySelector(".live-indicator").innerHTML = "<i></i> 연결 실패";
      document.querySelector(".status-card .status-dot")?.style.setProperty("background", "#e05252");
      showToast(error.message.includes("아직 수집") ? error.message : "데이터 파일을 불러오지 못했습니다. GitHub Actions 실행 상태를 확인해 주세요.");
    }
  }

  loadData();
})();
