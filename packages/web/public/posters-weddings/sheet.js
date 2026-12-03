(() => {
  const cards = Array.from(document.querySelectorAll(".poster-card"));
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

  let activeIndex = -1;

  function show(index) {
    if (index < 0 || index >= cards.length) return;
    activeIndex = index;
    const card = cards[index];
    const code = card.dataset.code || "";
    const title = card.dataset.title || "";
    const full = card.dataset.full || "";
    lbCounter.textContent = `${index + 1} / ${cards.length}`;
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

  cards.forEach((card, i) => {
    const btn = card.querySelector(".poster-frame");
    if (btn) btn.addEventListener("click", () => show(i));
  });

  btnClose.addEventListener("click", close);
  btnPrev.addEventListener("click", () => show((activeIndex - 1 + cards.length) % cards.length));
  btnNext.addEventListener("click", () => show((activeIndex + 1) % cards.length));
  lbStage.addEventListener("click", (e) => {
    if (e.target === lbStage) close();
  });

  document.addEventListener("keydown", (e) => {
    if (lb.hidden) return;
    if (e.key === "Escape") close();
    else if (e.key === "ArrowLeft") show((activeIndex - 1 + cards.length) % cards.length);
    else if (e.key === "ArrowRight") show((activeIndex + 1) % cards.length);
  });
})();
