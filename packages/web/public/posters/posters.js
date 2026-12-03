(() => {
  'use strict';

  const STORAGE_KEY = 'th-posters-shortlist-v1';
  const BRIDE_KEYS = ['brono', 'masha', 'stella'];
  const BRIDE_META = {
    brono: { name: 'Girl 1 · Brono', note: 'Casting test' },
    masha: { name: 'Girl 2 · Masha', note: 'Consented on file' },
    stella: { name: 'Girl 3 · Stella', note: 'Casting test' },
  };

  const VIEW_COPY = {
    compare: {
      heading: 'Three-Bride Casting Comparison',
      subtitle: 'Identical rooms, lighting plots, headlines and Groom 3 across all twenty wedding scenes. Click any poster to enlarge and flip between brides.',
    },
    masha: {
      heading: 'Weddings · Masha',
      subtitle: 'Twenty unique fairytale wedding photographs across all five historic rooms of the 1794 Trades Hall.',
    },
    brono: {
      heading: 'Weddings · Brono',
      subtitle: 'Twenty unique fairytale wedding photographs featuring Brono across the same twenty scenes and headlines.',
    },
    stella: {
      heading: 'Weddings · Stella',
      subtitle: 'Twenty unique fairytale wedding photographs featuring Stella across the same twenty scenes and headlines.',
    },
    corporate: {
      heading: 'Corporate Events & Free Guided Tours',
      subtitle: 'Seventeen corporate event formats plus three Tuesday 2pm crafts-led free guided tour posters.',
    },
  };

  let catalog = null;
  let byId = new Map();
  let state = {
    view: 'compare',
    room: 'all',
    corpFilter: 'all',
    shortlist: loadShortlist(), // { [id]: { note: string } }
    lbList: [],
    lbIndex: 0,
  };

  const els = {
    tabs: Array.from(document.querySelectorAll('.tab')),
    heading: document.getElementById('view-heading'),
    subtitle: document.getElementById('view-subtitle'),
    subfilter: document.getElementById('subfilter-bar'),
    roomSelect: document.getElementById('room-filter'),
    root: document.getElementById('content-root'),
    slTrigger: document.getElementById('open-shortlist'),
    slCount: document.getElementById('shortlist-count'),
    lightbox: document.getElementById('lightbox'),
    lbStage: document.getElementById('lb-stage'),
    lbImage: document.getElementById('lb-image'),
    lbCode: document.getElementById('lb-code'),
    lbTitle: document.getElementById('lb-title'),
    lbMeta: document.getElementById('lb-meta'),
    lbBrideSwitch: document.getElementById('lb-bride-switch'),
    lbBridePills: Array.from(document.querySelectorAll('.bride-pill')),
    lbStar: document.getElementById('lb-star'),
    lbZoom: document.getElementById('lb-zoom'),
    lbClose: document.getElementById('lb-close'),
    lbPrev: document.getElementById('lb-prev'),
    lbNext: document.getElementById('lb-next'),
    lbPosition: document.getElementById('lb-position'),
    lbDownload: document.getElementById('lb-download'),
    slDialog: document.getElementById('shortlist-dialog'),
    slBody: document.getElementById('sl-body'),
    slClose: document.getElementById('sl-close'),
    slCopy: document.getElementById('sl-copy'),
    slClear: document.getElementById('sl-clear'),
    slStatus: document.getElementById('sl-status'),
  };

  function loadShortlist() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveShortlist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.shortlist));
    } catch {
      // Ignore storage quota / private mode failures.
    }
    updateShortlistBadge();
  }

  function isStarred(id) {
    return Object.prototype.hasOwnProperty.call(state.shortlist, id);
  }

  function toggleStar(id) {
    if (isStarred(id)) {
      delete state.shortlist[id];
    } else {
      state.shortlist[id] = { note: '' };
    }
    saveShortlist();
    syncStarButtons(id);
    if (els.lightbox.open && state.lbList[state.lbIndex] === id) {
      updateLightboxStar(id);
    }
  }

  function syncStarButtons(id) {
    const starred = isStarred(id);
    document.querySelectorAll(`.card-star[data-id="${id}"]`).forEach((btn) => {
      btn.setAttribute('aria-pressed', String(starred));
      btn.setAttribute('aria-label', starred ? 'Remove from shortlist' : 'Add to shortlist');
    });
  }

  function updateShortlistBadge() {
    els.slCount.textContent = String(Object.keys(state.shortlist).length);
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'className') node.className = v;
        else if (k === 'textContent') node.textContent = v;
        else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
      }
    }
    if (children) {
      for (const child of children) {
        if (typeof child === 'string') node.appendChild(document.createTextNode(child));
        else if (child) node.appendChild(child);
      }
    }
    return node;
  }

  function populateRooms() {
    const rooms = [];
    const seen = new Set();
    for (const item of catalog.collections.masha.items) {
      if (!seen.has(item.room)) {
        seen.add(item.room);
        rooms.push(item.room);
      }
    }
    for (const room of rooms) {
      els.roomSelect.appendChild(el('option', { value: room, textContent: room }));
    }
  }

  function renderSubfilters() {
    els.subfilter.replaceChildren();
    if (state.view !== 'corporate') return;
    const opts = [
      ['all', 'All (20)'],
      ['Corporate', 'Corporate Hire (17)'],
      ['Free Guided Tour', 'Free Guided Tours (3)'],
    ];
    for (const [val, label] of opts) {
      const btn = el('button', {
        type: 'button',
        className: 'pill-btn',
        'aria-pressed': String(state.corpFilter === val),
        textContent: label,
      });
      btn.addEventListener('click', () => {
        state.corpFilter = val;
        renderSubfilters();
        renderContent();
      });
      els.subfilter.appendChild(btn);
    }
  }

  function makeStarButton(item) {
    const starred = isStarred(item.id);
    const btn = el('button', {
      type: 'button',
      className: 'card-star',
      'data-id': item.id,
      'aria-pressed': String(starred),
      'aria-label': starred ? 'Remove from shortlist' : 'Add to shortlist',
      title: starred ? 'Remove from shortlist' : 'Star as favourite',
      textContent: '★',
    });
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleStar(item.id);
    });
    return btn;
  }

  function makePosterFrame(item, listIds) {
    const img = el('img', {
      src: item.thumb,
      alt: `${item.code} — ${item.title} (${item.room})`,
      loading: 'lazy',
      decoding: 'async',
    });
    const openBtn = el('button', {
      type: 'button',
      className: 'poster-open',
      'aria-label': `Enlarge ${item.code}: ${item.title}`,
    }, [img]);
    openBtn.addEventListener('click', () => openLightbox(item.id, listIds));
    return el('div', { className: 'poster-frame' }, [openBtn]);
  }

  function renderCompareView() {
    const scenes = catalog.compareScenes.filter((s) => state.room === 'all' || s.room === state.room);
    const allIds = [];
    for (const sc of scenes) {
      for (const bk of BRIDE_KEYS) allIds.push(sc.brides[bk]);
    }

    const stack = el('div', { className: 'compare-stack' });
    for (const sc of scenes) {
      const head = el('div', { className: 'compare-head' }, [
        el('div', { className: 'compare-head-left' }, [
          el('span', { className: 'scene-code', textContent: sc.code }),
          el('h2', { className: 'scene-title', textContent: sc.title }),
        ]),
        el('span', { className: 'scene-room', textContent: sc.room }),
      ]);

      const row = el('div', { className: 'compare-row' });
      for (const bk of BRIDE_KEYS) {
        const item = byId.get(sc.brides[bk]);
        const meta = BRIDE_META[bk];
        const col = el('article', { className: 'poster-card' }, [
          makePosterFrame(item, allIds),
          el('div', { className: 'bride-label-row' }, [
            el('div', {}, [
              el('span', { className: 'bride-name', textContent: meta.name }),
              el('span', { className: 'bride-sub', textContent: ` · ${meta.note}` }),
            ]),
            makeStarButton(item),
          ]),
        ]);
        row.appendChild(col);
      }

      stack.appendChild(el('section', { className: 'compare-scene' }, [head, row]));
    }
    return stack;
  }

  function renderCollectionGrid(groupKey) {
    const col = catalog.collections[groupKey];
    const items = col.items.filter((item) => {
      if (state.room !== 'all' && item.room !== state.room) return false;
      if (groupKey === 'corporate' && state.corpFilter !== 'all' && item.tag !== state.corpFilter) return false;
      return true;
    });
    const listIds = items.map((i) => i.id);
    const grid = el('div', { className: 'poster-grid' });
    for (const item of items) {
      const metaChildren = [el('span', { textContent: item.room })];
      if (item.tag === 'Free Guided Tour') {
        metaChildren.unshift(el('span', { className: 'tour-badge', textContent: 'Free Tour · Tue 2pm' }));
      }
      const card = el('article', { className: 'poster-card' }, [
        makePosterFrame(item, listIds),
        el('div', { className: 'card-caption' }, [
          el('span', { className: 'card-num', textContent: item.code }),
          el('span', { className: 'card-title', textContent: item.title }),
          makeStarButton(item),
          el('div', { className: 'card-meta' }, metaChildren),
        ]),
      ]);
      grid.appendChild(card);
    }
    return grid;
  }

  function renderContent() {
    const copy = VIEW_COPY[state.view];
    els.heading.textContent = copy.heading;
    els.subtitle.textContent = copy.subtitle;
    els.tabs.forEach((tab) => {
      tab.setAttribute('aria-selected', String(tab.dataset.view === state.view));
    });
    renderSubfilters();

    const node = state.view === 'compare' ? renderCompareView() : renderCollectionGrid(state.view);
    els.root.replaceChildren(node);
  }

  function setView(view, pushHash = true) {
    if (!VIEW_COPY[view]) view = 'compare';
    state.view = view;
    if (pushHash) {
      const target = `#${view}`;
      if (location.hash !== target) history.replaceState(null, '', target);
    }
    renderContent();
  }

  // Lightbox
  function openLightbox(id, listIds) {
    state.lbList = listIds.length ? listIds : [id];
    const idx = state.lbList.indexOf(id);
    state.lbIndex = idx >= 0 ? idx : 0;
    setZoom(false);
    renderLightbox();
    if (!els.lightbox.open) els.lightbox.showModal();
  }

  function setZoom(on) {
    els.lbStage.classList.toggle('is-zoomed', on);
    els.lbZoom.setAttribute('aria-pressed', String(on));
    els.lbZoom.textContent = on ? 'Fit to screen' : 'Zoom 100%';
  }

  function updateLightboxStar(id) {
    const starred = isStarred(id);
    els.lbStar.setAttribute('aria-pressed', String(starred));
    els.lbStar.textContent = starred ? '★ Shortlisted' : '★ Star';
  }

  function renderLightbox() {
    const id = state.lbList[state.lbIndex];
    const item = byId.get(id);
    if (!item) return;

    const isWed = BRIDE_KEYS.includes(item.group);
    const groupLabel = isWed ? BRIDE_META[item.group].name : item.tag;
    els.lbCode.textContent = item.code;
    els.lbTitle.textContent = item.title;
    els.lbMeta.textContent = `${groupLabel} · ${item.room}`;
    els.lbImage.src = item.full;
    els.lbImage.alt = `${item.code} — ${item.title} (${groupLabel}, ${item.room})`;
    els.lbDownload.href = item.full;
    els.lbPosition.textContent = `Poster ${state.lbIndex + 1} of ${state.lbList.length}`;
    updateLightboxStar(id);

    els.lbBrideSwitch.hidden = !isWed;
    if (isWed) {
      els.lbBridePills.forEach((pill) => {
        pill.setAttribute('aria-pressed', String(pill.dataset.bride === item.group));
      });
    }
  }

  function stepLightbox(delta) {
    if (!state.lbList.length) return;
    state.lbIndex = (state.lbIndex + delta + state.lbList.length) % state.lbList.length;
    setZoom(false);
    renderLightbox();
  }

  function switchLightboxBride(brideKey) {
    const cur = byId.get(state.lbList[state.lbIndex]);
    if (!cur || !BRIDE_KEYS.includes(cur.group)) return;
    const targetId = `${brideKey}-${cur.code.toLowerCase()}`;
    if (!byId.has(targetId)) return;
    const inList = state.lbList.indexOf(targetId);
    if (inList >= 0) {
      state.lbIndex = inList;
    } else {
      state.lbList[state.lbIndex] = targetId;
    }
    renderLightbox();
  }

  // Shortlist dialog
  function renderShortlistDialog() {
    const ids = Object.keys(state.shortlist).filter((id) => byId.has(id));
    els.slStatus.textContent = '';
    if (!ids.length) {
      els.slBody.replaceChildren(
        el('p', {
          className: 'sl-empty',
          textContent: 'No posters starred yet. Click the ★ button on any poster to add it to your shortlist.',
        })
      );
      return;
    }

    const frag = document.createDocumentFragment();
    for (const id of ids) {
      const item = byId.get(id);
      const groupName = BRIDE_KEYS.includes(item.group) ? BRIDE_META[item.group].name : 'Corporate & Tours';
      const thumb = el('img', { src: item.thumb, alt: item.title, className: 'sl-thumb' });
      const note = el('textarea', {
        className: 'sl-note',
        placeholder: 'Optional note (e.g. top choice, tweak line, preferred bride)…',
        maxlength: '400',
      });
      note.value = state.shortlist[id].note || '';
      note.addEventListener('input', () => {
        state.shortlist[id].note = note.value;
        saveShortlist();
      });

      const removeBtn = el('button', { type: 'button', className: 'sl-remove', textContent: 'Remove' });
      removeBtn.addEventListener('click', () => {
        toggleStar(id);
        renderShortlistDialog();
      });

      const row = el('div', { className: 'sl-item' }, [
        thumb,
        el('div', {}, [
          el('div', { className: 'sl-item-head', textContent: `${groupName} · ${item.code} · ${item.room}` }),
          el('div', { className: 'sl-item-title', textContent: item.title }),
          note,
        ]),
        removeBtn,
      ]);
      frag.appendChild(row);
    }
    els.slBody.replaceChildren(frag);
  }

  function buildShortlistText() {
    const ids = Object.keys(state.shortlist).filter((id) => byId.has(id));
    if (!ids.length) return '';
    const lines = ['Trades Hall of Glasgow — Poster Shortlist', ''];
    for (const id of ids) {
      const item = byId.get(id);
      const groupName = BRIDE_KEYS.includes(item.group) ? BRIDE_META[item.group].name : 'Corporate & Tours';
      const note = (state.shortlist[id].note || '').trim();
      lines.push(`- ${groupName} | ${item.code} — "${item.title}" (${item.room})${note ? ` — Note: ${note}` : ''}`);
    }
    return lines.join('\n');
  }

  function bindEvents() {
    els.tabs.forEach((tab) => {
      tab.addEventListener('click', () => setView(tab.dataset.view));
    });

    els.roomSelect.addEventListener('change', () => {
      state.room = els.roomSelect.value;
      renderContent();
    });

    els.lbClose.addEventListener('click', () => els.lightbox.close());
    els.lbPrev.addEventListener('click', () => stepLightbox(-1));
    els.lbNext.addEventListener('click', () => stepLightbox(1));
    els.lbStar.addEventListener('click', () => {
      const id = state.lbList[state.lbIndex];
      if (id) toggleStar(id);
    });
    els.lbZoom.addEventListener('click', () => setZoom(!els.lbStage.classList.contains('is-zoomed')));
    els.lbImage.addEventListener('click', () => setZoom(!els.lbStage.classList.contains('is-zoomed')));

    els.lbBridePills.forEach((pill) => {
      pill.addEventListener('click', () => switchLightboxBride(pill.dataset.bride));
    });

    document.addEventListener('keydown', (ev) => {
      if (!els.lightbox.open) return;
      if (ev.key === 'ArrowRight') { ev.preventDefault(); stepLightbox(1); }
      else if (ev.key === 'ArrowLeft') { ev.preventDefault(); stepLightbox(-1); }
      else if (ev.key === '1') switchLightboxBride('brono');
      else if (ev.key === '2') switchLightboxBride('masha');
      else if (ev.key === '3') switchLightboxBride('stella');
      else if (ev.key.toLowerCase() === 's') {
        const id = state.lbList[state.lbIndex];
        if (id) toggleStar(id);
      }
    });

    els.slTrigger.addEventListener('click', () => {
      renderShortlistDialog();
      els.slDialog.showModal();
    });
    els.slClose.addEventListener('click', () => els.slDialog.close());
    els.slCopy.addEventListener('click', async () => {
      const text = buildShortlistText();
      if (!text) {
        els.slStatus.textContent = 'Star at least one poster first.';
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        els.slStatus.textContent = 'Shortlist copied to clipboard.';
      } catch {
        els.slStatus.textContent = 'Copy blocked by browser — select text manually.';
      }
    });
    els.slClear.addEventListener('click', () => {
      const prevIds = Object.keys(state.shortlist);
      state.shortlist = {};
      saveShortlist();
      prevIds.forEach(syncStarButtons);
      renderShortlistDialog();
    });

    window.addEventListener('hashchange', () => {
      const h = location.hash.replace(/^#/, '');
      if (VIEW_COPY[h] && h !== state.view) setView(h, false);
    });
  }

  async function init() {
    updateShortlistBadge();
    bindEvents();
    try {
      const res = await fetch('./catalog.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      catalog = await res.json();
      for (const col of Object.values(catalog.collections)) {
        for (const item of col.items) byId.set(item.id, item);
      }
      populateRooms();
      const initial = location.hash.replace(/^#/, '');
      setView(VIEW_COPY[initial] ? initial : 'compare', false);
    } catch (err) {
      els.root.replaceChildren(
        el('p', { className: 'loading-note', textContent: `Unable to load poster catalogue (${err.message}).` })
      );
    }
  }

  init();
})();
