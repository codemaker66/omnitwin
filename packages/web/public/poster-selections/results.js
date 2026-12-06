import { requestReview } from './api.js';
import { activity } from './activity.js';

// The owner's private view of one poster collection. The owner capability arrives in the URL fragment (never sent
// in a request or referrer), is moved into this tab's session storage and removed from the address bar.
const $ = id => document.getElementById(id);
const DECK = document.body.dataset.deck;
let posters = [], responses = [], busy = false, hasLoaded = false;
let view = 'designs', selected = 'all';
let ownerToken = location.hash.slice(1);
if (/^[A-Za-z0-9_-]{43}$/.test(ownerToken)) {
  try { sessionStorage.setItem('trades-hall-review-owner', ownerToken); } catch {}
  history.replaceState(null, '', location.pathname + location.search);
} else {
  try { ownerToken = sessionStorage.getItem('trades-hall-review-owner') || ''; } catch { ownerToken = ''; }
}

const poster = id => posters.find(item => item.id === id);
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');
const label = id => { const item = poster(id); return item ? item.label + ' · ' + item.title : id; };
const likes = r => Array.isArray(r.favourites) ? r.favourites : [];
const date = value => new Date(value).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London',
});
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, className, action) {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
function counts(id) {
  return {
    top: responses.filter(r => r.top === id).length,
    likes: responses.filter(r => likes(r).includes(id)).length,
    comments: responses.filter(r => hasText(r.comments?.[id])).length,
  };
}
function involved(r, id) { return r.top === id || likes(r).includes(id) || hasText(r.comments?.[id]); }
function compareResponses(a, b) {
  const order = $('results-sort').value;
  return order === 'name'
    ? a.reviewerName.localeCompare(b.reviewerName, 'en', { sensitivity: 'base' }) || b.updatedAt.localeCompare(a.updatedAt)
    : order === 'oldest' ? a.updatedAt.localeCompare(b.updatedAt) : b.updatedAt.localeCompare(a.updatedAt);
}
const sortResponses = items => [...items].sort(compareResponses);
function matches(...values) {
  const query = $('results-search').value.trim().toLocaleLowerCase('en');
  return !query || values.some(value => String(value || '').toLocaleLowerCase('en').includes(query));
}
function artwork(item) {
  const node = button('', 'artwork-button', () => openPreview(item));
  node.setAttribute('aria-label', 'Enlarge ' + label(item.id));
  const image = element('img');
  image.src = item.image; image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
  node.append(image);
  return node;
}
function openPreview(item) {
  $('preview-title').textContent = label(item.id);
  $('preview-image').src = item.image;
  $('preview-image').alt = 'Poster ' + item.label + ', ' + item.title;
  $('preview-note').textContent = item.room + ' · A1 pavement sign';
  $('preview-dialog').showModal();
  document.body.classList.add('dialog-open');
}
$('close-preview').addEventListener('click', () => $('preview-dialog').close());
$('preview-dialog').addEventListener('close', () => document.body.classList.remove('dialog-open'));

function selectPoster(id) { selected = id; $('design-filter').value = id; updateSelection(); render(); }
function updateSelection() {
  for (const node of $('design-list').querySelectorAll('button')) node.setAttribute('aria-pressed', String(node.dataset.design === selected));
}
function buildOverview() {
  $('response-count').textContent = String(responses.length);
  const totalComments = responses.reduce((sum, r) => sum + posters.filter(d => hasText(r.comments?.[d.id])).length + Number(hasText(r.generalComment)), 0);
  $('comment-count').textContent = String(totalComments);
  const ranked = posters.map(item => ({ ...item, ...counts(item.id) }))
    .sort((a, b) => b.top - a.top || b.likes - a.likes || b.comments - a.comments);
  const byTop = ranked.filter(item => item.top > 0 && item.top === ranked[0]?.top);
  const leaders = byTop.length ? byTop : ranked.filter(item => item.likes > 0 && item.likes === Math.max(...ranked.map(r => r.likes)));
  $('leading-label').textContent = byTop.length ? (leaders.length > 1 ? 'Joint top favourites' : 'Most top picks') : 'Most liked';
  $('leading-design').textContent = leaders.length ? leaders.map(item => item.label + ' · ' + item.title).join(' / ') : 'No choices yet';
  const all = button('All feedback', 'design-choice all-choice', () => selectPoster('all'));
  all.dataset.design = 'all'; all.append(element('span', String(responses.length)));
  const overall = button('Overall comments', 'design-choice all-choice', () => selectPoster('overall'));
  overall.dataset.design = 'overall'; overall.append(element('span', String(responses.filter(r => hasText(r.generalComment)).length)));
  $('design-list').replaceChildren(all, overall);
  for (const item of ranked) {
    const node = button('', 'design-choice', () => selectPoster(item.id));
    node.dataset.design = item.id;
    node.setAttribute('aria-label', label(item.id) + ': ' + plural(item.top, 'top pick') + ', ' + plural(item.likes, 'like') + ', ' + plural(item.comments, 'comment'));
    const image = element('img'); image.src = item.image; image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
    const copy = element('span', undefined, 'choice-copy');
    const title = element('span', undefined, 'choice-name');
    title.append(element('b', item.label), document.createTextNode(item.title));
    copy.append(title, element('span', plural(item.top, 'top pick') + ' · ' + plural(item.likes, 'like') + ' · ' + plural(item.comments, 'comment'), 'choice-counts'));
    node.append(image, copy); $('design-list').append(node);
  }
  $('design-filter').replaceChildren();
  for (const [id, title] of [['all', 'All posters'], ['overall', 'Overall comments'], ...posters.map(item => [item.id, label(item.id)])]) {
    const option = element('option', title); option.value = id; $('design-filter').append(option);
  }
  $('design-filter').value = selected;
  updateSelection();
}
function timestamp(value) {
  const node = element('time', 'Saved ' + date(value) + ' UK', 'note-date');
  node.dateTime = value;
  return node;
}
function feedbackNote(response, id) {
  const note = element('article', undefined, 'feedback-note');
  const meta = element('div', undefined, 'note-meta');
  meta.append(element('span', response.reviewerName, 'note-author'), timestamp(response.updatedAt));
  note.append(meta);
  const text = id === 'overall' ? response.generalComment : response.comments?.[id];
  note.append(element('p', hasText(text) ? text : 'Chose this poster without a written comment.', hasText(text) ? 'comment-text' : 'comment-absent'));
  if (id !== 'overall' && response.top === id) note.append(element('span', 'Their top favourite', 'favourite-badge'));
  else if (id !== 'overall' && likes(response).includes(id)) note.append(element('span', 'Liked', 'favourite-badge'));
  return note;
}
function posterSection(item, items) {
  const section = element('section', undefined, 'feedback-design');
  section.dataset.design = item.id;
  const header = element('div', undefined, 'design-header');
  const copy = element('div');
  copy.append(element('p', 'Poster ' + item.label + ' · ' + item.room, 'design-kicker'), element('h3', item.title));
  const totals = counts(item.id), summary = element('div', undefined, 'design-counts');
  summary.append(element('span', plural(totals.top, 'top pick')), element('span', plural(totals.likes, 'like')), element('span', plural(totals.comments, 'comment')));
  copy.append(summary); header.append(artwork(item), copy); section.append(header);
  for (const response of sortResponses(items)) section.append(feedbackNote(response, item.id));
  if (!items.length) section.append(element('p', 'No feedback for this poster yet.', 'feedback-note comment-absent'));
  return section;
}
function renderPosters() {
  const groups = [];
  for (const item of posters) {
    if (selected !== 'all' && selected !== item.id) continue;
    const items = responses.filter(r => involved(r, item.id) && matches(r.reviewerName, r.comments?.[item.id], label(item.id)));
    if (items.length || (selected === item.id && !$('results-search').value.trim())) groups.push({ item, items });
  }
  groups.sort((a, b) => {
    const ca = counts(a.item.id), cb = counts(b.item.id);
    return cb.top - ca.top || cb.likes - ca.likes || a.item.label.localeCompare(b.item.label);
  });
  let entries = 0;
  for (const group of groups) { entries += group.items.length; $('results-list').append(posterSection(group.item, group.items)); }
  if (selected === 'all' || selected === 'overall') {
    const overall = sortResponses(responses.filter(r => hasText(r.generalComment) && matches(r.reviewerName, r.generalComment, 'Overall comments')));
    if (overall.length) {
      const section = element('section', undefined, 'feedback-design');
      section.dataset.design = 'overall';
      section.append(element('h3', 'Overall comments', 'overall-header'));
      for (const response of overall) section.append(feedbackNote(response, 'overall'));
      $('results-list').append(section); entries += overall.length;
    }
  }
  const sections = $('results-list').children.length;
  $('match-count').textContent = entries
    ? entries + (entries === 1 ? ' feedback entry' : ' feedback entries') + ' across ' + plural(sections, 'section') + '. A person appears under every poster they liked or commented on.'
    : selected !== 'all' && selected !== 'overall' && sections ? 'No responses for this poster yet.' : 'No matching feedback.';
  return sections;
}
function responseMatches(response) {
  if (selected === 'overall' && !hasText(response.generalComment)) return false;
  if (selected !== 'all' && selected !== 'overall' && !involved(response, selected)) return false;
  const names = posters.filter(d => involved(response, d.id)).map(d => label(d.id));
  return matches(response.reviewerName, response.generalComment, ...Object.values(response.comments || {}), ...names);
}
function renderPeople() {
  const items = sortResponses(responses.filter(responseMatches));
  for (const response of items) {
    const row = element('article', undefined, 'response');
    const heading = element('div', undefined, 'response-heading');
    heading.append(element('h3', response.reviewerName), timestamp(response.updatedAt)); row.append(heading);
    const favourite = element('div', undefined, 'response-favourite');
    const topPoster = poster(response.top);
    const copy = element('div', topPoster ? 'Top favourite' : 'No top favourite');
    if (topPoster) { copy.append(element('strong', label(topPoster.id))); favourite.append(artwork(topPoster)); }
    const list = element('div', undefined, 'liked-list');
    for (const id of likes(response)) list.append(element('span', poster(id)?.label ?? id, id === response.top ? 'is-top' : ''));
    if (likes(response).length) copy.append(element('span', 'Liked ' + likes(response).length + ':', 'visually-hidden'), list);
    favourite.append(copy); row.append(favourite);
    const comments = element('div', undefined, 'response-comments');
    for (const item of posters) {
      const text = response.comments?.[item.id]; if (!hasText(text)) continue;
      const note = element('div', undefined, 'feedback-note');
      const title = element('h4');
      title.append(button(label(item.id) + ' ↗', 'inline-design', () => openPreview(item)));
      note.append(title, element('p', text, 'comment-text')); comments.append(note);
    }
    if (hasText(response.generalComment)) {
      const note = element('div', undefined, 'feedback-note');
      note.append(element('h4', 'Overall comments'), element('p', response.generalComment, 'comment-text')); comments.append(note);
    }
    if (!comments.children.length) comments.append(element('p', 'Choices made; no comments added.', 'feedback-note comment-absent'));
    row.append(comments); $('results-list').append(row);
  }
  $('match-count').textContent = plural(items.length, 'response') + (selected !== 'all' || $('results-search').value.trim() ? ' matched · Showing each person’s complete response.' : ' · Each person’s complete response.');
  return items.length;
}
function render() {
  $('view-designs').setAttribute('aria-pressed', String(view === 'designs'));
  $('view-people').setAttribute('aria-pressed', String(view === 'people'));
  $('results-list').replaceChildren();
  $('clear-filters').hidden = selected === 'all' && !$('results-search').value.trim();
  $('empty-results').hidden = responses.length > 0;
  const shown = view === 'designs' ? renderPosters() : renderPeople();
  $('no-matches').hidden = !responses.length || shown > 0;
  if (!responses.length) { $('results-list').replaceChildren(); $('match-count').textContent = ''; }
}
function clearFilters() { $('results-search').value = ''; selectPoster('all'); }
$('clear-filters').addEventListener('click', clearFilters);
$('reset-empty').addEventListener('click', clearFilters);
$('view-designs').addEventListener('click', () => { view = 'designs'; render(); });
$('view-people').addEventListener('click', () => { view = 'people'; render(); });
$('results-search').addEventListener('input', render);
$('results-sort').addEventListener('change', render);
$('design-filter').addEventListener('change', () => selectPoster($('design-filter').value));

async function refresh() {
  if (busy) return;
  if (!/^[A-Za-z0-9_-]{43}$/.test(ownerToken)) {
    $('results-status').textContent = 'Open this page using your private owner link to view saved responses.';
    $('results-status').dataset.state = 'error'; return;
  }
  busy = true; $('refresh-results').disabled = true;
  activity($('results-status'), hasLoaded ? 'Refreshing responses…' : 'Retrieving saved responses…', true);
  $('results-status').dataset.state = '';
  try {
    if (!posters.length) {
      const result = await fetch('./designs.json');
      if (!result.ok) throw Error('Could not load the poster list.');
      posters = await result.json();
    }
    const data = await requestReview({ deck: DECK, token: ownerToken, all: true });
    responses = data.responses;
    hasLoaded = true; $('results-content').hidden = false;
    $('export-results').disabled = responses.length === 0;
    buildOverview(); render();
    activity($('results-status'), 'Last refreshed ' + date(data.updatedAt || new Date().toISOString()) + ' UK');
  } catch (error) {
    // A rejected credential must not leave previously fetched private content visible.
    if (error.status === 401 || error.status === 403) {
      responses = []; hasLoaded = false; $('results-content').hidden = true;
      $('results-list').replaceChildren(); $('design-list').replaceChildren(); $('export-results').disabled = true;
    }
    const message = error.code === 'NETWORK_ERROR' ? 'Could not reach the feedback service.'
      : error.code === 'TIMEOUT' ? 'The feedback service took too long to respond.' : error.message;
    activity($('results-status'), message + (hasLoaded ? ' Previously loaded responses are still shown. Try Refresh responses again.' : ''));
    $('results-status').dataset.state = 'error';
  } finally {
    $('results-status').setAttribute('aria-busy', 'false');
    busy = false; $('refresh-results').disabled = false;
  }
}
function csvValue(value) {
  let text = String(value ?? '');
  if (/^\s*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
$('export-results').addEventListener('click', () => {
  const rows = [['Name', 'Top favourite', 'Liked', 'Saved', ...posters.map(d => 'Poster ' + d.label), 'Overall comments'],
    ...responses.map(r => [r.reviewerName, r.top ? label(r.top) : '', likes(r).map(id => poster(id)?.label ?? id).join(' '), r.updatedAt,
      ...posters.map(d => r.comments?.[d.id] || ''), r.generalComment || ''])];
  const blob = new Blob(['﻿' + rows.map(row => row.map(csvValue).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob), link = element('a');
  link.href = url; link.download = 'trades-hall-' + DECK + '-poster-feedback-' + new Date().toISOString().slice(0, 10) + '.csv';
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('refresh-results').addEventListener('click', refresh);
refresh();
