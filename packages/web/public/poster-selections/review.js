import { requestReview, respondentToken } from './api.js';
import { activity } from './activity.js';

const $ = id => document.getElementById(id);
const DECK = document.body.dataset.deck;
const DRAFT = 'trades-hall-posters-draft-' + DECK + '-v1';
let posters = [], order = [], activeId = null, view = 'poster';
let state = { reviewerName: '', favourites: [], top: null, comments: {}, generalComment: '', revision: 0 };
let dirty = false, busy = false, ready = false, hasSaved = false, editVersion = 0;

const poster = id => posters.find(item => item.id === id);
const liked = id => state.favourites.includes(id);
function status(message, kind = '') { activity($('form-status'), message, kind === 'busy'); $('form-status').dataset.state = kind; }

// Each person sees the twenty in their own order (stable for them across visits), so that position on the list
// does not decide which posters are chosen.
function seeded(text) {
  let h = 2166136261;
  for (const ch of text) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  h = h || 1;
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return (h >>> 0) / 4294967296; };
}
function shuffled(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

function snapshot() {
  const ids = posters.map(p => p.id);
  return {
    reviewerName: state.reviewerName.trim(),
    favourites: ids.filter(id => state.favourites.includes(id)),
    top: state.top,
    comments: Object.fromEntries(Object.entries(state.comments).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])),
    generalComment: state.generalComment.trim(),
    revision: state.revision,
  };
}
function saveDraft() { try { localStorage.setItem(DRAFT, JSON.stringify({ data: state, dirty, activeId })); } catch {} }
function validDraft(draft) {
  const d = draft?.data;
  if (!d || typeof d !== 'object' || typeof d.reviewerName !== 'string' || d.reviewerName.length > 100 || typeof d.generalComment !== 'string'
    || d.generalComment.length > 2000 || !Number.isInteger(d.revision) || d.revision < 0 || !Array.isArray(d.favourites)
    || !d.comments || typeof d.comments !== 'object' || Array.isArray(d.comments)) return false;
  const ids = new Set(posters.map(p => p.id));
  if (!d.favourites.every(id => ids.has(id))) return false;
  if (d.top !== null && (!ids.has(d.top) || !d.favourites.includes(d.top))) return false;
  return Object.entries(d.comments).every(([id, value]) => ids.has(id) && typeof value === 'string' && value.length <= 2000);
}
function changed() { dirty = true; editVersion++; saveDraft(); updateSummary(); if (ready) status('Draft — send when you are ready.'); }

function updateSummary() {
  const top = poster(state.top);
  const count = state.favourites.length;
  $('selection-summary').textContent = count
    ? 'Liked ' + count + (top ? ' · Top favourite: ' + top.label : ' · No top favourite yet')
    : 'No posters liked yet';
  $('like').checked = liked(activeId);
  $('top').checked = state.top === activeId;
  for (const b of document.querySelectorAll('.poster-nav')) {
    const id = b.dataset.id;
    b.classList.toggle('has-comment', Boolean(state.comments[id]?.trim()));
    b.querySelector('.nav-vote').textContent = id === state.top ? '★' : liked(id) ? '✓' : '';
  }
  $('send-feedback').textContent = hasSaved ? 'Update my choices' : 'Send my choices';
}
function setFields() {
  $('reviewer-name').value = state.reviewerName;
  $('general-comment').value = state.generalComment;
  $('poster-comment').value = state.comments[activeId] || '';
  updateSummary();
}
function showView() {
  const p = poster(activeId);
  if (!p) return;
  $('poster-image').src = view === 'sign' ? p.sign : p.image;
  $('poster-image').alt = view === 'sign'
    ? 'Poster ' + p.label + ', "' + p.title + '", in the pavement sign beside the Trades Hall\'s main door'
    : 'Poster ' + p.label + ', "' + p.title + '"';
  $('poster-media').dataset.view = view;
  $('show-poster').setAttribute('aria-pressed', String(view === 'poster'));
  $('show-sign').setAttribute('aria-pressed', String(view === 'sign'));
}
function selectPoster(id, updateUrl = true) {
  const p = poster(id);
  if (!p) return;
  activeId = id;
  $('poster-title').textContent = p.label + ' · ' + p.title;
  $('poster-room').textContent = p.room;
  showView();
  $('poster-comment').value = state.comments[id] || '';
  $('poster-comment').setAttribute('aria-label', 'Comments on poster ' + p.label);
  $('like').setAttribute('aria-label', 'I like poster ' + p.label);
  $('top').setAttribute('aria-label', 'Make poster ' + p.label + ' my top favourite');
  const at = order.indexOf(id);
  $('position').textContent = (at + 1) + ' of ' + order.length;
  for (const b of document.querySelectorAll('.poster-nav')) b.setAttribute('aria-current', String(b.dataset.id === id));
  if (updateUrl) { const u = new URL(location.href); u.searchParams.set('poster', id); history.replaceState(null, '', u); }
  updateSummary(); saveDraft();
}
function step(delta) {
  const at = order.indexOf(activeId);
  selectPoster(order[(at + delta + order.length) % order.length]);
  $('poster-media').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function navigation() {
  const nav = $('poster-navigation');
  for (const id of order) {
    const p = poster(id);
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'poster-nav'; b.dataset.id = p.id;
    b.setAttribute('aria-label', 'View poster ' + p.label + ', ' + p.title);
    const label = document.createElement('span'); label.className = 'nav-id'; label.textContent = p.label;
    const title = document.createElement('span'); title.className = 'nav-name'; title.textContent = p.title;
    const vote = document.createElement('span'); vote.className = 'nav-vote'; vote.setAttribute('aria-hidden', 'true');
    b.append(label, title, vote);
    b.addEventListener('click', () => selectPoster(p.id));
    nav.append(b);
  }
}
function showImage() {
  const p = poster(activeId);
  $('dialog-title').textContent = p.label + ' · ' + p.title;
  $('enlarged-image').src = view === 'sign' ? p.sign : p.image;
  $('enlarged-image').alt = $('poster-image').alt;
  $('image-dialog').showModal(); document.body.classList.add('dialog-open');
}

$('open-image').addEventListener('click', showImage);
$('enlarge').addEventListener('click', showImage);
$('close-dialog').addEventListener('click', () => $('image-dialog').close());
$('image-dialog').addEventListener('close', () => document.body.classList.remove('dialog-open'));
$('image-dialog').addEventListener('click', e => {
  if (e.target === $('image-dialog')) {
    const r = e.target.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
  }
});
$('show-poster').addEventListener('click', () => { view = 'poster'; showView(); });
$('show-sign').addEventListener('click', () => { view = 'sign'; showView(); });
$('previous').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));
document.addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea, select, dialog') || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
  if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
});
$('poster-comment').addEventListener('input', e => { state.comments[activeId] = e.target.value; changed(); });
$('general-comment').addEventListener('input', e => { state.generalComment = e.target.value; changed(); });
$('reviewer-name').addEventListener('input', e => { state.reviewerName = e.target.value; changed(); });
$('like').addEventListener('change', e => {
  if (e.target.checked) { if (!liked(activeId)) state.favourites = [...state.favourites, activeId]; }
  else { state.favourites = state.favourites.filter(id => id !== activeId); if (state.top === activeId) state.top = null; }
  changed();
});
$('top').addEventListener('change', e => {
  if (e.target.checked) { state.top = activeId; if (!liked(activeId)) state.favourites = [...state.favourites, activeId]; }
  else if (state.top === activeId) state.top = null;
  changed();
});

async function loadSaved({ replace = false } = {}) {
  const before = editVersion;
  status('Retrieving your saved choices…', 'busy');
  const { response } = await requestReview({ deck: DECK });
  if (response) {
    hasSaved = true;
    if (replace || (!dirty && editVersion === before)) {
      state = { reviewerName: response.reviewerName, favourites: response.favourites || [], top: response.top ?? null,
        comments: response.comments || {}, generalComment: response.generalComment || '', revision: response.revision };
      dirty = false; setFields(); status('Your saved choices are here. You can change them.', 'saved');
    } else if (state.revision !== response.revision) {
      $('reload-saved').hidden = false; status('A newer response is saved. Load it before replacing your draft.', 'error');
    } else status('Your unsent draft is restored.');
  } else status(dirty ? 'Your unsent draft is restored.' : '');
  ready = true; updateSummary(); saveDraft();
}
$('reload-saved').addEventListener('click', async () => {
  if (dirty && !confirm('Replace this unsent draft with your latest saved choices?')) return;
  try { await loadSaved({ replace: true }); $('reload-saved').hidden = true; } catch (e) { status(e.message, 'error'); }
});
$('review-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (busy) return;
  if (!state.reviewerName.trim()) { $('reviewer-name').focus(); status('Please add your name.', 'error'); return; }
  const data = snapshot();
  if (!data.favourites.length && !data.generalComment && !Object.keys(data.comments).length) {
    status('Like a poster or add a comment before sending.', 'error'); $('like').focus(); return;
  }
  busy = true; $('send-feedback').disabled = true; status('Saving your choices…', 'busy');
  const version = editVersion;
  try {
    const { response } = await requestReview({ deck: DECK, body: data });
    state.revision = response.revision; hasSaved = true;
    if (version === editVersion) { dirty = false; status('Thank you. Your choices are saved and visible to Blake.', 'saved'); }
    else status('Saved. Send again to include your latest changes.');
    $('reload-saved').hidden = true; saveDraft(); updateSummary();
  } catch (error) {
    status(error.message, 'error');
    if (error.code === 'STALE_RESPONSE') $('reload-saved').hidden = false;
  } finally { busy = false; $('send-feedback').disabled = false; }
});
window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

async function start() {
  try {
    const response = await fetch('./designs.json');
    if (!response.ok) throw Error('The posters could not be loaded. Please refresh the page.');
    posters = await response.json();
    order = shuffled(posters.map(p => p.id), seeded(respondentToken() + ':' + DECK));
    try {
      const draft = JSON.parse(localStorage.getItem(DRAFT) || 'null');
      if (validDraft(draft)) { state = { ...state, ...draft.data }; dirty = Boolean(draft.dirty); activeId = draft.activeId || null; }
    } catch {}
    navigation();
    const requested = new URL(location.href).searchParams.get('poster');
    selectPoster(poster(requested) ? requested : poster(activeId) ? activeId : order[0], false);
    setFields();
    await loadSaved();
  } catch (error) { status(error.message, 'error'); ready = true; }
}
start();
