// SlopMedia glasses client. Input arrives as ArrowUp/Down/Left/Right + Enter key
// events (Neural Band / touchpad); the system Back gesture (middle-finger pinch)
// calls history.back(). Posts arrive as JPEGs from the remote browser, together
// with the rectangles of the parts you can open.
//
// Browsing
//   Down / Up     scroll a tall post, then next / previous post
//   Right         select mode: highlight the parts of this post you can open
//   Left / Back   back to where you were
//   Enter         menu (like, bookmark, expand, feeds, explore, search, bookmarks...)
// Select mode
//   Down / Up     move the highlight (thread, author, expand, quoted post, images, @mentions, #tags...)
//   Enter/Right   open it
//   Left / Back   leave select mode
// Back (middle-finger pinch) always closes the menu, image viewer or search first.
(() => {
  'use strict';

  const SCREEN = 600;
  const PAN = 400;
  // The glasses keep at most 5 history entries including the first page:
  // up to 3 levels (thread, profile...) + 1 for an open overlay.
  const MAX_LEVELS = 3;

  const $ = (id) => document.getElementById(id);
  const sheet = $('sheet');
  const postImg = $('post');
  const highlight = $('highlight');
  const targetLabel = $('target-label');
  const message = $('message');
  const hud = $('hud');
  const busy = $('busy');
  const menu = $('menu');
  const media = $('media');
  const mediaImg = $('media-img');
  const mediaCount = $('media-count');
  const search = $('search');
  const searchInput = $('search-input');

  // Access code: from the URL (https://host/<code> or ?k=<code>), remembered afterwards.
  const params = new URLSearchParams(location.search);
  const segment = location.pathname.replace(/^\/+|\/+$/g, '');
  const fromUrl = params.get('k') || (/^[A-Za-z0-9_-]{6,}$/.test(segment) ? segment : '');
  const key = fromUrl || localStorage.getItem('xg-key') || '';
  if (fromUrl) localStorage.setItem('xg-key', fromUrl);

  let ws = null;
  let retry = 0;
  let frame = null;
  let offset = 0;
  let pending = 0;
  let mode = 'post'; // post | select | menu | media | search
  let sel = 0;
  let mediaIndex = 0;
  let hudTimer = 0;

  // Prefetched frames: the server pushes the next/previous items while you read,
  // so swiping can show them instantly.
  const cache = new Map(); // id -> frame (for the current page)
  const links = new Map(); // id -> { 1: nextId, -1: prevId }
  const CACHE_MAX = 12;

  // ---- connection ----------------------------------------------------------

  function connect() {
    if (!key) {
      showMessage('Open this app with your access code in the URL.<br>The server prints the full link when it starts.');
      return;
    }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws?k=${encodeURIComponent(key)}`);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      retry = 0;
      pending = 0;
      setBusy();
    };
    ws.onmessage = (e) => {
      let msg;
      try {
        msg = typeof e.data === 'string' ? JSON.parse(e.data) : decodeFrame(e.data);
      } catch {
        return;
      }
      if (msg.reply) {
        pending = Math.max(0, pending - 1);
        setBusy();
      }
      if (msg.type === 'frame' && msg.neighbor) storeNeighbor(msg);
      else if (msg.type === 'frame') showFrame(remember(msg));
      else if (msg.type === 'link') link(msg.of, msg.dir, msg.id);
      else if (msg.type === 'status') showStatus(msg);
    };
    ws.onclose = () => {
      ws = null;
      if (!frame) showMessage(retry > 3 ? 'Can’t reach your server, or the access code is wrong.' : 'Connecting…');
      const delay = Math.min(10000, 500 * 2 ** retry++);
      setTimeout(connect, delay);
    };
  }

  function send(type, extra = {}) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      flashHud('Not connected');
      return;
    }
    ws.send(JSON.stringify({ type, ...extra }));
    pending++;
    setBusy();
  }

  function setBusy() {
    busy.classList.toggle('on', pending > 0);
  }

  // [4-byte header length][JSON header][JPEG bytes]
  function decodeFrame(buf) {
    const len = new DataView(buf).getUint32(0);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len)));
    head.image = URL.createObjectURL(new Blob([new Uint8Array(buf, 4 + len)], { type: 'image/jpeg' }));
    return head;
  }

  // ---- frame cache -------------------------------------------------------------

  function remember(f) {
    if (frame && f.page !== frame.page) {
      // A different page: its items and order are unrelated to the old ones.
      for (const c of cache.values()) if (c !== frame) URL.revokeObjectURL(c.image);
      cache.clear();
      links.clear();
    }
    const old = cache.get(f.id);
    if (old && old !== f && old !== frame) URL.revokeObjectURL(old.image);
    cache.delete(f.id);
    cache.set(f.id, f);
    while (cache.size > CACHE_MAX) {
      const [id, c] = cache.entries().next().value;
      cache.delete(id);
      if (c !== frame) URL.revokeObjectURL(c.image);
    }
    return f;
  }

  function link(of, dir, id) {
    if (!links.has(of)) links.set(of, {});
    if (!links.has(id)) links.set(id, {});
    links.get(of)[dir] = id;
    links.get(id)[-dir] = of;
  }

  function storeNeighbor(f) {
    if (!frame || f.page !== frame.page) {
      URL.revokeObjectURL(f.image);
      return;
    }
    remember(f);
    link(f.neighbor.of, f.neighbor.dir, f.id);
    const im = new Image(); // decode now so showing it later is instant
    im.src = f.image;
    im.decode?.().catch(() => {});
  }

  // Show the next/previous item straight from the cache, then tell the server.
  function stepInstant(dir) {
    const id = frame && links.get(frame.id)?.[dir];
    const f = id && cache.get(id);
    if (!f || pending > 0) return false;
    const from = frame.id;
    showFrame(f);
    link(from, dir, f.id);
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'goto', id: f.id }));
    return true;
  }

  // ---- history (the glasses' Back gesture) -------------------------------------
  //
  // Each level you open (thread, profile, Explore...) is one history entry, kept
  // in step with the server's back stack (frame.depth). An open overlay (menu,
  // select mode, image viewer, search) holds one extra entry on top, so Back
  // closes the overlay instead of leaving the page.

  let levels = 0; // level entries we pushed
  let overlayEntry = false; // overlay entry pushed
  let ignorePops = 0; // popstates we caused ourselves

  function syncLevels() {
    if (!frame || overlayEntry || ignorePops) return;
    const want = Math.min(frame.depth || 0, MAX_LEVELS);
    if (levels > want) {
      // The server's stack shrank (refresh, feed switch): drop the extra entries.
      ignorePops++;
      history.go(want - levels);
      levels = want;
      return;
    }
    while (levels < want) history.pushState({ level: ++levels }, '');
  }

  function holdOverlayEntry() {
    if (overlayEntry || ignorePops) return;
    history.pushState({ overlay: true }, '');
    overlayEntry = true;
  }

  function releaseOverlayEntry() {
    if (!overlayEntry) return;
    overlayEntry = false;
    ignorePops++;
    history.back();
  }

  window.addEventListener('popstate', () => {
    if (ignorePops > 0) {
      ignorePops--;
      syncLevels();
      return;
    }
    if (overlayEntry || mode !== 'post') {
      // Back while the menu / select mode / viewer / search is open: just close it.
      // (If the overlay had no entry of its own, Back used up a level entry; it is re-added below.)
      if (!overlayEntry) levels = Math.max(0, levels - 1);
      overlayEntry = false;
      closeOverlayUi();
      syncLevels();
      return;
    }
    levels = Math.max(0, levels - 1);
    send('back');
  });

  function goBack() {
    if (!frame || !frame.depth) {
      flashHud(frame?.where || 'Top level');
      return;
    }
    if (levels > 0) history.back(); // popstate sends 'back'
    else send('back');
  }

  // ---- rendering -------------------------------------------------------------

  function showMessage(html) {
    message.innerHTML = html;
    message.hidden = false;
  }

  function showStatus(msg) {
    if (msg.state === 'login_required') {
      showMessage('Not logged in to x.com.<br><br>On your computer run<br><code>npm run login</code>');
    } else if (msg.state === 'loading') {
      if (!frame) showMessage(msg.message || 'Loading…');
    } else if (msg.state === 'error') {
      if (frame) flashHud(msg.message || 'Something went wrong', 3500);
      else showMessage(msg.message || 'Something went wrong');
      if (frame && typeof msg.depth === 'number') {
        frame.depth = msg.depth;
        syncLevels();
      }
    }
  }

  const ratio = () => (frame ? SCREEN / frame.width : 1);
  const postHeight = () => (frame ? Math.round(frame.height * ratio()) : 0);

  function showFrame(f) {
    const samePost = frame && frame.id === f.id;
    frame = f;
    if (mode === 'select') dismiss();
    if (!samePost) offset = 0;
    offset = Math.min(offset, Math.max(0, postHeight() - SCREEN));
    postImg.src = f.image;
    applyOffset();
    message.hidden = true;
    syncLevels();
    const bits = [f.where || (f.feed === 'following' ? 'Following' : 'For you')];
    if (f.liked) bits.push('♥');
    if (f.bookmarked) bits.push('saved');
    if (f.targets?.some((t) => t.kind === 'expand')) bits.push('→ expand');
    else if (f.targets?.length > 1) bits.push('→ to explore');
    if (f.lightTheme) bits.push('tip: set X to “Lights out”');
    flashHud(bits.join(' · '));
  }

  function applyOffset() {
    sheet.style.transform = `translateY(${-offset}px)`;
  }

  function flashHud(text, ms = 1800) {
    hud.textContent = text;
    hud.classList.add('show');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => hud.classList.remove('show'), ms);
  }

  // ---- browsing --------------------------------------------------------------

  function down() {
    const max = postHeight() - SCREEN;
    if (offset < max - 4) {
      offset = Math.min(offset + PAN, max);
      applyOffset();
    } else if (!stepInstant(1)) {
      send('next');
    }
  }

  function up() {
    if (offset > 0) {
      offset = Math.max(0, offset - PAN);
      applyOffset();
    } else if (!stepInstant(-1)) {
      send('prev');
    }
  }

  // ---- overlays: open / close ---------------------------------------------------

  // Close whatever overlay is showing (UI only; history is handled by the caller).
  function closeOverlayUi() {
    if (mode === 'menu') {
      menu.hidden = true;
    } else if (mode === 'media') {
      media.hidden = true;
      mediaImg.removeAttribute('src');
    } else if (mode === 'search') {
      search.hidden = true;
    } else if (mode === 'select') {
      document.body.classList.remove('selecting');
      highlight.hidden = true;
      targetLabel.hidden = true;
    }
    mode = 'post';
    document.activeElement?.blur?.();
  }

  // Close the overlay and remove its history entry.
  function dismiss() {
    closeOverlayUi();
    releaseOverlayEntry();
  }

  // ---- select mode -----------------------------------------------------------

  function enterSelect() {
    if (!frame?.targets?.length) {
      flashHud('Nothing to open here');
      return;
    }
    mode = 'select';
    sel = 0;
    document.body.classList.add('selecting');
    holdOverlayEntry();
    renderSelection();
  }

  function renderSelection() {
    const t = frame.targets[sel];
    const r = ratio();
    const [x, y, w, h] = t.rect.map((v) => v * r);
    const pad = 4;
    Object.assign(highlight.style, {
      left: `${Math.max(0, x - pad)}px`,
      top: `${Math.max(0, y - pad)}px`,
      width: `${Math.min(SCREEN, w + pad * 2)}px`,
      height: `${h + pad * 2}px`,
    });
    highlight.hidden = false;

    // Keep the highlighted part on screen, above the label.
    const visible = SCREEN - 80;
    const max = Math.max(0, postHeight() - SCREEN);
    if (y < offset + 10 || y + Math.min(h, visible) > offset + visible) {
      offset = Math.min(max, Math.max(0, y - 40));
      applyOffset();
    }

    const hint = { nav: 'open', expand: 'show full text', media: 'view', link: 'opens on phone only' }[t.kind] || '';
    targetLabel.textContent = t.label;
    const small = document.createElement('small');
    small.textContent = `${hint} · ${sel + 1}/${frame.targets.length}`;
    targetLabel.append(small);
    targetLabel.hidden = false;
  }

  function moveSelection(d) {
    const n = frame.targets.length;
    sel = (sel + d + n) % n;
    renderSelection();
  }

  function activateSelection() {
    const t = frame.targets[sel];
    if (t.kind === 'media') {
      closeOverlayUi(); // keep the history entry: the viewer is an overlay too
      openMedia(t.mediaIndex);
    } else if (t.kind === 'link') {
      flashHud(`${t.label.replace(/^Link: /, '')}: external sites can’t open on the glasses`, 3000);
    } else if (t.kind === 'expand') {
      dismiss();
      send('expand');
    } else {
      dismiss();
      send('activate', { t: t.t });
    }
  }

  // ---- menu ------------------------------------------------------------------

  function openMenu() {
    mode = 'menu';
    $('btn-like').textContent = frame?.liked ? 'Unlike' : 'Like';
    $('btn-bookmark').textContent = frame?.bookmarked ? 'Unsave' : 'Bookmark';
    $('btn-foryou').classList.toggle('active', frame?.where === 'For you');
    $('btn-following').classList.toggle('active', frame?.where === 'Following');
    $('btn-expand').hidden = !frame?.targets?.some((t) => t.kind === 'expand');
    menu.hidden = false;
    holdOverlayEntry();
    menu.querySelector('button:not([hidden])').focus();
  }

  menu.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'search') {
      closeOverlayUi(); // keep the history entry: search is an overlay too
      openSearch();
      return;
    }
    dismiss();
    if (action === 'like' || action === 'bookmark' || action === 'refresh' || action === 'expand') send(action);
    else if (action === 'feed') send('feed', { feed: btn.dataset.feed });
    else if (action === 'place') send('place', { name: btn.dataset.place });
  });

  // Fallback focus movement for desktop browsers without spatial navigation.
  function moveMenuFocus(key) {
    const buttons = [...menu.querySelectorAll('button:not([hidden])')];
    const i = buttons.indexOf(document.activeElement);
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 }[key];
    buttons[Math.min(buttons.length - 1, Math.max(0, i < 0 ? 0 : i + step))]?.focus();
  }

  // ---- search ----------------------------------------------------------------

  function openSearch() {
    mode = 'search';
    searchInput.value = '';
    search.hidden = false;
    holdOverlayEntry();
    // Focus only highlights the field; selecting it opens the glasses' text composer.
    searchInput.focus();
  }

  search.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = searchInput.value.trim();
    dismiss();
    if (q) send('search', { q });
  });
  $('search-cancel').addEventListener('click', dismiss);

  // ---- image viewer ----------------------------------------------------------

  function openMedia(index = 0) {
    if (!frame?.media?.length) return;
    mode = 'media';
    mediaIndex = Math.min(index, frame.media.length - 1);
    showMedia();
    media.hidden = false;
    holdOverlayEntry();
  }

  function showMedia() {
    mediaImg.src = frame.media[mediaIndex];
    mediaCount.textContent = frame.media.length > 1 ? `${mediaIndex + 1} / ${frame.media.length}` : '';
  }

  // ---- input -----------------------------------------------------------------

  document.addEventListener('keydown', (e) => {
    const k = e.key;

    if (mode === 'search') {
      if (k === 'Escape') {
        e.preventDefault();
        dismiss();
      }
      return; // let the field, the composer and spatial navigation work normally
    }

    if (mode === 'menu') {
      if (k === 'Escape' || k === 'Backspace') {
        e.preventDefault();
        dismiss();
      } else if (k.startsWith('Arrow')) {
        // 2-column grid: DOM order matches screen position, so this behaves the
        // same as spatial navigation on the glasses and works on desktop too.
        e.preventDefault();
        moveMenuFocus(k);
      }
      return; // Enter activates the focused button natively.
    }

    if (mode === 'media') {
      e.preventDefault();
      if (k === 'ArrowRight' && mediaIndex < frame.media.length - 1) {
        mediaIndex++;
        showMedia();
      } else if (k === 'ArrowLeft' && mediaIndex > 0) {
        mediaIndex--;
        showMedia();
      } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape', 'Backspace'].includes(k)) {
        dismiss();
      }
      return;
    }

    if (mode === 'select') {
      e.preventDefault();
      if (k === 'ArrowDown') moveSelection(1);
      else if (k === 'ArrowUp') moveSelection(-1);
      else if (k === 'Enter' || k === 'ArrowRight') activateSelection();
      else if (k === 'ArrowLeft' || k === 'Escape' || k === 'Backspace') dismiss();
      return;
    }

    switch (k) {
      case 'ArrowDown': e.preventDefault(); down(); break;
      case 'ArrowUp': e.preventDefault(); up(); break;
      case 'ArrowRight': e.preventDefault(); enterSelect(); break;
      case 'ArrowLeft': e.preventDefault(); goBack(); break;
      case 'Enter': e.preventDefault(); openMenu(); break;
      case 'Escape':
      case 'Backspace': e.preventDefault(); goBack(); break;
    }
  });

  connect();
})();
