import { createBluesky, isBlueskyLink } from './bluesky.js';

const THEME_KEY = 'reader:theme';
const SAVED_KEY = 'reader:saved';
const COLUMNS_KEY = 'reader:columns';

// Offline (sw.js): sem internet, o app abre com as últimas notícias baixadas.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
function markConnection() {
  document.body.classList.toggle('is-offline', !navigator.onLine);
}
addEventListener('online', markConnection);
addEventListener('offline', markConnection);
if (document.body) markConnection();
else addEventListener('DOMContentLoaded', markConnection);
const LEGACY_CATEGORY_ORDER_KEY = 'reader:categoryOrder';
const POLL_INTERVAL_MS = 5 * 60 * 1000;
const BLUESKY_POLL_MS = 2 * 60 * 1000;
const TOKEN_KEY = 'reader:githubToken';
const LAST_DISPATCH_KEY = 'reader:lastDispatch';
const DISPATCH_URL = 'https://api.github.com/repos/denispacheco-prog/reader/actions/workflows/build-deploy.yml/dispatches';
// botão "ler depois": abre uma janelinha do artigos que salva o link sozinha e fecha
const ARTIGOS_SALVAR_URL = 'https://denispacheco-prog.github.io/artigos/#salvar?auto=1&url=';
const STALE_AFTER_MS = 10 * 60 * 1000;
const MANUAL_STALE_AFTER_MS = 2 * 60 * 1000;
const FOLLOW_UP_CHECKS_MS = [75000, 150000, 240000];
const PAGE_SIZE = 50;
const MIN_COLUMN_WIDTH = 320;
const MAX_COLUMN_WIDTH = 440;
const LOAD_MORE_THRESHOLD_PX = 600;
const ADDED_COLUMNS_KEY = 'reader:addedColumns';
const LEGACY_ADDED_CATEGORIES_KEY = 'reader:addedCategories';
const HOME_ROTATION_SIZE = 13;
const HOME_ROTATION_MS = 60 * 1000;
// Keep this lap out of step with a block's item cycle (HOME_ROTATION_SIZE ×
// HOME_ROTATION_MS = 13 min): when the two match, a block reaches the top at
// the same point of its cycle every lap and some items are never on screen.
const HOME_ORDER_CYCLE_MS = 7 * 60 * 1000;
const DEFAULT_CATEGORY_ORDER = ['Brasil', 'São Paulo', 'Legislativo', 'Mundo', 'Tecnologia', 'Ciência', 'Cultura', 'Arte, Moda e Design', 'Jogos', 'Leituras', 'USP'];

// Categories merged into another one; saved decks drop their old column.
const RETIRED_COLUMN_IDS = ['category:Futurismo', 'category:Ásia'];

// Columns introduced after the deck launched. Decks that already have saved
// columns get each one inserted once, right after the column `after` (or
// first, when there is no `after`); removing it afterwards sticks.
const ADDED_COLUMNS = [
  { type: 'category', value: 'São Paulo', after: 'category:Brasil' },
  { type: 'home' },
  { type: 'category', value: 'Legislativo', after: 'category:São Paulo' },
  { type: 'category', value: 'Arte, Moda e Design', after: 'category:Cultura' },
  { type: 'category', value: 'USP', after: 'category:Leituras' },
];

const SOURCE_PALETTE = [
  '#f5a6c8',
  '#8ad8d3',
  '#f3d27e',
  '#8fd19e',
  '#d1a6ec',
  '#94bdf5',
  '#f4a09c',
  '#b9b3f6',
  '#f7bc8c',
];

function hashString(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function hueFor(name) {
  return SOURCE_PALETTE[hashString(name) % SOURCE_PALETTE.length];
}

// Pastel tones, one distinct hue per category; avatars use dark initials.
const CATEGORY_COLORS = {
  'Brasil': '#8fd19e',
  'São Paulo': '#b8c2cf',
  'Legislativo': '#c8d67f',
  'Mundo': '#f4a09c',
  'Ásia': '#f3d27e',
  'Tecnologia': '#94bdf5',
  'Ciência': '#8ad8d3',
  'Cultura': '#f5a6c8',
  'Arte, Moda e Design': '#e8c26a',
  'Jogos': '#d1a6ec',
  'Leituras': '#f7bc8c',
  'USP': '#a9c6e8',
};

// Neutral glyphs that identify category columns (header + rail). ︎ asks
// for the text presentation so they stay gray instead of becoming emoji.
const CATEGORY_SYMBOLS = {
  'Brasil': '⚑︎',
  'São Paulo': '⌂',
  'Legislativo': '§',
  'Mundo': '◎',
  'Ásia': '◑',
  'Tecnologia': '⌘',
  'Ciência': '⚛︎',
  'Cultura': '♫︎',
  'Arte, Moda e Design': '✿︎',
  'Moda': '✂︎',
  'Jogos': '♟︎',
  'Leituras': '¶',
  'Blogs': '✎︎',
  'USP': '⌖',
};

// Shorter names for the rail, which fits about 11 characters.
const CATEGORY_RAIL_LABELS = {
  'Arte, Moda e Design': 'Arte/Moda',
};

function categorySymbol(name) {
  return CATEGORY_SYMBOLS[canonicalCategory(name)] || '◆';
}

// OPML folder → column that shows it. The folders themselves stay separate:
// the build (CATEGORY_WINDOW_DAYS) and the Fox project use their names.
const CATEGORY_ALIASES = {
  'Cultura & Entretenimento': 'Cultura',
  'Futurismo': 'Tecnologia',
  'Ásia': 'Mundo',
  'Arte e Design': 'Arte, Moda e Design',
  'Moda': 'Arte, Moda e Design',
  'Ensaios': 'Leituras',
  'Blogs': 'Leituras',
};

function canonicalCategory(name) {
  return CATEGORY_ALIASES[name] || name;
}

function categoryColor(name) {
  return CATEGORY_COLORS[canonicalCategory(name)] || hueFor(name);
}

const SHADE_STEPS = [0, 0.14, -0.1, 0.24, -0.18, 0.07];

function shadeColor(hex, ratio) {
  const target = ratio >= 0 ? 255 : 0;
  const amount = Math.abs(ratio);
  const num = parseInt(hex.slice(1), 16);
  const channels = [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  const mixed = channels.map((c) => Math.round(c + (target - c) * amount));
  return `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function sourceColor(name, category) {
  if (!category) return hueFor(name);

  const step = SHADE_STEPS[hashString(name) % SHADE_STEPS.length];
  return shadeColor(categoryColor(category), step);
}

function sourceInitial(name) {
  const match = name.match(/[\p{L}\p{N}]/u);
  return match ? match[0].toUpperCase() : '•';
}

const deckEl = document.getElementById('deck');
const addColumnEl = document.getElementById('add-column');
const searchToggleEl = document.getElementById('search-toggle');
const searchPopEl = document.getElementById('search-pop');
const searchEl = document.getElementById('search');
const refreshEl = document.getElementById('refresh');
const refreshStatusEl = document.getElementById('refresh-status');
const themeToggleEl = document.getElementById('theme-toggle');
const githubTokenEl = document.getElementById('github-token');
const addDialogEl = document.getElementById('add-dialog');
const addDialogCloseEl = document.getElementById('add-dialog-close');
const addPanelEl = document.getElementById('add-panel');
const railColumnsEl = document.getElementById('rail-columns');
const compactLayout = window.matchMedia('(max-width: 640px)');

const state = {
  items: [],
  feeds: [],
  generatedAt: null,
  columns: readColumns(),
  saved: readSaved(),
  query: '',
  views: new Map(),
  addTab: 'category',
  draggedColumnId: null,
  visibilityObserver: null,
};

// --- storage ---------------------------------------------------------------

function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch (err) {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    console.error('[app] falha ao salvar no navegador:', err);
  }
}

function storageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch (err) {
    console.error('[app] falha ao limpar o navegador:', err);
  }
}

function readJson(key) {
  try {
    return JSON.parse(storageGet(key));
  } catch (err) {
    return null;
  }
}

function readColumns() {
  const stored = readJson(COLUMNS_KEY);
  if (!Array.isArray(stored)) return null;
  return stored
    .filter((col) => col && typeof col.type === 'string')
    .map((col) => ({ ...col, id: columnId(col) }))
    .filter((col) => !RETIRED_COLUMN_IDS.includes(col.id))
    // folders that now share a column: the first one keeps its place in the deck
    .map((col) => (col.type === 'category' ? { ...col, ...makeColumn('category', canonicalCategory(col.value)) } : col))
    .filter((col, i, all) => all.findIndex((c) => c.id === col.id) === i);
}

function saveColumns() {
  storageSet(COLUMNS_KEY, JSON.stringify(state.columns));
}

function readSaved() {
  const stored = readJson(SAVED_KEY);
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}

// --- saved -----------------------------------------------------------------

function isSaved(link) {
  return Object.prototype.hasOwnProperty.call(state.saved, link);
}

function toggleSaved(item) {
  if (isSaved(item.link)) {
    delete state.saved[item.link];
  } else {
    state.saved[item.link] = {
      title: item.title,
      link: item.link,
      source: item.source,
      category: item.category,
      date: item.date,
      summary: item.summary,
    };
  }
  storageSet(SAVED_KEY, JSON.stringify(state.saved));
}

function getSavedItemsSorted() {
  return Object.values(state.saved).sort((a, b) => new Date(b.date) - new Date(a.date));
}

function findItem(link) {
  return state.items.find((item) => item.link === link) || bluesky.find(link) || state.saved[link] || null;
}

// --- columns ---------------------------------------------------------------

function columnId(col) {
  return `${col.type}:${col.value || ''}`;
}

function makeColumn(type, value) {
  const col = value ? { type, value } : { type };
  col.id = columnId(col);
  return col;
}

function availableCategories() {
  const categories = new Set();
  state.feeds.forEach((feed) => {
    if (feed.category) categories.add(canonicalCategory(feed.category));
  });
  state.items.forEach((item) => {
    if (item.category) categories.add(canonicalCategory(item.category));
  });
  return [...categories];
}

function orderCategories(categories, order) {
  const baseCanonical = order.map(canonicalCategory);
  const known = categories
    .filter((category) => baseCanonical.includes(canonicalCategory(category)))
    .sort((a, b) => baseCanonical.indexOf(canonicalCategory(a)) - baseCanonical.indexOf(canonicalCategory(b)));
  const unknown = categories
    .filter((category) => !baseCanonical.includes(canonicalCategory(category)))
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
  return [...known, ...unknown];
}

function defaultColumns() {
  const legacyOrder = readJson(LEGACY_CATEGORY_ORDER_KEY);
  const order = Array.isArray(legacyOrder) && legacyOrder.length ? legacyOrder : DEFAULT_CATEGORY_ORDER;
  const categories = orderCategories(availableCategories(), order);
  return [
    makeColumn('home'),
    ...categories.map((category) => makeColumn('category', category)),
    makeColumn('saved'),
  ];
}

function applyAddedColumns() {
  const stored = readJson(ADDED_COLUMNS_KEY);
  const applied = new Set(Array.isArray(stored) ? stored : []);
  const legacy = readJson(LEGACY_ADDED_CATEGORIES_KEY);
  if (Array.isArray(legacy)) {
    legacy.forEach((category) => applied.add(columnId({ type: 'category', value: category })));
    storageRemove(LEGACY_ADDED_CATEGORIES_KEY);
  }
  // a merged column counts as added if any of its folders was
  Object.entries(CATEGORY_ALIASES).forEach(([folder, value]) => {
    if (applied.has(`category:${folder}`)) applied.add(`category:${value}`);
  });
  const available = availableCategories();
  let changed = false;

  ADDED_COLUMNS.forEach(({ type, value, after }) => {
    const col = makeColumn(type, value);
    if (applied.has(col.id)) return;
    if (type === 'category' && !available.includes(value)) return;
    applied.add(col.id);
    if (state.columns.some((c) => c.id === col.id)) return;
    const anchor = after ? state.columns.findIndex((c) => c.id === after) : -1;
    state.columns.splice(anchor + 1, 0, col);
    changed = true;
  });

  storageSet(ADDED_COLUMNS_KEY, JSON.stringify([...applied]));
  if (changed) saveColumns();
}

// The home column: one block per other column (saved and bluesky excluded), in deck
// order. Each block opens on the column's newest story and then rotates
// through up to HOME_ROTATION_SIZE of its items, preferring different
// outlets. No block shows a story that opens another block. Stories are
// matched by title too, since sibling feeds (e.g. two Folha sections)
// publish the same piece under different links.
function homeSections() {
  const firsts = new Set();
  const sections = state.columns
    .filter((col) => !['home', 'saved', 'bluesky'].includes(col.type))
    .map((col) => {
      const all = itemsForColumn(col);
      const [first] = pickHighlights(all, 1, firsts);
      if (first) {
        firsts.add(first.link);
        firsts.add(titleKey(first));
      }
      return { col, all, first };
    })
    .filter((section) => section.first);
  return sections.map(({ col, all, first }) => ({
    col,
    items: [first, ...pickHighlights(all, HOME_ROTATION_SIZE - 1, firsts)],
  }));
}

function titleKey(item) {
  return `title:${item.title.toLowerCase().replace(/\s+/g, ' ').trim()}`;
}

// "Folha de S.Paulo — Mundo" and "Folha de S.Paulo — Cotidiano" are one outlet
function outletOf(source) {
  return source.split(' — ')[0];
}

function pickHighlights(items, count, used) {
  const picked = [];
  const outlets = new Set();
  const taken = new Set(used);
  const take = (item) => {
    picked.push(item);
    outlets.add(outletOf(item.source));
    taken.add(item.link);
    taken.add(titleKey(item));
  };
  const isTaken = (item) => taken.has(item.link) || taken.has(titleKey(item));

  for (const item of items) {
    if (picked.length === count) break;
    if (!isTaken(item) && !outlets.has(outletOf(item.source))) take(item);
  }
  for (const item of items) {
    if (picked.length === count) break;
    if (!isTaken(item)) take(item);
  }
  return picked.sort((a, b) => new Date(b.date) - new Date(a.date));
}

function matchesQuery(item, query) {
  const haystack = `${item.title} ${item.source} ${item.category || ''} ${item.summary}`.toLowerCase();
  return haystack.includes(query);
}

function itemsForColumn(col) {
  let items;
  switch (col.type) {
    case 'saved':
      items = getSavedItemsSorted();
      break;
    case 'bluesky':
      items = bluesky.items();
      break;
    case 'category':
      items = state.items.filter((item) => canonicalCategory(item.category) === canonicalCategory(col.value));
      break;
    case 'feed':
      items = state.items.filter((item) => item.source === col.value);
      break;
    case 'search': {
      const term = col.value.toLowerCase();
      items = state.items.filter((item) => matchesQuery(item, term));
      break;
    }
    default:
      items = state.items;
  }

  return state.query ? items.filter((item) => matchesQuery(item, state.query)) : items;
}

function feedCategory(source) {
  const feed = state.feeds.find((f) => f.title === source);
  if (feed) return feed.category;
  const item = state.items.find((i) => i.source === source);
  return item ? item.category : null;
}

function columnInfo(col) {
  switch (col.type) {
    case 'category':
      return { title: col.value, subtitle: 'categoria', icon: categorySymbol(col.value), tint: categoryColor(col.value) };
    case 'feed': {
      const category = feedCategory(col.value);
      return {
        title: col.value,
        subtitle: category ? `fonte · ${category}` : 'fonte',
        icon: sourceInitial(col.value),
        tint: sourceColor(col.value, category),
        round: true,
      };
    }
    case 'search':
      return { title: `“${col.value}”`, subtitle: 'busca', icon: '⌕' };
    case 'saved':
      return { title: 'Salvos', subtitle: 'itens salvos', icon: '★' };
    case 'bluesky':
      return { title: 'Bluesky', subtitle: 'sua timeline', icon: '☁︎', tint: '#6cb8f0' };
    case 'home':
      return { title: 'Início', subtitle: 'destaques de cada coluna', icon: '◈' };
    default:
      return { title: 'Tudo', subtitle: 'todas as fontes', icon: '≡' };
  }
}

function emptyMessage(col) {
  if (state.query) return 'nada com essa busca nesta coluna.';
  if (col.type === 'bluesky') return bluesky.error || (bluesky.loaded ? 'nada na sua timeline por enquanto.' : 'carregando…');
  if (col.type === 'saved') return 'nenhum item salvo ainda. use ☆ nos cards para guardar.';
  return 'nada por aqui nos últimos dias.';
}

function addColumn(type, value) {
  const col = makeColumn(type, value);
  const existing = state.views.get(col.id);
  if (existing) {
    focusColumn(existing);
    return;
  }
  state.columns.push(col);
  saveColumns();
  renderDeck();
  focusColumn(state.views.get(col.id));
}

function removeColumn(id) {
  state.columns = state.columns.filter((col) => col.id !== id);
  saveColumns();
  renderDeck();
}

function moveColumn(id, delta) {
  const index = state.columns.findIndex((col) => col.id === id);
  const target = index + delta;
  if (index === -1 || target < 0 || target >= state.columns.length) return;
  const [col] = state.columns.splice(index, 1);
  state.columns.splice(target, 0, col);
  saveColumns();
  renderDeck();
  focusColumn(state.views.get(id));
}

function moveColumnBefore(id, beforeId) {
  if (id === beforeId) return;
  const index = state.columns.findIndex((col) => col.id === id);
  if (index === -1) return;
  const [col] = state.columns.splice(index, 1);
  const target = beforeId ? state.columns.findIndex((c) => c.id === beforeId) : -1;
  state.columns.splice(target === -1 ? state.columns.length : target, 0, col);
  saveColumns();
  renderDeck();
  focusColumn(state.views.get(id));
}

function focusColumn(view) {
  if (!view) return;
  view.el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  view.el.classList.remove('is-flash');
  void view.el.offsetWidth;
  view.el.classList.add('is-flash');
}

// --- rendering -------------------------------------------------------------

function formatDate(isoDate) {
  return new Date(isoDate).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function relativeTime(isoDate) {
  const minutes = Math.floor((Date.now() - new Date(isoDate).getTime()) / 60000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} d`;
  const date = new Date(isoDate);
  return `${String(date.getDate()).padStart(2, '0')} ${date.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderColumnIcon(info) {
  const icon = el('span', 'column-icon', info.icon);
  if (info.color) {
    icon.style.background = info.color;
    icon.classList.add('has-color');
  }
  if (info.round) icon.classList.add('is-round');
  return icon;
}

function renderCard(item, col) {
  if (item.bluesky) return bluesky.renderCard(item, renderCardActions(item));

  const card = el('article', 'card');
  card.dataset.link = item.link;

  const avatar = el('span', 'card-avatar', sourceInitial(item.source));
  avatar.style.setProperty('--tint', sourceColor(item.source, item.category));
  avatar.setAttribute('aria-hidden', 'true');

  const main = el('div', 'card-main');

  const meta = el('div', 'card-meta');
  const source = el('button', 'card-source', item.source);
  source.type = 'button';
  source.title = `abrir coluna de ${item.source}`;
  const time = el('time', 'card-time', relativeTime(item.date));
  time.dateTime = item.date;
  time.title = formatDate(item.date);
  meta.append(source);
  // Stories from a folder merged into another column (e.g. Ásia inside
  // Mundo) keep a small glyph of their original folder.
  if (item.category && canonicalCategory(item.category) !== item.category && CATEGORY_SYMBOLS[item.category]) {
    const mark = el('span', 'card-origin', CATEGORY_SYMBOLS[item.category]);
    mark.title = item.category;
    mark.setAttribute('aria-label', item.category);
    meta.append(mark);
  }
  meta.append(el('span', 'card-dot', '·'), time);

  const title = el('a', 'card-title', item.title);
  title.href = item.link;
  title.target = '_blank';
  title.rel = 'noopener noreferrer';

  main.append(meta, title);

  if (item.summary) {
    main.append(el('p', 'card-summary', item.summary));
  }

  main.append(renderCardActions(item));

  card.append(avatar, main);
  return card;
}

function renderCardActions(item) {
  const actions = el('div', 'card-actions');
  const save = el('button', 'card-action card-save');
  save.type = 'button';
  updateSaveButton(save, isSaved(item.link));
  const copy = el('button', 'card-action card-copy', '⧉');
  copy.type = 'button';
  copy.title = 'copiar link';
  copy.setAttribute('aria-label', 'copiar link');
  const later = el('button', 'card-action card-later', '↧');
  later.type = 'button';
  later.title = 'ler depois no artigos';
  later.setAttribute('aria-label', 'ler depois no artigos');
  actions.append(save, copy);
  // a Bluesky post goes to "ler depois" through the link it shares, if any
  if (!item.bluesky || item.readLater) actions.append(later);
  return actions;
}

function updateSaveButton(btn, saved) {
  btn.textContent = saved ? '★' : '☆';
  btn.classList.toggle('is-active', saved);
  const label = saved ? 'remover dos salvos' : 'salvar';
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

function createColumnView(col) {
  const info = columnInfo(col);
  const section = el('section', 'column');
  section.dataset.columnId = col.id;
  section.setAttribute('aria-label', info.title);

  const header = el('header', 'column-header');
  const heading = el('button', 'column-heading');
  heading.type = 'button';
  heading.title = `${info.title} — voltar ao topo`;
  const titleEl = el('span', 'column-title', info.title);
  titleEl.setAttribute('role', 'heading');
  titleEl.setAttribute('aria-level', '2');
  const subtitleEl = el('span', 'column-subtitle', info.subtitle);
  heading.append(titleEl, subtitleEl);

  const menuBtn = el('button', 'icon-btn column-menu-btn', '⋯');
  menuBtn.type = 'button';
  menuBtn.title = 'opções da coluna';
  menuBtn.setAttribute('aria-label', 'opções da coluna');
  menuBtn.setAttribute('aria-expanded', 'false');

  const menu = el('div', 'column-menu');
  menu.hidden = true;
  const menuActions = [
    ['left', '← mover para a esquerda'],
    ['right', 'mover para a direita →'],
    ['top', 'voltar ao topo'],
    ...(col.type === 'bluesky' ? [['bsky-hidden', 'contas escondidas'], ['bsky-logout', 'sair do Bluesky']] : []),
    ['remove', 'remover coluna'],
  ];
  menuActions.forEach(([action, label]) => {
    const btn = el('button', 'column-menu-item', label);
    btn.type = 'button';
    btn.dataset.action = action;
    if (action === 'remove') btn.classList.add('is-danger');
    menu.append(btn);
  });

  header.append(renderColumnIcon(info), heading, menuBtn, menu);

  const pill = el('button', 'new-pill');
  pill.type = 'button';
  pill.hidden = true;

  const body = el('div', 'column-body');
  const list = el('div', 'column-list');
  const footer = el('div', 'column-footer');
  body.append(list, footer);

  section.append(header, pill, body);

  const view = {
    col,
    el: section,
    bodyEl: body,
    listEl: list,
    footerEl: footer,
    subtitleEl,
    menuEl: menu,
    menuBtn,
    pillEl: pill,
    baseSubtitle: info.subtitle,
    items: [],
    limit: PAGE_SIZE,
    knownLinks: new Set(),
    cardByLink: new Map(),
    pendingNew: 0,
  };

  menuBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    setMenuOpen(view, menu.hidden);
  });

  menu.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    setMenuOpen(view, false);
    const action = btn.dataset.action;
    if (action === 'left') moveColumn(col.id, -1);
    else if (action === 'right') moveColumn(col.id, 1);
    else if (action === 'top') scrollColumnToTop(view);
    else if (action === 'bsky-hidden') bluesky.openHidden();
    else if (action === 'bsky-logout') bluesky.logout();
    else if (action === 'remove') removeColumn(col.id);
  });

  pill.addEventListener('click', () => scrollColumnToTop(view));
  heading.addEventListener('click', () => scrollColumnToTop(view));

  body.addEventListener('scroll', () => onColumnScroll(view), { passive: true });

  return view;
}

function setMenuOpen(view, open) {
  closeAllMenus(view);
  view.menuEl.hidden = !open;
  view.menuBtn.setAttribute('aria-expanded', String(open));
}

function closeAllMenus(except) {
  state.views.forEach((view) => {
    if (view === except) return;
    view.menuEl.hidden = true;
    view.menuBtn.setAttribute('aria-expanded', 'false');
  });
}

function scrollColumnToTop(view) {
  view.bodyEl.scrollTo({ top: 0, behavior: 'smooth' });
}

function onColumnScroll(view) {
  const body = view.bodyEl;
  if (body.scrollTop < 8 && view.pendingNew > 0) {
    view.pendingNew = 0;
    updatePill(view);
  }
  if (
    view.limit < view.items.length &&
    body.scrollTop + body.clientHeight > body.scrollHeight - LOAD_MORE_THRESHOLD_PX
  ) {
    appendNextPage(view);
  } else if (view.col.type === 'bluesky' && body.scrollTop + body.clientHeight > body.scrollHeight - LOAD_MORE_THRESHOLD_PX) {
    bluesky.loadMore();
  }
}

function appendNextPage(view) {
  const next = view.items.slice(view.limit, view.limit + PAGE_SIZE);
  view.limit += next.length;
  const fragment = document.createDocumentFragment();
  next.forEach((item) => {
    const card = renderCard(item, view.col);
    view.cardByLink.set(item.link, card);
    fragment.append(card);
  });
  view.listEl.append(fragment);
  updateFooter(view);
}

function updateFooter(view) {
  view.footerEl.textContent = '';
  if (view.items.length === 0) {
    view.footerEl.append(el('p', 'column-empty', emptyMessage(view.col)));
  } else if (view.limit >= view.items.length) {
    const more = view.col.type === 'bluesky' && bluesky.hasMore && !state.query;
    view.footerEl.append(el('p', 'column-end', more ? 'carregando mais…' : 'fim da coluna'));
  }
}

function updatePill(view) {
  view.pillEl.hidden = view.pendingNew === 0;
  view.pillEl.textContent = `↑ ${view.pendingNew} ${view.pendingNew === 1 ? 'novo' : 'novos'}`;
}

function captureColumnAnchor(view) {
  const body = view.bodyEl;
  if (body.scrollTop < 8) return null;
  for (const card of view.listEl.children) {
    if (!card.dataset.link) continue;
    if (card.offsetTop + card.offsetHeight > body.scrollTop) {
      return { link: card.dataset.link, offset: card.offsetTop - body.scrollTop };
    }
  }
  return null;
}

function renderHomeHeading(col, total) {
  const info = columnInfo(col);
  const heading = el('button', 'home-heading');
  heading.type = 'button';
  heading.dataset.columnId = col.id;
  heading.title = `ir para a coluna ${info.title}`;
  const icon = el('span', 'home-heading-icon', info.icon);
  if (info.tint) {
    icon.style.setProperty('--tint', info.tint);
    icon.classList.add('has-tint');
  }
  heading.append(icon, el('span', 'home-heading-title', info.title));
  if (total > 1) heading.append(el('span', 'home-heading-count', `1/${total}`));
  heading.append(el('span', 'home-heading-more', 'ver coluna →'));
  return heading;
}

function renderHomeCard(col, item) {
  const card = renderCard(item, col);
  const { tint } = columnInfo(col);
  if (tint) {
    card.style.setProperty('--tint', tint);
    card.classList.add('has-tint');
  }
  return card;
}

// Home blocks take turns: one advances every HOME_ROTATION_MS / blocks, so
// each block changes about once a minute and never all at the same time.
// A block under the pointer or holding focus stays put.
let homeRotationCursor = 0;

function homeView() {
  return [...state.views.values()].find((v) => v.col.type === 'home');
}

function rotateHome() {
  const view = homeView();
  const blocks = view && view.homeBlocks ? view.homeBlocks.filter((b) => b.items.length > 1) : [];
  if (blocks.length > 0 && document.visibilityState === 'visible') {
    const block = blocks[homeRotationCursor % blocks.length];
    homeRotationCursor += 1;
    if (!isHomeBlockActive(block)) advanceHomeBlock(view, block);
  }
  setTimeout(rotateHome, HOME_ROTATION_MS / Math.max(blocks.length, 1));
}

function isHomeBlockActive(block) {
  return block.heading.matches(':hover') || block.card.matches(':hover') || block.card.contains(document.activeElement);
}

function advanceHomeBlock(view, block) {
  block.index = (block.index + 1) % block.items.length;
  const card = renderHomeCard(block.col, block.items[block.index]);
  card.classList.add('is-rotating-in');
  view.cardByLink.delete(block.card.dataset.link);
  view.cardByLink.set(card.dataset.link, card);
  block.card.replaceWith(card);
  block.card = card;
  block.counterEl.textContent = `${block.index + 1}/${block.items.length}`;
}

// The blocks also take turns at the top: about every HOME_ORDER_CYCLE_MS /
// blocks, the bottom block moves up and the rest slide down, so a full lap
// takes ~7 minutes. `homeOrderShift` counts how many blocks have wrapped
// and survives data refreshes. The order holds while the pointer is over
// the column, focus is inside it, or it is scrolled away from the top.
function homeDisplayOrder(view) {
  const blocks = view.homeBlocks;
  const shift = (view.homeOrderShift || 0) % blocks.length;
  return shift ? [...blocks.slice(-shift), ...blocks.slice(0, -shift)] : blocks;
}

function shiftHomeOrder() {
  const view = homeView();
  const blocks = view && view.homeBlocks ? view.homeBlocks : [];
  const busy = view && (view.el.matches(':hover') || view.el.contains(document.activeElement) || view.bodyEl.scrollTop > 8);
  if (blocks.length > 1 && document.visibilityState === 'visible' && !busy) {
    view.homeOrderShift = ((view.homeOrderShift || 0) + 1) % blocks.length;
    const [top, ...rest] = homeDisplayOrder(view);
    const sliding = rest.flatMap((block) => [block.heading, block.card]);
    const before = sliding.map((node) => node.getBoundingClientRect().top);
    view.listEl.prepend(top.heading, top.card);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      sliding.forEach((node, i) => {
        const dy = before[i] - node.getBoundingClientRect().top;
        if (dy) node.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 500, easing: 'ease-out' });
      });
      [top.heading, top.card].forEach((node) => node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, easing: 'ease-out' }));
    }
  }
  setTimeout(shiftHomeOrder, HOME_ORDER_CYCLE_MS / Math.max(blocks.length, 1));
}

function renderColumnBody(view, { fromUpdate = false } = {}) {
  if (view.col.type === 'bluesky') {
    if (!bluesky.loggedIn) {
      // a data refresh must not wipe a form being filled in
      if (view.listEl.querySelector('.bsky-login')) return;
      view.items = [];
      view.knownLinks = new Set();
      view.pendingNew = 0;
      view.listEl.replaceChildren(bluesky.loginForm());
      view.footerEl.textContent = '';
      view.subtitleEl.textContent = view.baseSubtitle;
      updatePill(view);
      return;
    }
    if (!bluesky.loaded) bluesky.refresh();
  }

  const sections = view.col.type === 'home' ? homeSections() : null;
  const items = sections ? sections.map((section) => section.items[0]) : itemsForColumn(view.col);
  const anchor = fromUpdate ? captureColumnAnchor(view) : null;

  let newCount = 0;
  if (fromUpdate && view.knownLinks.size > 0) {
    newCount = items.filter((item) => !view.knownLinks.has(item.link)).length;
  }

  if (sections) view.limit = items.length;
  else if (!fromUpdate) view.limit = PAGE_SIZE;
  else view.limit = Math.max(PAGE_SIZE, view.limit + newCount);

  view.items = items;
  view.knownLinks = new Set(items.map((item) => item.link));
  const oldCards = view.cardByLink;
  view.cardByLink = new Map();

  const fragment = document.createDocumentFragment();
  const appendCard = (item) => {
    // Bluesky posts don't change: keep their cards so the images don't reload
    const card = (item.bluesky && oldCards.get(item.link)) || renderCard(item, view.col);
    view.cardByLink.set(item.link, card);
    fragment.append(card);
    return card;
  };
  if (sections) {
    // On fresh data each block resumes from the story it was showing, so its
    // whole cycle gets screen time; new stories come up when it wraps around.
    const showing = new Map((view.homeBlocks || []).map((block) => [block.col.id, block.items[block.index].link]));
    view.homeBlocks = sections.map((section) => {
      const index = Math.max(0, section.items.findIndex((item) => item.link === showing.get(section.col.id)));
      const heading = renderHomeHeading(section.col, section.items.length);
      const card = renderHomeCard(section.col, section.items[index]);
      view.cardByLink.set(section.items[index].link, card);
      const counterEl = heading.querySelector('.home-heading-count');
      if (counterEl) counterEl.textContent = `${index + 1}/${section.items.length}`;
      return { ...section, index, heading, card, counterEl };
    });
    homeDisplayOrder(view).forEach((block) => fragment.append(block.heading, block.card));
  } else {
    items.slice(0, view.limit).forEach(appendCard);
  }
  view.listEl.replaceChildren(fragment);
  updateFooter(view);

  view.subtitleEl.textContent = `${view.baseSubtitle} · ${items.length}`;

  if (anchor) {
    const card = view.cardByLink.get(anchor.link);
    if (card) view.bodyEl.scrollTop = card.offsetTop - anchor.offset;
    view.pendingNew += newCount;
  } else if (!fromUpdate) {
    view.bodyEl.scrollTop = 0;
    view.pendingNew = 0;
  }
  updatePill(view);
}

function renderDeck() {
  if (!state.columns) state.columns = defaultColumns();
  applyAddedColumns();

  const signature = state.columns.map((col) => col.id).join('|');
  const previous = state.views;
  state.views = new Map();
  const nodes = [];

  state.columns.forEach((col) => {
    let view = previous.get(col.id);
    if (view) {
      view.col = col;
    } else {
      view = createColumnView(col);
      renderColumnBody(view);
    }
    state.views.set(col.id, view);
    nodes.push(view.el);
  });

  // the home column mirrors the deck, so rebuild it when columns change
  if (signature !== state.columnSignature) {
    state.views.forEach((view) => {
      if (view.col.type === 'home' && previous.has(view.col.id)) renderColumnBody(view);
    });
    state.columnSignature = signature;
  }

  if (nodes.length === 0) {
    const empty = el('div', 'deck-empty');
    empty.append(el('p', null, 'nenhuma coluna no deck.'));
    const btn = el('button', 'deck-empty-btn', '＋ adicionar coluna');
    btn.type = 'button';
    btn.addEventListener('click', openAddDialog);
    empty.append(btn);
    nodes.push(empty);
  }

  deckEl.replaceChildren(...nodes);
  renderRailColumns();
  observeColumnVisibility();
}

// --- rail column list ------------------------------------------------------

function renderRailColumns() {
  const nodes = state.columns.map((col) => {
    const view = state.views.get(col.id);
    const info = columnInfo(col);
    const item = el('button', 'rail-col');
    item.type = 'button';
    item.draggable = true;
    item.dataset.columnId = col.id;
    item.setAttribute('role', 'listitem');
    item.title = `${info.title} — clique para ir, arraste para reordenar`;
    item.setAttribute('aria-label', info.title);
    const icon = renderColumnIcon(info);
    if (info.tint) {
      icon.style.setProperty('--tint', info.tint);
      icon.classList.add('has-tint');
    }
    const label = (col.type === 'category' && CATEGORY_RAIL_LABELS[canonicalCategory(col.value)]) || info.title;
    item.append(icon, el('span', 'rail-col-label', label));
    view.railEl = item;
    return item;
  });
  railColumnsEl.replaceChildren(...nodes);
}

function observeColumnVisibility() {
  if (state.visibilityObserver) state.visibilityObserver.disconnect();
  state.visibilityObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const view = state.views.get(entry.target.dataset.columnId);
      if (view && view.railEl) view.railEl.classList.toggle('is-in-view', entry.isIntersecting);
    });
  }, { root: deckEl, threshold: 0.6 });
  state.views.forEach((view) => state.visibilityObserver.observe(view.el));
}

function clearDropMarkers() {
  railColumnsEl.querySelectorAll('.drop-before, .drop-after').forEach((node) => {
    node.classList.remove('drop-before', 'drop-after');
  });
}

// Returns the rail item the dragged column should land before (null = end),
// based on which half of the hovered item the pointer is over.
function railDropTarget(event) {
  const horizontal = compactLayout.matches;
  const items = [...railColumnsEl.querySelectorAll('.rail-col')];
  for (const item of items) {
    const rect = item.getBoundingClientRect();
    const middle = horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
    if ((horizontal ? event.clientX : event.clientY) < middle) return item;
  }
  return null;
}

railColumnsEl.addEventListener('click', (event) => {
  const item = event.target.closest('.rail-col');
  if (item) focusColumn(state.views.get(item.dataset.columnId));
});

railColumnsEl.addEventListener('dragstart', (event) => {
  const item = event.target.closest('.rail-col');
  if (!item) return;
  state.draggedColumnId = item.dataset.columnId;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', item.dataset.columnId);
  requestAnimationFrame(() => item.classList.add('is-dragging'));
});

railColumnsEl.addEventListener('dragover', (event) => {
  if (!state.draggedColumnId) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  clearDropMarkers();
  const target = railDropTarget(event);
  if (target) {
    target.classList.add('drop-before');
  } else if (railColumnsEl.lastElementChild) {
    railColumnsEl.lastElementChild.classList.add('drop-after');
  }
});

railColumnsEl.addEventListener('dragleave', (event) => {
  if (!railColumnsEl.contains(event.relatedTarget)) clearDropMarkers();
});

railColumnsEl.addEventListener('drop', (event) => {
  if (!state.draggedColumnId) return;
  event.preventDefault();
  const target = railDropTarget(event);
  const id = state.draggedColumnId;
  state.draggedColumnId = null;
  clearDropMarkers();
  moveColumnBefore(id, target ? target.dataset.columnId : null);
});

railColumnsEl.addEventListener('dragend', () => {
  state.draggedColumnId = null;
  clearDropMarkers();
  railColumnsEl.querySelectorAll('.is-dragging').forEach((node) => node.classList.remove('is-dragging'));
});

function refreshAllColumns({ fromUpdate = false } = {}) {
  state.views.forEach((view) => renderColumnBody(view, { fromUpdate }));
}

// --- bluesky ---------------------------------------------------------------

// The column renders posts fetched by this browser only; see bluesky.js.
const bluesky = createBluesky({ el, relativeTime, formatDate, storageSet, storageRemove, readJson, onChange: onBlueskyChange });

function blueskyView() {
  return state.views.get(columnId({ type: 'bluesky' }));
}

function onBlueskyChange(kind) {
  const view = blueskyView();
  if (!view) return;
  if (kind === 'more') {
    const shown = Math.min(view.limit, view.items.length);
    view.items = itemsForColumn(view.col);
    view.items.forEach((item) => view.knownLinks.add(item.link));
    view.limit = shown;
    appendNextPage(view);
    view.subtitleEl.textContent = `${view.baseSubtitle} · ${view.items.length}`;
    return;
  }
  if (!bluesky.loggedIn) view.listEl.replaceChildren();
  // someone shown again after "desfazer" is not news: don't count them in the pill
  if (kind === 'reset-keep') itemsForColumn(view.col).forEach((item) => view.knownLinks.add(item.link));
  renderColumnBody(view, { fromUpdate: kind !== 'reset' });
}

function pollBluesky({ force = false } = {}) {
  if (!blueskyView() || document.visibilityState !== 'visible') return;
  if (force || Date.now() - bluesky.lastLoad >= BLUESKY_POLL_MS - 5000) bluesky.refresh();
}

function refreshSavedColumns() {
  state.views.forEach((view) => {
    if (view.col.type === 'saved') renderColumnBody(view, { fromUpdate: true });
  });
}

function syncSaveButtons(link) {
  const saved = isSaved(link);
  state.views.forEach((view) => {
    const card = view.cardByLink.get(link);
    if (card) updateSaveButton(card.querySelector('.card-save'), saved);
  });
}

function updateRelativeTimes() {
  deckEl.querySelectorAll('time.card-time').forEach((time) => {
    time.textContent = relativeTime(time.dateTime);
  });
}

// --- deck interactions -----------------------------------------------------

function readLater(link, btn) {
  const popup = window.open(ARTIGOS_SALVAR_URL + encodeURIComponent(link), 'artigos_salvar', 'width=480,height=320');
  if (!popup) {
    console.error('[app] janela do artigos bloqueada pelo navegador');
    return;
  }
  btn.classList.add('copied');
  btn.textContent = '✓';
  setTimeout(() => {
    btn.classList.remove('copied');
    btn.textContent = '↧';
  }, 1600);
}

function copyLink(link, btn) {
  navigator.clipboard.writeText(link).then(() => {
    btn.classList.add('copied');
    btn.textContent = '✓';
    setTimeout(() => {
      btn.classList.remove('copied');
      btn.textContent = '⧉';
    }, 1200);
  }).catch((err) => {
    console.error('[app] falha ao copiar link:', err);
  });
}

deckEl.addEventListener('click', (event) => {
  const heading = event.target.closest('.home-heading');
  if (heading) {
    focusColumn(state.views.get(heading.dataset.columnId));
    return;
  }

  const card = event.target.closest('.card');
  if (!card) return;
  const link = card.dataset.link;

  if (event.target.closest('.card-save')) {
    const item = findItem(link);
    if (!item) return;
    toggleSaved(item);
    syncSaveButtons(link);
    refreshSavedColumns();
    return;
  }

  if (event.target.closest('.card-copy')) {
    copyLink(link, event.target.closest('.card-copy'));
    return;
  }

  if (event.target.closest('.card-later')) {
    readLater((findItem(link) || {}).readLater || link, event.target.closest('.card-later'));
    return;
  }

  // links, pictures and menus inside a Bluesky post take care of themselves
  if (event.target.closest('a, .bsky-media, .bsky-menu, .bsky-more')) return;

  const source = event.target.closest('.card-source');
  if (source && !isBlueskyLink(link)) {
    addColumn('feed', source.textContent);
    return;
  }

  if (window.getSelection().toString()) return;
  window.open(link, '_blank', 'noopener,noreferrer');
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('.column-menu, .column-menu-btn')) closeAllMenus();
  if (!searchPopEl.hidden && !event.target.closest('#search-pop, #search-toggle')) {
    if (!state.query) setSearchOpen(false);
  }
});

// --- search ----------------------------------------------------------------

function setSearchOpen(open) {
  searchPopEl.hidden = !open;
  document.documentElement.toggleAttribute('data-rail-pinned', open);
  searchToggleEl.setAttribute('aria-expanded', String(open));
  searchToggleEl.classList.toggle('is-active', open || Boolean(state.query));
  if (open) searchEl.focus();
}

let searchDebounce = null;
searchEl.addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => {
    state.query = searchEl.value.trim().toLowerCase();
    searchToggleEl.classList.toggle('is-active', true);
    refreshAllColumns();
  }, 150);
});

searchEl.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    searchEl.value = '';
    state.query = '';
    refreshAllColumns();
    setSearchOpen(false);
    searchToggleEl.focus();
  }
});

searchToggleEl.addEventListener('click', () => setSearchOpen(searchPopEl.hidden));

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeAllMenus();
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || addDialogEl.open) return;
  event.preventDefault();
  setSearchOpen(true);
});

// --- add column dialog -----------------------------------------------------

function hasColumn(type, value) {
  return state.views.has(columnId(value ? { type, value } : { type }));
}

function addOptionButton({ label, detail, color, icon, round, type, value }) {
  const btn = el('button', 'add-option');
  btn.type = 'button';
  const iconEl = el('span', 'column-icon', icon);
  if (color) {
    iconEl.style.background = color;
    iconEl.classList.add('has-color');
  }
  if (round) iconEl.classList.add('is-round');
  const text = el('span', 'add-option-text');
  text.append(el('span', 'add-option-label', label));
  if (detail) text.append(el('span', 'add-option-detail', detail));
  btn.append(iconEl, text);

  if (hasColumn(type, value)) {
    btn.classList.add('is-present');
    btn.append(el('span', 'add-option-badge', 'no deck'));
  }

  btn.addEventListener('click', () => {
    addDialogEl.close();
    addColumn(type, value);
  });
  return btn;
}

function feedsForPicker() {
  if (state.feeds.length) return state.feeds;
  const seen = new Map();
  state.items.forEach((item) => {
    if (!seen.has(item.source)) seen.set(item.source, { title: item.source, category: item.category });
  });
  return [...seen.values()];
}

function renderAddPanel() {
  addDialogEl.querySelectorAll('.add-tab').forEach((tab) => {
    const active = tab.dataset.tab === state.addTab;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  });

  addPanelEl.replaceChildren();

  if (state.addTab === 'category') {
    const counts = new Map();
    feedsForPicker().forEach((feed) => {
      if (feed.category) counts.set(feed.category, (counts.get(feed.category) || 0) + 1);
    });
    const grid = el('div', 'add-grid');
    orderCategories(availableCategories(), DEFAULT_CATEGORY_ORDER).forEach((category) => {
      const n = counts.get(category) || 0;
      grid.append(addOptionButton({
        label: category,
        detail: `${n} ${n === 1 ? 'fonte' : 'fontes'}`,
        icon: categorySymbol(category),
        type: 'category',
        value: category,
      }));
    });
    addPanelEl.append(grid);
    return;
  }

  if (state.addTab === 'feed') {
    const filter = el('input', 'add-input');
    filter.type = 'search';
    filter.placeholder = 'Filtrar fontes...';
    filter.autocomplete = 'off';
    const list = el('div', 'add-list');
    const feeds = [...feedsForPicker()].sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' }));

    const renderList = () => {
      const term = filter.value.trim().toLowerCase();
      list.replaceChildren(
        ...feeds
          .filter((feed) => !term || `${feed.title} ${feed.category || ''}`.toLowerCase().includes(term))
          .map((feed) => addOptionButton({
            label: feed.title,
            detail: feed.category,
            icon: sourceInitial(feed.title),
            round: true,
            type: 'feed',
            value: feed.title,
          })),
      );
      if (!list.children.length) list.append(el('p', 'column-empty', 'nenhuma fonte encontrada.'));
    };

    filter.addEventListener('input', renderList);
    renderList();
    addPanelEl.append(filter, list);
    filter.focus();
    return;
  }

  if (state.addTab === 'search') {
    const row = el('div', 'add-search-row');
    const input = el('input', 'add-input');
    input.type = 'text';
    input.placeholder = 'Termo, ex.: eleições, nintendo, IA...';
    input.autocomplete = 'off';
    const submit = el('button', 'add-submit', 'Adicionar');
    submit.type = 'button';
    const commit = () => {
      const term = input.value.trim();
      if (!term) {
        input.focus();
        return;
      }
      addDialogEl.close();
      addColumn('search', term);
    };
    submit.addEventListener('click', commit);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commit();
      }
    });
    row.append(input, submit);
    addPanelEl.append(
      row,
      el('p', 'add-hint', 'A coluna mostra os itens de todas as fontes cujo título, fonte ou resumo contém o termo.'),
    );
    input.focus();
    return;
  }

  const grid = el('div', 'add-grid');
  grid.append(
    addOptionButton({ label: 'Início', detail: 'um destaque de cada coluna, em rodízio', icon: '◈', type: 'home' }),
    addOptionButton({ label: 'Tudo', detail: 'todas as fontes juntas', icon: '≡', type: 'all' }),
    addOptionButton({ label: 'Salvos', detail: 'itens marcados com ☆', icon: '★', type: 'saved' }),
    addOptionButton({ label: 'Bluesky', detail: 'sua timeline, só neste navegador', icon: '☁︎', type: 'bluesky' }),
  );
  addPanelEl.append(grid);
}

function openAddDialog() {
  renderAddPanel();
  addDialogEl.showModal();
}

addDialogEl.querySelectorAll('.add-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    state.addTab = tab.dataset.tab;
    renderAddPanel();
  });
});

addDialogCloseEl.addEventListener('click', () => addDialogEl.close());
addDialogEl.addEventListener('click', (event) => {
  if (event.target === addDialogEl) addDialogEl.close();
});
addColumnEl.addEventListener('click', openAddDialog);

// --- data ------------------------------------------------------------------

function updateRefreshStatus() {
  if (!state.generatedAt) {
    refreshStatusEl.textContent = '';
    return;
  }
  const label = relativeTime(state.generatedAt);
  refreshStatusEl.textContent = label;
  const full = `atualizado ${label === 'agora' ? 'agora' : `há ${label}`} (${formatDate(state.generatedAt)})`;
  refreshStatusEl.title = full;
  refreshEl.title = `atualizar agora — ${full}`;
}

function applyReaderData(data, { initial = false } = {}) {
  state.items = data.items || [];
  state.feeds = data.feeds || [];
  state.generatedAt = data.generatedAt || null;

  if (initial) {
    renderDeck();
  } else {
    refreshAllColumns({ fromUpdate: true });
  }
  updateRefreshStatus();
}

let fetching = false;

async function checkForUpdates({ manual = false } = {}) {
  if (fetching) return;
  fetching = true;
  refreshEl.classList.add('is-spinning');
  let fresh = false;
  try {
    const response = await fetch(`reader.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!data.generatedAt || data.generatedAt !== state.generatedAt) {
      applyReaderData(data);
      fresh = true;
    }
  } catch (err) {
    if (manual) flashStatus('erro');
    console.error('[app] falha ao verificar atualização:', err);
    return;
  } finally {
    fetching = false;
    refreshEl.classList.remove('is-spinning');
  }

  if (fresh) clearFollowUps();
  const dispatch = await maybeTriggerBuild({ manual });
  if (!manual) return;
  if (dispatch === 'sent') flashStatus('buscando feeds…');
  else if (dispatch === 'error') flashStatus('token inválido');
  else if (!fresh) flashStatus('sem novidades');
}

// GitHub's own cron for free repos runs hours late, so when the data is stale
// and this browser has a token, ask GitHub to run the build right away
// (workflow_dispatch) and re-check a few times while it deploys.
let followUpTimers = [];

function clearFollowUps() {
  followUpTimers.forEach(clearTimeout);
  followUpTimers = [];
}

async function maybeTriggerBuild({ manual = false } = {}) {
  const token = storageGet(TOKEN_KEY);
  if (!token || !state.generatedAt) return 'skipped';

  const now = Date.now();
  const minAge = manual ? MANUAL_STALE_AFTER_MS : STALE_AFTER_MS;
  const lastDispatch = Number(storageGet(LAST_DISPATCH_KEY)) || 0;
  if (now - new Date(state.generatedAt).getTime() < minAge || now - lastDispatch < minAge) {
    return 'skipped';
  }

  storageSet(LAST_DISPATCH_KEY, String(now));
  try {
    const response = await fetch(DISPATCH_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (err) {
    console.error('[app] falha ao pedir um build ao GitHub:', err);
    githubTokenEl.classList.add('has-error');
    updateTokenButton();
    return 'error';
  }

  githubTokenEl.classList.remove('has-error');
  updateTokenButton();
  clearFollowUps();
  followUpTimers = FOLLOW_UP_CHECKS_MS.map((ms) => setTimeout(checkForUpdates, ms));
  return 'sent';
}

function updateTokenButton() {
  const hasToken = Boolean(storageGet(TOKEN_KEY));
  const hasError = githubTokenEl.classList.contains('has-error');
  githubTokenEl.classList.toggle('is-active', hasToken && !hasError);
  let label = 'configurar token do GitHub para a página pedir dados novos quando estiverem velhos';
  if (hasToken) {
    label = hasError
      ? 'o GitHub recusou o token — clique para trocar ou remover'
      : 'atualização sob demanda ativada — clique para trocar ou remover o token';
  }
  githubTokenEl.title = label;
  githubTokenEl.setAttribute('aria-label', label);
}

githubTokenEl.addEventListener('click', () => {
  const token = window.prompt(
    'cole um token do GitHub (fine-grained) com permissão "Actions: Read and write" no repositório "reader". deixe em branco e confirme para remover deste navegador.',
  );
  if (token === null) return;
  const trimmed = token.trim();
  if (trimmed) storageSet(TOKEN_KEY, trimmed);
  else storageRemove(TOKEN_KEY);
  storageRemove(LAST_DISPATCH_KEY);
  githubTokenEl.classList.remove('has-error');
  updateTokenButton();
  if (trimmed) checkForUpdates({ manual: true });
});

updateTokenButton();

let flashTimer = null;
function flashStatus(text) {
  clearTimeout(flashTimer);
  refreshStatusEl.textContent = text;
  refreshStatusEl.classList.add('is-flash');
  flashTimer = setTimeout(() => {
    refreshStatusEl.classList.remove('is-flash');
    updateRefreshStatus();
  }, 2000);
}

async function loadReader() {
  try {
    const response = await fetch(`reader.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    applyReaderData(await response.json(), { initial: true });
    maybeTriggerBuild();
  } catch (err) {
    const error = el('p', 'deck-loading', 'não foi possível carregar as notícias. rode "node scripts/build.js" e sirva a pasta com um servidor estático.');
    deckEl.replaceChildren(error);
    console.error('[app] falha ao carregar reader.json:', err);
    return;
  }

  setInterval(() => {
    updateRefreshStatus();
    updateRelativeTimes();
  }, 60000);
  setInterval(checkForUpdates, POLL_INTERVAL_MS);
  setInterval(pollBluesky, BLUESKY_POLL_MS);
  setTimeout(rotateHome, HOME_ROTATION_MS);
  // offset from the item rotation so the two motions rarely coincide
  setTimeout(shiftHomeOrder, HOME_ROTATION_MS * 1.5);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdates();
    pollBluesky();
  });
}

refreshEl.addEventListener('click', () => {
  checkForUpdates({ manual: true });
  pollBluesky({ force: true });
});

// --- layout ----------------------------------------------------------------

// Size columns so a whole number of them fits the deck, instead of a fixed
// width that leaves the last one cut off on smaller screens.
function fitColumns() {
  const style = getComputedStyle(deckEl);
  const gap = parseFloat(style.columnGap) || 0;
  const available = deckEl.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const count = Math.max(1, Math.floor((available + gap) / (MIN_COLUMN_WIDTH + gap)));
  const width = Math.min(MAX_COLUMN_WIDTH, (available - gap * (count - 1)) / count);
  deckEl.style.setProperty('--column-width', `${width}px`);
}

new ResizeObserver(fitColumns).observe(deckEl);

// In fullscreen (F11 or the Fullscreen API) the rail tucks away and slides
// back in when the mouse touches the left edge (see style.css).
const fullscreenQuery = window.matchMedia('(display-mode: fullscreen)');

function updateFullscreen() {
  const browserFullscreen = window.outerWidth >= screen.width && window.outerHeight >= screen.height;
  const fullscreen = Boolean(document.fullscreenElement) || fullscreenQuery.matches || browserFullscreen;
  document.documentElement.toggleAttribute('data-fullscreen', fullscreen);
}

window.addEventListener('resize', updateFullscreen);
document.addEventListener('fullscreenchange', updateFullscreen);
fullscreenQuery.addEventListener('change', updateFullscreen);
updateFullscreen();

// --- theme -----------------------------------------------------------------

function getEffectiveTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function updateThemeToggleButton(theme) {
  themeToggleEl.textContent = theme === 'dark' ? '☀' : '☾';
  const label = theme === 'dark' ? 'mudar para tema claro' : 'mudar para tema escuro';
  themeToggleEl.setAttribute('aria-label', label);
  themeToggleEl.title = label;

  const themeColorMeta = document.getElementById('theme-color-meta');
  if (themeColorMeta) themeColorMeta.setAttribute('content', theme === 'dark' ? '#0b0f14' : '#e9edf1');
}

function toggleTheme() {
  const next = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
  if (next === 'light') document.documentElement.dataset.theme = 'light';
  else delete document.documentElement.dataset.theme;
  storageSet(THEME_KEY, next);
  updateThemeToggleButton(next);
}

updateThemeToggleButton(getEffectiveTheme());
themeToggleEl.addEventListener('click', toggleTheme);

loadReader();
