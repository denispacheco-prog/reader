// Coluna do Bluesky: a timeline de quem entrou, montada só neste navegador.
//
// Nada daqui passa pelo build nem pelo reader.json: os posts vêm direto da API
// do Bluesky e ficam só na memória da página. No localStorage ficam a sessão
// (tokens que o Bluesky renova e que deixam de valer quando a senha de app é
// apagada) e as contas escondidas. A senha de app em si não é guardada.

const SESSION_KEY = 'reader:bluesky';
const HIDDEN_KEY = 'reader:blueskyHidden';
const LOGIN_HOST = 'https://bsky.social';
const PAGE_LIMIT = 100;
const MAX_ENTRIES = 1000;
const TIMEOUT_MS = 20000;
const APP_PASSWORD = /^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/i;
const SENSITIVE_LABELS = new Set(['porn', 'sexual', 'nudity', 'graphic-media', 'gore', '!warn']);

export const isBlueskyLink = (link) => /^https:\/\/bsky\.app\//.test(link);
const safeUrl = (url) => (/^https?:\/\//i.test(url || '') ? url : null);
const profileUrl = (author) => `https://bsky.app/profile/${author.did}`;
const postUrl = (uri) => {
  const [, did, , rkey] = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri) || [];
  return did ? `https://bsky.app/profile/${did}/post/${rkey}` : 'https://bsky.app';
};
// Até 4 fotos vêm em "images"; as galerias maiores, em "items", com outro nome para a miniatura.
const imagesOf = (media) =>
  (media && (media.images || (media.items && media.items.filter((i) => i.thumbnail).map((i) => ({ ...i, thumb: i.thumbnail }))))) || [];
const nameOf = (author) => (author.displayName || '').trim() || author.handle;

// onChange(kind): 'reset' (entrou, saiu ou mudou o filtro), 'new' (posts novos
// no topo) ou 'more' (posts mais antigos no fim).
export function createBluesky({ el, relativeTime, formatDate, storageSet, storageRemove, readJson, onChange }) {
  let session = readJson(SESSION_KEY);
  let hidden = { authors: {}, reposts: {}, ...readJson(HIDDEN_KEY) };
  let entries = []; // posts já normalizados, na ordem da timeline
  let cursor = null;
  let loaded = false;
  let loading = null;
  let lastLoad = 0;
  let error = '';
  const mutedNow = new Set(); // silenciadas agora há pouco: a próxima leitura já vem sem elas

  // --- sessão e API ---------------------------------------------------------

  async function call(host, method, { params, body, token } = {}) {
    const query = params ? `?${new URLSearchParams(params)}` : '';
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    const post = body !== undefined;
    const response = await fetch(`${host}/xrpc/${method}${query}`, {
      method: post ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch (err) {
      // resposta que não é JSON: fica só o código HTTP
    }
    if (!response.ok) throw Object.assign(new Error(data.message || `HTTP ${response.status}`), { status: response.status, code: data.error });
    return data;
  }

  function saveSession(data) {
    const service = ((data.didDoc || {}).service || []).find((s) => s.id === '#atproto_pds');
    const pds = service && /^https:\/\//.test(service.serviceEndpoint) ? service.serviceEndpoint : (session && session.pds) || LOGIN_HOST;
    session = { did: data.did, handle: data.handle, pds, accessJwt: data.accessJwt, refreshJwt: data.refreshJwt };
    storageSet(SESSION_KEY, JSON.stringify(session));
  }

  let refreshing = null;
  function refreshSession() {
    refreshing ??= (async () => {
      // outra aba pode ter renovado antes
      const stored = readJson(SESSION_KEY);
      if (stored && session && stored.refreshJwt !== session.refreshJwt) {
        session = stored;
        return;
      }
      try {
        saveSession(await call(session.pds, 'com.atproto.server.refreshSession', { body: null, token: session.refreshJwt }));
      } catch (err) {
        if (err.status === 400 || err.status === 401) {
          forget();
          error = 'a sessão do Bluesky expirou. entre de novo.';
          onChange('reset');
        }
        throw err;
      }
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function api(method, options = {}) {
    if (!session) throw new Error('sem sessão');
    try {
      return await call(session.pds, method, { ...options, token: session.accessJwt });
    } catch (err) {
      if (err.status !== 401 && err.code !== 'ExpiredToken') throw err;
      await refreshSession();
      return call(session.pds, method, { ...options, token: session.accessJwt });
    }
  }

  function forget() {
    session = null;
    entries = [];
    cursor = null;
    loaded = false;
    lastLoad = 0;
    storageRemove(SESSION_KEY);
  }

  async function login(identifier, password) {
    saveSession(await call(LOGIN_HOST, 'com.atproto.server.createSession', { body: { identifier, password } }));
    error = '';
    onChange('reset');
  }

  function logout() {
    const { pds, refreshJwt } = session || {};
    forget();
    error = '';
    onChange('reset');
    if (refreshJwt) call(pds, 'com.atproto.server.deleteSession', { body: null, token: refreshJwt }).catch(() => {});
  }

  // --- timeline -------------------------------------------------------------

  // Como no app oficial: resposta só aparece quando a conversa é com a própria
  // pessoa ou com alguém que você segue.
  function belongs({ post, reply, reason }) {
    if (reason || !post.record.reply) return true;
    if (!reply) return false;
    const known = (p) => {
      const a = p && p.author;
      return Boolean(a && (a.did === post.author.did || a.did === session.did || (a.viewer && a.viewer.following)));
    };
    return known(reply.parent) && known(reply.root);
  }

  function normalize(entry) {
    const { post, reason, reply } = entry;
    if (!post || !post.record || !belongs(entry)) return null;
    const reposter = reason && reason.by ? reason.by : null;
    if (reason && !reposter) return null; // post fixado
    const media = post.embed && post.embed.media ? post.embed.media : post.embed;
    const external = media && media.external;
    const images = imagesOf(media);
    const text = (post.record.text || '').trim();
    const fallback = external ? external.title : (images[0] && images[0].alt) || (media && media.playlist ? 'vídeo' : images.length ? 'imagem' : 'post');
    return {
      link: postUrl(post.uri),
      title: text || fallback || 'post',
      source: `${nameOf(post.author)} (@${post.author.handle})`,
      summary: external ? `${external.title || ''} ${external.description || ''}`.trim() : '',
      date: reposter ? reason.indexedAt : post.indexedAt,
      // "ler depois" leva o link citado no post, não o post
      readLater: external && !isGif(external) ? safeUrl(external.uri) : null,
      bluesky: { post, reposter, replyTo: post.record.reply && reply && reply.parent ? reply.parent.author : null },
    };
  }

  const isOff = (author) => Boolean(author && (hidden.authors[author.did] || mutedNow.has(author.did) || (author.viewer && (author.viewer.muted || author.viewer.blocking || author.viewer.blockedBy))));
  const isVisible = ({ bluesky: { post, reposter } }) =>
    !isOff(post.author) && !isOff(reposter) && !(reposter && hidden.reposts[reposter.did]) && !(post.labels || []).some((l) => l.val === '!hide');

  function items() {
    const seen = new Set();
    return entries.filter((item) => isVisible(item) && !seen.has(item.link) && seen.add(item.link));
  }

  const keyOf = (item) => `${item.link}|${item.bluesky.reposter ? item.bluesky.reposter.did : ''}`;

  async function fetchPage(from) {
    const data = await api('app.bsky.feed.getTimeline', { params: { limit: PAGE_LIMIT, ...(from ? { cursor: from } : {}) } });
    return { page: (data.feed || []).map(normalize).filter(Boolean), next: data.cursor || null };
  }

  function exclusive(task) {
    loading ??= task().finally(() => {
      loading = null;
    });
    return loading;
  }

  // Busca o topo da timeline e junta com o que já está na tela.
  function refresh() {
    if (!session) return Promise.resolve();
    return exclusive(async () => {
      lastLoad = Date.now();
      const first = !loaded;
      const failed = error;
      try {
        const { page, next } = await fetchPage();
        const known = new Set(entries.map(keyOf));
        const fresh = page.filter((item) => !known.has(keyOf(item)));
        error = '';
        loaded = true;
        if (fresh.length === page.length) {
          // nada em comum com o que havia: começa de novo, para não deixar um buraco
          entries = page;
          cursor = next;
        } else {
          entries = [...fresh, ...entries];
          if (entries.length > MAX_ENTRIES) {
            entries.length = MAX_ENTRIES;
            cursor = null;
          }
        }
        if (first || fresh.length || failed) onChange(first ? 'reset' : 'new');
      } catch (err) {
        console.error('[bluesky] falha ao ler a timeline:', err);
        if (!session) return;
        error = 'não foi possível falar com o Bluesky agora.';
        loaded = true;
        if (first) onChange('reset');
      }
    });
  }

  function loadMore() {
    if (!session || !cursor || loading || entries.length >= MAX_ENTRIES) return;
    exclusive(async () => {
      try {
        const before = items().length;
        // uma página pode vir inteira de contas escondidas: tenta mais algumas
        for (let i = 0; i < 4 && cursor && items().length === before; i++) {
          const { page, next } = await fetchPage(cursor);
          const known = new Set(entries.map(keyOf));
          entries = [...entries, ...page.filter((item) => !known.has(keyOf(item)))];
          cursor = next;
        }
        onChange('more');
      } catch (err) {
        console.error('[bluesky] falha ao ler posts mais antigos:', err);
      }
    });
  }

  // --- esconder e silenciar -------------------------------------------------

  const brief = (author) => ({ name: nameOf(author), handle: author.handle });

  function setHidden(kind, author, on) {
    if (on) hidden[kind][author.did] = brief(author);
    else delete hidden[kind][author.did];
    storageSet(HIDDEN_KEY, JSON.stringify(hidden));
    onChange('reset-keep');
  }

  function hide(kind, author) {
    setHidden(kind, author, true);
    const what = kind === 'reposts' ? `reposts de ${nameOf(author)} escondidos` : `${nameOf(author)} não aparece mais nesta coluna`;
    toast(what, () => setHidden(kind, author, false));
  }

  async function mute(author) {
    try {
      await api('app.bsky.graph.muteActor', { body: { actor: author.did } });
    } catch (err) {
      console.error('[bluesky] falha ao silenciar:', err);
      toast('o Bluesky não aceitou silenciar agora');
      return;
    }
    mutedNow.add(author.did);
    onChange('reset-keep');
    toast(`conta silenciada no Bluesky: ${nameOf(author)}`, async () => {
      try {
        await api('app.bsky.graph.unmuteActor', { body: { actor: author.did } });
        mutedNow.delete(author.did);
        onChange('reset-keep');
      } catch (err) {
        console.error('[bluesky] falha ao desfazer:', err);
        toast('não deu para desfazer. tente pelo app do Bluesky');
      }
    });
  }

  let toastEl = null;
  let toastTimer = null;
  function toast(message, undo) {
    if (toastEl) toastEl.remove();
    clearTimeout(toastTimer);
    toastEl = el('div', 'bsky-toast');
    toastEl.setAttribute('role', 'status');
    toastEl.append(el('span', null, message));
    if (undo) {
      const btn = el('button', null, 'desfazer');
      btn.type = 'button';
      btn.addEventListener('click', () => {
        toastEl.remove();
        undo();
      });
      toastEl.append(btn);
    }
    document.body.append(toastEl);
    toastTimer = setTimeout(() => toastEl.remove(), 8000);
  }

  // --- desenho --------------------------------------------------------------

  function anchor(href, className, text) {
    const a = el('a', className, text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function image(src, alt, className) {
    const img = el('img', className);
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.alt = alt || '';
    img.src = src;
    return img;
  }

  // As marcações (links, menções, hashtags) vêm com posições em bytes UTF-8.
  function richText({ text = '', facets = [] }) {
    const p = el('p', 'bsky-text');
    const bytes = new TextEncoder().encode(text);
    const decoder = new TextDecoder();
    const slice = (a, b) => decoder.decode(bytes.slice(a, b));
    let at = 0;
    [...facets].sort((a, b) => a.index.byteStart - b.index.byteStart).forEach(({ index, features }) => {
      const { byteStart, byteEnd } = index;
      const feature = (features || [])[0];
      if (!feature || byteStart < at || byteEnd <= byteStart || byteEnd > bytes.length) return;
      const href = feature.uri ? safeUrl(feature.uri)
        : feature.did ? `https://bsky.app/profile/${feature.did}`
          : feature.tag ? `https://bsky.app/hashtag/${encodeURIComponent(feature.tag)}` : null;
      if (!href) return;
      p.append(slice(at, byteStart), anchor(href, null, slice(byteStart, byteEnd)));
      at = byteEnd;
    });
    p.append(slice(at));
    return p;
  }

  const isGif = (external) => /^https:\/\/media\.tenor\.com\/.+\.gif(\?|$)/.test(external.uri || '');

  function renderImages(images) {
    const grid = el('div', `bsky-images is-${Math.min(images.length, 4)}`);
    images.slice(0, 4).forEach((img, i) => {
      const thumb = safeUrl(img.thumb);
      if (!thumb) return;
      const btn = el('button', 'bsky-image');
      btn.type = 'button';
      btn.title = img.alt || 'ampliar';
      btn.setAttribute('aria-label', img.alt ? `ampliar imagem: ${img.alt}` : 'ampliar imagem');
      const { width, height } = img.aspectRatio || {};
      if (images.length === 1 && width && height) btn.style.setProperty('--ratio', width / height);
      btn.append(image(thumb, img.alt));
      if (i === 3 && images.length > 4) btn.append(el('span', 'bsky-more-images', `+${images.length - 4}`));
      btn.addEventListener('click', () => openLightbox(images, i));
      grid.append(btn);
    });
    return grid;
  }

  function renderExternal(external) {
    const href = safeUrl(external.uri);
    if (!href) return null;
    if (isGif(external)) {
      const gif = anchor(href, 'bsky-gif');
      gif.append(image(href, external.description || external.title));
      return gif;
    }
    const card = anchor(href, 'bsky-link');
    if (safeUrl(external.thumb)) card.append(image(external.thumb, '', 'bsky-link-thumb'));
    const body = el('span', 'bsky-link-body');
    body.append(el('span', 'bsky-link-host', new URL(href).hostname.replace(/^www\./, '')), el('span', 'bsky-link-title', external.title || href));
    if (external.description) body.append(el('span', 'bsky-link-desc', external.description));
    card.append(body);
    return card;
  }

  function renderVideo(video, link) {
    const a = anchor(link, 'bsky-video');
    a.title = 'assistir no Bluesky';
    const { width, height } = video.aspectRatio || {};
    if (width && height) a.style.setProperty('--ratio', width / height);
    if (safeUrl(video.thumbnail)) a.append(image(video.thumbnail, video.alt || 'vídeo'));
    a.append(el('span', 'bsky-play', '▶︎'));
    return a;
  }

  function renderQuote(record) {
    const note = (text) => el('p', 'bsky-quote is-note', text);
    if (!record) return null;
    if (!record.author) {
      // lista, feed ou pacote inicial: só o nome. O resto é post apagado ou bloqueado
      const label = record.displayName || record.name || (record.record && record.record.name);
      return note(label || 'post citado indisponível');
    }
    if (isOff(record.author)) return note('post citado de uma conta que você escondeu');
    const box = el('div', 'bsky-quote');
    const head = anchor(postUrl(record.uri), 'bsky-quote-head');
    head.append(el('strong', null, nameOf(record.author)), ` @${record.author.handle}`);
    box.append(head);
    if (record.value && record.value.text) box.append(richText(record.value));
    const inner = (record.embeds || [])[0];
    if (inner) appendMedia(box, inner.media || inner, postUrl(record.uri), [...(record.labels || []), ...(record.author.labels || [])]);
    return box;
  }

  function appendMedia(parent, media, link, labels) {
    const node = !media ? null
      : imagesOf(media).length ? renderImages(imagesOf(media))
        : media.external ? renderExternal(media.external)
          : media.playlist ? renderVideo(media, link) : null;
    if (!node) return;
    const wrap = el('div', 'bsky-media');
    if (labels.some((l) => SENSITIVE_LABELS.has(l.val))) {
      const show = el('button', 'bsky-cover', 'conteúdo sensível · mostrar');
      show.type = 'button';
      show.addEventListener('click', () => show.replaceWith(node));
      wrap.append(show);
    } else wrap.append(node);
    parent.append(wrap);
  }

  function renderCard(item, actions) {
    const { post, reposter, replyTo } = item.bluesky;
    const { author, record, embed } = post;
    const card = el('article', 'card bsky-card');
    card.dataset.link = item.link;

    const avatar = anchor(profileUrl(author), 'card-avatar bsky-avatar');
    avatar.tabIndex = -1;
    avatar.setAttribute('aria-hidden', 'true');
    if (safeUrl(author.avatar)) avatar.append(image(author.avatar.replace('/img/avatar/', '/img/avatar_thumbnail/'), ''));

    const main = el('div', 'card-main');
    if (reposter) main.append(el('p', 'bsky-context', `↻ repost de ${nameOf(reposter)}`));
    const meta = el('div', 'card-meta');
    const name = anchor(profileUrl(author), 'card-source', nameOf(author));
    name.title = `@${author.handle}`;
    const time = anchor(item.link, 'bsky-time');
    const stamp = el('time', 'card-time', relativeTime(post.indexedAt));
    stamp.dateTime = post.indexedAt;
    stamp.title = formatDate(post.indexedAt);
    time.append(stamp);
    meta.append(name, el('span', 'bsky-handle', `@${author.handle}`), el('span', 'card-dot', '·'), time);
    main.append(meta);
    if (replyTo && replyTo.handle) main.append(el('p', 'bsky-context', replyTo.did === author.did ? '↳ continuação' : `↳ em resposta a ${nameOf(replyTo)}`));
    if (record.text) main.append(richText(record));

    const labels = [...(post.labels || []), ...(author.labels || [])];
    if (embed) {
      appendMedia(main, embed.media || embed, item.link, labels);
      const quoted = embed.record && (embed.media ? embed.record.record : embed.record);
      const quote = quoted && renderQuote(quoted);
      if (quote) main.append(quote);
    }

    const more = el('button', 'card-action bsky-more', '⋯');
    more.type = 'button';
    more.title = 'esconder ou silenciar';
    more.setAttribute('aria-label', `esconder ou silenciar ${nameOf(author)}`);
    more.setAttribute('aria-expanded', 'false');
    actions.append(more);
    main.append(actions);
    more.addEventListener('click', () => {
      const open = card.querySelector('.bsky-menu');
      closeMenus();
      if (open) return;
      more.setAttribute('aria-expanded', 'true');
      main.append(renderMenu(author, reposter));
    });

    card.append(avatar, main);
    return card;
  }

  function renderMenu(author, reposter) {
    const menu = el('div', 'bsky-menu');
    const option = (label, detail, run) => {
      const btn = el('button', 'column-menu-item');
      btn.type = 'button';
      btn.append(label, el('small', null, detail));
      btn.addEventListener('click', run);
      menu.append(btn);
    };
    option(`esconder ${nameOf(author)}`, 'só nesta coluna, neste navegador', () => hide('authors', author));
    if (reposter) option(`esconder reposts de ${nameOf(reposter)}`, 'os posts próprios continuam aparecendo', () => hide('reposts', reposter));
    option(`silenciar ${nameOf(author)}`, 'na sua conta do Bluesky, em todo lugar', () => mute(author));
    return menu;
  }

  function closeMenus() {
    document.querySelectorAll('.bsky-menu').forEach((menu) => menu.remove());
    document.querySelectorAll('.bsky-more[aria-expanded="true"]').forEach((btn) => btn.setAttribute('aria-expanded', 'false'));
  }
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.bsky-menu, .bsky-more')) closeMenus();
  });

  // --- janelas: imagem ampliada e contas escondidas ---------------------------

  function openDialog(className) {
    const dialog = el('dialog', className);
    dialog.addEventListener('close', () => dialog.remove());
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    document.body.append(dialog);
    return dialog;
  }

  function closeButton(dialog) {
    const btn = el('button', 'icon-btn', '✕');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'fechar');
    btn.addEventListener('click', () => dialog.close());
    return btn;
  }

  function openLightbox(images, start) {
    const dialog = openDialog('bsky-lightbox');
    let index = start;
    const figure = el('figure');
    const show = (step) => {
      index = (index + step + images.length) % images.length;
      const { fullsize, thumb, alt } = images[index];
      const caption = [images.length > 1 ? `${index + 1}/${images.length}` : '', alt].filter(Boolean).join(' · ');
      figure.replaceChildren(image(safeUrl(fullsize) || thumb, alt), ...(caption ? [el('figcaption', null, caption)] : []));
    };
    show(0);
    dialog.append(figure, closeButton(dialog));
    if (images.length > 1) {
      [['‹', -1, 'imagem anterior', 'is-prev'], ['›', 1, 'próxima imagem', 'is-next']].forEach(([label, step, title, side]) => {
        const btn = el('button', `icon-btn ${side}`, label);
        btn.type = 'button';
        btn.setAttribute('aria-label', title);
        btn.addEventListener('click', () => show(step));
        dialog.append(btn);
      });
      dialog.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowLeft') show(-1);
        if (event.key === 'ArrowRight') show(1);
      });
    }
    dialog.showModal();
  }

  function openHidden() {
    const dialog = openDialog('add-dialog');
    const inner = el('div', 'add-dialog-inner');
    const header = el('header', 'add-dialog-header');
    header.append(el('h2', null, 'Contas escondidas'), closeButton(dialog));
    const panel = el('div', 'add-panel');
    const render = () => {
      const rows = [['authors', ''], ['reposts', 'só os reposts']].flatMap(([kind, note]) =>
        Object.entries(hidden[kind]).map(([did, { name, handle }]) => {
          const row = el('div', 'bsky-hidden-row');
          const text = el('span', 'add-option-text');
          text.append(el('span', 'add-option-label', name), el('span', 'add-option-detail', [`@${handle}`, note].filter(Boolean).join(' · ')));
          const btn = el('button', 'bsky-show', 'mostrar de novo');
          btn.type = 'button';
          btn.addEventListener('click', () => {
            setHidden(kind, { did }, false);
            render();
          });
          row.append(text, btn);
          return row;
        }));
      const hint = el('p', 'add-hint', 'As contas que você silenciou ficam no Bluesky: ');
      hint.append(anchor('https://bsky.app/moderation/muted-accounts', null, 'ver contas silenciadas'), '.');
      panel.replaceChildren(...(rows.length ? rows : [el('p', 'column-empty', 'nenhuma conta escondida neste navegador.')]), hint);
    };
    render();
    inner.append(header, panel);
    dialog.append(inner);
    dialog.showModal();
  }

  // --- entrada --------------------------------------------------------------

  function loginForm() {
    const form = el('form', 'bsky-login');
    const field = (label, attrs) => {
      const wrap = el('label', null, label);
      const input = Object.assign(el('input', 'add-input'), { autocapitalize: 'none', spellcheck: false, required: true }, attrs);
      wrap.append(input);
      form.append(wrap);
      return input;
    };
    form.append(el('p', null, 'Sua timeline aparece só neste navegador. Nada vai para o site público.'));
    const user = field('usuário', { type: 'text', placeholder: 'nome.bsky.social', autocomplete: 'username' });
    const pass = field('senha de app', { type: 'password', placeholder: 'xxxx-xxxx-xxxx-xxxx', autocomplete: 'off' });
    const submit = el('button', 'add-submit', 'Entrar');
    submit.type = 'submit';
    const status = el('p', 'bsky-login-error', error);
    status.setAttribute('role', 'alert');
    const hint = el('p', 'add-hint', 'Não use sua senha principal. ');
    hint.append(anchor('https://bsky.app/settings/app-passwords', null, 'Criar uma senha de app'), '. Para cortar o acesso, apague essa senha lá.');
    form.append(submit, status, hint);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const password = pass.value.trim();
      let identifier = user.value.trim().replace(/^@/, '');
      if (!/[.@:]/.test(identifier)) identifier += '.bsky.social';
      if (!APP_PASSWORD.test(password)) {
        status.textContent = 'isso não parece uma senha de app. ela tem o formato xxxx-xxxx-xxxx-xxxx.';
        return;
      }
      submit.disabled = true;
      status.textContent = 'entrando…';
      try {
        await login(identifier, password);
      } catch (err) {
        console.error('[bluesky] falha ao entrar:', err.status || err.name);
        status.textContent = err.status === 401 ? 'usuário ou senha de app não conferem.'
          : err.status === 429 ? 'muitas tentativas. espere alguns minutos.'
            : 'não foi possível falar com o Bluesky agora.';
        submit.disabled = false;
      }
    });
    return form;
  }

  return {
    get loggedIn() { return Boolean(session); },
    get loaded() { return loaded; },
    get error() { return error; },
    get hasMore() { return Boolean(cursor); },
    get lastLoad() { return lastLoad; },
    items,
    find: (link) => entries.find((item) => item.link === link),
    refresh,
    loadMore,
    logout,
    loginForm,
    renderCard,
    openHidden,
  };
}
