(() => {
  const pageNames = {
    overview: "국가별 무역 현황",
    industry: "MTI 산업군별 무역 현황",
    dependency: "MTI 산업군·국가별 분석"
  };
  const navItems = [...document.querySelectorAll(".nav-item")];
  const pages = [...document.querySelectorAll(".page")];
  const breadcrumb = document.getElementById("breadcrumbCurrent");
  const toast = document.getElementById("toast");
  const fmt = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0 });
  let tradeData = null;
  let mtiMapping = null;
  let industryCache = null;
  let selectedIndustryCode = null;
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
    const svg=document.querySelector(".world-outline"),layer=document.getElementById("tradeBubbles");
    const empty=document.querySelector(".map-empty"),map=document.querySelector(".map-placeholder");
    if(!svg||!layer||!map)return;
    layer.innerHTML="";
    const metric=selectedMetric("map","trade");
    const plotted=countries.map(row=>({...row,value:tradeValue(row,metric),point:countryCoordinates[row.code]})).filter(row=>row.point&&row.value>0);
    if(empty)empty.hidden=plotted.length>0;
    let tooltip=document.getElementById("mapCountryTooltip");
    if(!tooltip){tooltip=document.createElement("div");tooltip.id="mapCountryTooltip";tooltip.className="map-country-tooltip";tooltip.setAttribute("role","status");map.appendChild(tooltip);}
    tooltip.hidden=true;
    if(!plotted.length)return;
    const maxValue=Math.max(...plotted.map(row=>row.value));
    const showTooltip=(row,event)=>{
      tooltip.innerHTML="";
      const heading=document.createElement("b");heading.textContent=`${row.name} (${row.code})`;
      const grid=document.createElement("div");grid.className="map-tooltip-grid";
      [["수출액",row.exportUsd],["수입액",row.importUsd],["교역액",row.tradeUsd]].forEach(([label,value])=>{
        const line=document.createElement("div"),key=document.createElement("span"),amount=document.createElement("strong");
        key.textContent=label;amount.textContent=formatUsd(value);line.append(key,amount);grid.appendChild(line);
      });
      tooltip.append(heading,grid);tooltip.hidden=false;
      const rect=map.getBoundingClientRect(),cx=event?.clientX??rect.left+rect.width/2,cy=event?.clientY??rect.top+rect.height/2;
      tooltip.style.left=Math.max(8,Math.min(rect.width-208,cx-rect.left+12))+"px";
      tooltip.style.top=Math.max(8,Math.min(rect.height-112,cy-rect.top+12))+"px";
    };
    plotted.forEach(row=>{
      const x=40+((row.point.lon+180)/360)*820,y=20+((80-row.point.lat)/140)*360,radius=3+15*Math.sqrt(row.value/maxValue);
      const circle=document.createElementNS(svgNS,"circle");
      circle.setAttribute("cx",x.toFixed(1));circle.setAttribute("cy",y.toFixed(1));circle.setAttribute("r",radius.toFixed(1));
      circle.setAttribute("fill",metric==="export"?"#4f83f1":metric==="import"?"#27b5a4":"#6686d9");
      circle.setAttribute("fill-opacity",metric==="trade"?"0.48":"0.55");circle.setAttribute("stroke","#fff");circle.setAttribute("stroke-width","1.5");
      circle.setAttribute("class","trade-bubble");circle.setAttribute("tabindex","0");
      circle.setAttribute("aria-label",`${row.name}. 수출액 ${formatUsd(row.exportUsd)}, 수입액 ${formatUsd(row.importUsd)}, 교역액 ${formatUsd(row.tradeUsd)}`);
      circle.addEventListener("pointerenter",event=>showTooltip(row,event));circle.addEventListener("pointermove",event=>showTooltip(row,event));
      circle.addEventListener("pointerleave",()=>{tooltip.hidden=true;});circle.addEventListener("focus",event=>showTooltip(row,event));circle.addEventListener("blur",()=>{tooltip.hidden=true;});
      layer.appendChild(circle);
    });
    const legend=document.querySelector(".map-legend");
    if(legend)legend.innerHTML=`<span><i class="legend-dot ${metric==="import"?"teal":"blue"}"></i> ${metric==="export"?"수출액":metric==="import"?"수입액":"교역액"} 기준</span><span>원 크기: 금액 규모</span><span>${plotted.length.toLocaleString("ko-KR")}개국 표시</span>`;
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
    renderCountryRankingChart(countries, selectedRank);
    const tag = document.querySelector("#page-overview .data-tag");
    if (tag) tag.textContent = `데이터 연결 완료 · ${rows.length.toLocaleString("ko-KR")}개 관측치`;
    kpis.forEach(el => el.classList.remove("muted-value"));
  }
  function renderCountryRankingChart(countries,metric){
    const host=document.querySelector(".ranking-panel .empty-table");if(!host)return;host.innerHTML="";
    if(!countries.length){replaceEmpty(host,"표시할 국가별 실제 수출입 데이터가 없습니다.");return;}
    const ranked=[...countries].sort((a,b)=>tradeValue(b,metric)-tradeValue(a,metric)).slice(0,10);
    const width=1040,height=430,left=86,right=24,top=30,bottom=120,plotW=width-left-right,plotH=height-top-bottom;
    const values=ranked.map(row=>tradeValue(row,metric)),max=Math.max(...values,1);
    const svg=document.createElementNS(svgNS,"svg");svg.setAttribute("viewBox",`0 0 ${width} ${height}`);svg.setAttribute("class","industry-bar-svg country-ranking-svg");svg.setAttribute("role","img");
    svg.setAttribute("aria-label",`국가별 ${metric==="export"?"수출액":metric==="import"?"수입액":"교역액"} TOP 10`);
    for(let tick=0;tick<=4;tick++){const y=top+plotH-tick/4*plotH;const line=document.createElementNS(svgNS,"line");line.setAttribute("x1",left);line.setAttribute("x2",width-right);line.setAttribute("y1",y);line.setAttribute("y2",y);line.setAttribute("class","chart-gridline");svg.appendChild(line);
      const label=document.createElementNS(svgNS,"text");label.setAttribute("x",left-12);label.setAttribute("y",y+4);label.setAttribute("text-anchor","end");label.setAttribute("class","chart-axis-label");label.textContent=fmt.format(Math.round(max*tick/4/1000))+"K";svg.appendChild(label);}
    const axis=document.createElementNS(svgNS,"text");axis.setAttribute("x",18);axis.setAttribute("y",top+plotH/2);axis.setAttribute("transform",`rotate(-90 18 ${top+plotH/2})`);axis.setAttribute("class","chart-axis-title");axis.textContent="금액 (USD · K)";svg.appendChild(axis);
    const slot=plotW/ranked.length,barW=Math.min(58,slot*.6);
    ranked.forEach((row,index)=>{const value=values[index],bh=value/max*plotH,x=left+slot*index+(slot-barW)/2,y=top+plotH-bh;
      const bar=document.createElementNS(svgNS,"rect");bar.setAttribute("x",x);bar.setAttribute("y",y);bar.setAttribute("width",barW);bar.setAttribute("height",Math.max(1,bh));bar.setAttribute("rx",5);bar.setAttribute("class",metric==="export"?"bar-export":metric==="import"?"bar-import":"bar-trade");
      const title=document.createElementNS(svgNS,"title");title.textContent=`${row.name}: ${formatUsd(value)}`;bar.appendChild(title);svg.appendChild(bar);
      const val=document.createElementNS(svgNS,"text");val.setAttribute("x",x+barW/2);val.setAttribute("y",Math.max(top+12,y-8));val.setAttribute("text-anchor","middle");val.setAttribute("class","chart-value-label");val.textContent=fmt.format(Math.round(value/1000));svg.appendChild(val);
      const name=document.createElementNS(svgNS,"text");name.setAttribute("x",left+slot*index+slot/2);name.setAttribute("y",top+plotH+20);name.setAttribute("text-anchor","end");name.setAttribute("transform",`rotate(-35 ${left+slot*index+slot/2} ${top+plotH+20})`);name.setAttribute("class","chart-category-label");name.textContent=row.name;svg.appendChild(name);});
    host.appendChild(svg);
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
  function mtiDataForPeriod() {
    const count = Number(document.getElementById("periodSelect").value || 5);
    if (industryCache && industryCache.count === count) return industryCache;
    const years = selectedYears();
    const totals = new Map();
    const countries = new Map();
    let matchedRows = 0, unmatchedRows = 0;
    for (const row of (tradeData.itemRows || [])) {
      const rowYear = yearOf(row);
      if (!years.has(rowYear) || rowYear < 2022) continue;
      const hs = String(row.hsCode || "").trim();
      const mti1 = mtiMapping?.hskToMti1?.[hs];
      if (!mti1) { unmatchedRows++; continue; }
      matchedRows++;
      const name = mtiMapping.mti1Names[mti1];
      if (!name) { unmatchedRows++; continue; }
      const exp = number(row.exportUsd), imp = number(row.importUsd);
      const total = totals.get(mti1) || { code: mti1, name, exportUsd: 0, importUsd: 0 };
      total.exportUsd += exp; total.importUsd += imp; totals.set(mti1, total);
      const key = mti1 + "|" + countryCode(row);
      const country = countries.get(key) || { industryCode: mti1, code: countryCode(row), name: countryName(row), exportUsd: 0, importUsd: 0 };
      country.exportUsd += exp; country.importUsd += imp; countries.set(key, country);
    }
    const items = [...totals.values()].map(item => ({ ...item, tradeUsd: item.exportUsd + item.importUsd }));
    const byIndustry = new Map();
    for (const country of countries.values()) {
      const list = byIndustry.get(country.industryCode) || [];
      list.push({ ...country, tradeUsd: country.exportUsd + country.importUsd });
      byIndustry.set(country.industryCode, list);
    }
    industryCache = { count, items, byIndustry, matchedRows, unmatchedRows };
    return industryCache;
  }

  function renderVerticalBars(container, items, metric, titleText = "금액 (USD · K)") {
    if (!container) return;
    container.innerHTML = "";
    if (!items.length) { replaceEmpty(container, "공식 MTI 매핑에 해당하는 실제 데이터가 없습니다."); return; }
    const width = 1040, height = 430, left = 112, right = 24, top = 34, bottom = 112;
    const plotW = width-left-right, plotH = height-top-bottom;
    const values = items.map(item => metric === "export" ? item.exportUsd : metric === "import" ? item.importUsd : item.tradeUsd);
    const max = Math.max(...values, 1);
    const step = max / 4;
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("class", "industry-bar-svg");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", titleText);
    for (let tick=0;tick<=4;tick++) {
      const y=top+plotH-(tick/4)*plotH;
      const line=document.createElementNS(svgNS,"line"); line.setAttribute("x1",left);line.setAttribute("x2",width-right);line.setAttribute("y1",y);line.setAttribute("y2",y);line.setAttribute("class","chart-gridline");svg.appendChild(line);
      const label=document.createElementNS(svgNS,"text");label.setAttribute("x",left-12);label.setAttribute("y",y+4);label.setAttribute("text-anchor","end");label.setAttribute("class","chart-axis-label");label.textContent=fmt.format(Math.round(step*tick/1000000))+"M";svg.appendChild(label);
    }
    const axis=document.createElementNS(svgNS,"text");axis.setAttribute("x",24);axis.setAttribute("y",top+plotH/2);axis.setAttribute("transform",`rotate(-90 24 ${top+plotH/2})`);axis.setAttribute("class","chart-axis-title");axis.textContent="금액";svg.appendChild(axis);
    const slot=plotW/items.length, barW=Math.min(54,slot*0.58);
    items.forEach((item,index)=>{
      const value=values[index], bh=value/max*plotH, x=left+slot*index+(slot-barW)/2, y=top+plotH-bh;
      const bar=document.createElementNS(svgNS,"rect");bar.setAttribute("x",x);bar.setAttribute("y",y);bar.setAttribute("width",barW);bar.setAttribute("height",Math.max(1,bh));bar.setAttribute("rx",5);bar.setAttribute("class",metric==="export"?"bar-export":metric==="import"?"bar-import":"bar-trade");svg.appendChild(bar);
      const val=document.createElementNS(svgNS,"text");val.setAttribute("x",x+barW/2);val.setAttribute("y",Math.max(top+12,y-8));val.setAttribute("text-anchor","middle");val.setAttribute("class","chart-value-label");val.textContent=fmt.format(Math.round(value/1000000))+"M";svg.appendChild(val);
      const name=document.createElementNS(svgNS,"text");name.setAttribute("x",left+slot*index+slot/2);name.setAttribute("y",top+plotH+22);name.setAttribute("text-anchor","middle");name.setAttribute("class","chart-category-label");name.textContent=item.name;svg.appendChild(name);
      const code=document.createElementNS(svgNS,"text");code.setAttribute("x",left+slot*index+slot/2);code.setAttribute("y",top+plotH+40);code.setAttribute("text-anchor","middle");code.setAttribute("class","chart-code-label");code.textContent="MTI "+item.code;svg.appendChild(code);
    });
    const unit=document.createElementNS(svgNS,"text");unit.setAttribute("x",width-right);unit.setAttribute("y",height-12);unit.setAttribute("text-anchor","end");unit.setAttribute("class","chart-axis-label");unit.textContent="단위: USD · M";svg.appendChild(unit);
    container.appendChild(svg);
  }

  function renderCountryShareChart(container, countries) {
    if (!container) return;
    container.innerHTML = "";
    if (!countries.length) { replaceEmpty(container, "해당 산업군의 국가별 실제 수출입 데이터가 없습니다."); return; }
    const totalExport=countries.reduce((sum,row)=>sum+row.exportUsd,0);
    const totalImport=countries.reduce((sum,row)=>sum+row.importUsd,0);
    const ranked=[...countries].sort((a,b)=>b.tradeUsd-a.tradeUsd).slice(0,20);
    const width=1200,height=470,left=72,right=20,top=28,bottom=145,plotW=width-left-right,plotH=height-top-bottom;
    const svg=document.createElementNS(svgNS,"svg");svg.setAttribute("viewBox",`0 0 ${width} ${height}`);svg.setAttribute("class","industry-bar-svg country-share-svg");svg.setAttribute("role","img");svg.setAttribute("aria-label","상위 20개국 수출입 비중");
    for(let tick=0;tick<=4;tick++){const y=top+plotH-(tick/4)*plotH;const line=document.createElementNS(svgNS,"line");line.setAttribute("x1",left);line.setAttribute("x2",width-right);line.setAttribute("y1",y);line.setAttribute("y2",y);line.setAttribute("class","chart-gridline");svg.appendChild(line);const label=document.createElementNS(svgNS,"text");label.setAttribute("x",left-10);label.setAttribute("y",y+4);label.setAttribute("text-anchor","end");label.setAttribute("class","chart-axis-label");label.textContent=(tick*25)+"%";svg.appendChild(label);}
    const axis=document.createElementNS(svgNS,"text");axis.setAttribute("x",17);axis.setAttribute("y",top+plotH/2);axis.setAttribute("transform",`rotate(-90 17 ${top+plotH/2})`);axis.setAttribute("class","chart-axis-title");axis.textContent="전체 산업군 수출입 중 비중";svg.appendChild(axis);
    const slot=plotW/ranked.length,barW=Math.min(18,slot*0.3);
    ranked.forEach((row,index)=>{const cx=left+slot*index+slot/2;const expShare=totalExport?row.exportUsd/totalExport*100:0;const impShare=totalImport?row.importUsd/totalImport*100:0;[[expShare,cx-barW-1,"bar-export"],[impShare,cx+1,"bar-import"]].forEach(([share,x,cls])=>{const bh=share/100*plotH;const bar=document.createElementNS(svgNS,"rect");bar.setAttribute("x",x);bar.setAttribute("y",top+plotH-bh);bar.setAttribute("width",barW);bar.setAttribute("height",Math.max(1,bh));bar.setAttribute("rx",3);bar.setAttribute("class",cls);const title=document.createElementNS(svgNS,"title");title.textContent=`${row.name}: ${cls==="bar-export"?"수출":"수입"} ${share.toFixed(2)}%`;bar.appendChild(title);svg.appendChild(bar);});const label=document.createElementNS(svgNS,"text");label.setAttribute("x",cx);label.setAttribute("y",top+plotH+18);label.setAttribute("text-anchor","end");label.setAttribute("transform",`rotate(-45 ${cx} ${top+plotH+18})`);label.setAttribute("class","chart-category-label");label.textContent=row.name;svg.appendChild(label);});
    container.appendChild(svg);
  }

  function renderIndustry() {
    if (!mtiMapping) {
      const target=document.querySelector("#page-industry .chart-panel .large-empty");
      replaceEmpty(target,"data/mti-hsk-mapping-2026.json 파일을 GitHub 저장소 data 폴더에 추가하면 공식 MTI 산업군 통계가 표시됩니다.");
      const tag=document.querySelector("#page-industry .data-tag"); if(tag)tag.textContent="공식 MTI 매핑 파일 추가 필요";
      return;
    }
    const data=mtiDataForPeriod();
    const metric=selectedMetric("industry-rank","trade");
    const ranked=[...data.items].sort((a,b)=>tradeValue(b,metric)-tradeValue(a,metric)).slice(0,10);
    const kpis=document.querySelectorAll("#page-industry .kpi-card .kpi-value");
    const topExport=[...data.items].sort((a,b)=>b.exportUsd-a.exportUsd)[0];
    const topImport=[...data.items].sort((a,b)=>b.importUsd-a.importUsd)[0];
    const topTrade=[...data.items].sort((a,b)=>b.tradeUsd-a.tradeUsd)[0];
    [topExport,topImport,topTrade].forEach((item,i)=>{setText(kpis[i],item?item.name:"—");if(item)kpis[i].classList.remove("muted-value");});
    const labels=document.querySelectorAll("#page-industry .kpi-card .kpi-foot");
    [topExport,topImport,topTrade].forEach((item,i)=>setText(labels[i],item?formatUsd(i===0?item.exportUsd:i===1?item.importUsd:item.tradeUsd):"실제 데이터 없음"));
    const tag=document.querySelector("#page-industry .data-tag");
    if(tag)tag.textContent=`MTI 매핑 완료 · 2022년 이후 ${data.matchedRows.toLocaleString("ko-KR")}행 매핑 / 미매핑 ${data.unmatchedRows.toLocaleString("ko-KR")}행`;
    const target=document.querySelector("#page-industry .chart-panel .large-empty");
    if(target){target.innerHTML="";renderVerticalBars(target,ranked,metric);const note=document.createElement("p");note.className="mapping-note";note.textContent="공식 MTI 1단위 대분류 10개 기준 · HS-MTI 연계표와 정확히 일치하는 HS 코드만 집계합니다.";target.appendChild(note);}
    const title=document.querySelector("#page-industry .chart-panel h2");
    if(title)title.textContent=`산업군 ${metric==="export"?"수출액":metric==="import"?"수입액":"교역액"} TOP 10`;
  }
  function renderDependency() {
    if (!mtiMapping) {
      replaceEmpty(document.getElementById("industryCountryPanels"),"data/mti-hsk-mapping-2026.json 파일을 GitHub 저장소 data 폴더에 추가하면 산업군별 국가 TOP 20 그래프 10개가 표시됩니다.");
      const tag=document.querySelector("#page-dependency .data-tag"); if(tag)tag.textContent="공식 MTI 매핑 파일 추가 필요";
      return;
    }
    const data=mtiDataForPeriod();
    const metric=selectedMetric("dependency-rank","trade");
    const ranked=[...data.items].sort((a,b)=>tradeValue(b,metric)-tradeValue(a,metric)).slice(0,10);
    const host=document.getElementById("industryCountryPanels");
    if(!host)return;
    host.innerHTML="";
    if(!ranked.length){replaceEmpty(host,"공식 MTI 매핑에 해당하는 산업군 데이터가 없습니다.");return;}
    if(!selectedIndustryCode||!ranked.some(item=>item.code===selectedIndustryCode))selectedIndustryCode=ranked[0].code;
    ranked.forEach((industry,index)=>{
      const panel=document.createElement("article");panel.className="industry-country-card"+(industry.code===selectedIndustryCode?" selected":"");
      const header=document.createElement("button");header.type="button";header.className="industry-country-toggle";header.setAttribute("aria-expanded",industry.code===selectedIndustryCode?"true":"false");
      const label=document.createElement("span");label.className="industry-country-rank";label.textContent=String(index+1).padStart(2,"0");
      const name=document.createElement("b");name.textContent=industry.name;
      const amount=document.createElement("strong");amount.textContent=formatUsd(tradeValue(industry,metric));
      header.append(label,name,amount);header.addEventListener("click",()=>{selectedIndustryCode=industry.code;renderDependency();});
      panel.appendChild(header);
      const body=document.createElement("div");body.className="industry-country-body";body.hidden=industry.code!==selectedIndustryCode;
      const countries=data.byIndustry.get(industry.code)||[];
      const description=document.createElement("p");description.className="mapping-note";description.textContent="국가 TOP 20 · 수출 비중은 해당 산업군 전체 수출액, 수입 비중은 해당 산업군 전체 수입액 대비 비율입니다. 분모는 수집 대상 상위 150개국 기준입니다.";body.appendChild(description);
      const legend=document.createElement("div");legend.className="chart-legend";legend.innerHTML='<span><i class="legend-dot blue"></i> 수출 비중</span><span><i class="legend-dot teal"></i> 수입 비중</span>';body.appendChild(legend);
      const chart=document.createElement("div");chart.className="industry-country-chart";body.appendChild(chart);renderCountryShareChart(chart,countries);
      panel.appendChild(body);host.appendChild(panel);
    });
    const tag=document.querySelector("#page-dependency .data-tag");
    if(tag)tag.textContent=`MTI 산업군 10개 · 미매핑 ${data.unmatchedRows.toLocaleString("ko-KR")}행`;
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
      const mappingResponse = await fetch(`data/mti-hsk-mapping-2026.json?ts=${stampQuery}`, { cache: "no-store" });
      mtiMapping = mappingResponse.ok ? await mappingResponse.json() : null;
      if (mtiMapping && (mtiMapping.year !== 2026 || !mtiMapping.hskToMti1 || !mtiMapping.mti1Names)) throw new Error("2026 MTI 매핑 파일 형식이 올바르지 않습니다.");
      const coordinateResponse = await fetch(`data/country-coordinates.json?ts=${stampQuery}`, { cache: "no-store" });
      if (!coordinateResponse.ok) throw new Error(`country-coordinates.json HTTP ${coordinateResponse.status}`);
      countryCoordinates = await coordinateResponse.json();
      const shardPayloads = await Promise.all(manifest.files.map(async file => {
        const response = await fetch(`data/${encodeURIComponent(file)}?ts=${stampQuery}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`${file} HTTP ${response.status}`);
        return response.json();
      }));
      industryCache = null;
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
