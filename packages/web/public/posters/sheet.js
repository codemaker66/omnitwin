(() => {
  const allCards = Array.from(document.querySelectorAll(".poster-card"));
  const sections = Array.from(document.querySelectorAll("[data-section]"));
  const filterBtns = Array.from(document.querySelectorAll("[data-filter]"));

  const lb = document.getElementById("lightbox");
  const lbImg = document.getElementById("lb-img");
  const lbCounter = document.getElementById("lb-counter");
  const lbCode = document.getElementById("lb-code");
  const lbTitle = document.getElementById("lb-title");
  const lbDl = document.getElementById("lb-dl");
  const lbStage = document.getElementById("lb-stage");
  const btnPrev = document.getElementById("lb-prev");
  const btnNext = document.getElementById("lb-next");
  const btnClose = document.getElementById("lb-close");

  let activeFilter = "all";
  let visibleCards = allCards;
  let activeIndex = -1;

  function applyFilter(filter) {
    activeFilter = filter;
    sections.forEach((sec) => {
      sec.hidden = filter !== "all" && sec.dataset.section !== filter;
    });
    filterBtns.forEach((btn) => {
      const active = btn.dataset.filter === filter;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    visibleCards = allCards.filter((card) => filter === "all" || card.dataset.group === filter);
    if (!lb.hidden) close();
  }

  function show(index) {
    if (index < 0 || index >= visibleCards.length) return;
    activeIndex = index;
    const card = visibleCards[index];
    const code = card.dataset.code || "";
    const title = card.dataset.title || "";
    const full = card.dataset.full || "";
    lbCounter.textContent = `${index + 1} / ${visibleCards.length}`;
    lbCode.textContent = code;
    lbTitle.textContent = title;
    lbImg.src = full;
    lbImg.alt = `${code} — ${title}`;
    lbDl.href = full;
    lbDl.setAttribute("download", `Trades_Hall_${code}_A1.jpg`);
    lb.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function close() {
    lb.hidden = true;
    lbImg.src = "";
    activeIndex = -1;
    document.body.style.overflow = "";
  }

  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => applyFilter(btn.dataset.filter || "all"));
  });

  allCards.forEach((card) => {
    const btn = card.querySelector(".poster-frame");
    if (btn) {
      btn.addEventListener("click", () => {
        const idx = visibleCards.indexOf(card);
        if (idx !== -1) show(idx);
      });
    }
  });

  btnClose.addEventListener("click", close);
  btnPrev.addEventListener("click", () => show((activeIndex - 1 + visibleCards.length) % visibleCards.length));
  btnNext.addEventListener("click", () => show((activeIndex + 1) % visibleCards.length));
  lbStage.addEventListener("click", (e) => {
    if (e.target === lbStage) close();
  });

  document.addEventListener("keydown", (e) => {
    if (lb.hidden) return;
    if (e.key === "Escape") close();
    else if (e.key === "ArrowLeft") show((activeIndex - 1 + visibleCards.length) % visibleCards.length);
    else if (e.key === "ArrowRight") show((activeIndex + 1) % visibleCards.length);
  });

  if (activeFilter !== "all") applyFilter("all");
})();
