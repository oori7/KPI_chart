(() => {
  const pageNames = {
    overview: "국가별 무역 현황",
    industry: "산업별 무역 현황",
    dependency: "산업·국가별 분석"
  };
  const navItems = [...document.querySelectorAll(".nav-item")];
  const pages = [...document.querySelectorAll(".page")];
  const breadcrumb = document.getElementById("breadcrumbCurrent");
  const toast = document.getElementById("toast");
  let toastTimer;

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function showPage(key) {
    navItems.forEach(item => item.classList.toggle("active", item.dataset.page === key));
    pages.forEach(page => page.classList.toggle("active", page.id === `page-${key}`));
    breadcrumb.textContent = pageNames[key];
    document.getElementById("sidebar").classList.remove("open");
    window.scrollTo({top: 0, behavior: "smooth"});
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
        showToast("실제 데이터 연결 후 선택한 기준으로 분석 결과가 표시됩니다.");
      });
    });
  });

  document.getElementById("periodSelect").addEventListener("change", () => {
    showToast("분석 기간은 데이터 연결 후 적용됩니다.");
  });
  document.getElementById("currencySelect").addEventListener("change", () => {
    showToast("환율 데이터 연결 전에는 통화 변환을 수행하지 않습니다.");
  });
  document.querySelectorAll(".sync-period,.sync-currency").forEach(select => {
    select.addEventListener("change", () => showToast("데이터 연결 후 선택한 조건이 적용됩니다."));
  });
  document.getElementById("refreshButton").addEventListener("click", () => {
    showToast("현재 버전에는 API가 연결되어 있지 않습니다. 실제 통계는 불러오지 않았습니다.");
  });

  const dialog = document.getElementById("infoDialog");
  document.getElementById("infoButton").addEventListener("click", () => dialog.showModal());
  document.getElementById("closeDialog").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
})();