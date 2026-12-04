// The collection filter of the combined sheet. Opening a poster is /posters/viewer.js's (shared with the two review
// sheets since 4 December 2026): it pages through the cards the filter shows, in page order.
(() => {
  const sections = Array.from(document.querySelectorAll("[data-section]"));
  const filterBtns = Array.from(document.querySelectorAll("[data-filter]"));

  function applyFilter(filter) {
    sections.forEach((sec) => {
      sec.hidden = filter !== "all" && sec.dataset.section !== filter;
    });
    filterBtns.forEach((btn) => {
      const active = btn.dataset.filter === filter;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => applyFilter(btn.dataset.filter || "all"));
  });
})();
