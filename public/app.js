// Glasses client. Input arrives as ArrowUp/Down/Left/Right + Enter key events
// (Neural Band / touchpad). Posts arrive as JPEGs from the remote browser,
// together with the rectangles of the parts you can open.
//
// Browsing
//   Down / Up     scroll a tall post, then next / previous post
//   Right         select mode: highlight the parts of this post you can open
//   Left          back to where you were
//   Enter         menu (like, bookmark, feeds, explore, search, bookmarks...)
// Select mode
//   Down / Up     move the highlight (thread, author, quoted post, images, @mentions, #tags...)
//   Enter/Right   open it
//   Left          leave select mode
(() => {
  'use strict';

  const SCREEN = 600;
  const PAN = 400;
  const MAX_HISTORY = 4; // the glasses allow 5 history entries including the first page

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
  let pushed = 0;
  let hudTimer = 0;

  // ---- connection ----------------------------------------------------------

  function connect() {
    if (!key) {
      showMessage('Open this app with your access code in the URL.<br>The server prints the full link when it starts.');
      return;
    }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws?k=${encodeURIComponent(key)}`);
    ws.onopen = () => {
      retry = 0;
      pending = 0;
      setBusy();
    };
    ws.onmessage = (e) => {
      pending = Math.max(0, pending - 1);
      setBusy();
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.type === 'frame') showFrame(msg);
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
      if (frame && typeof msg.depth === 'number') frame.depth = msg.depth;
    }
  }

  const ratio = () => (frame ? SCREEN / frame.width : 1);
  const postHeight = () => (frame ? Math.round(frame.height * ratio()) : 0);

  function showFrame(f) {
    const samePost = frame && frame.id === f.id;
    frame = f;
    if (!samePost) offset = 0;
    if (mode === 'select') exitSelect();
    offset = Math.min(offset, Math.max(0, postHeight() - SCREEN));
    postImg.src = f.image;
    applyOffset();
    message.hidden = true;
    const bits = [f.where || (f.feed === 'following' ? 'Following' : 'For you')];
    if (f.liked) bits.push('♥');
    if (f.bookmarked) bits.push('saved');
    if (f.targets?.length > 1) bits.push('→ to explore');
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
    } else {
      send('next');
    }
  }

  function up() {
    if (offset > 0) {
      offset = Math.max(0, offset - PAN);
      applyOffset();
    } else {
      send('prev');
    }
  }

  // Every "go somewhere" adds a history entry, so the glasses' system Back works too.
  function pushLevel() {
    if (pushed < MAX_HISTORY) history.pushState({ level: ++pushed }, '');
  }

  function goBack() {
    if (!frame || !frame.depth) {
      flashHud(frame?.where || 'Top level');
      return;
    }
    if (pushed > 0) history.back(); // popstate sends 'back'
    else send('back');
  }

  window.addEventListener('popstate', () => {
    pushed = Math.max(0, pushed - 1);
    closeOverlays();
    send('back');
  });

  // ---- select mode -----------------------------------------------------------

  function enterSelect() {
    if (!frame?.targets?.length) {
      flashHud('Nothing to open here');
      return;
    }
    mode = 'select';
    sel = 0;
    document.body.classList.add('selecting');
    renderSelection();
  }

  function exitSelect() {
    mode = 'post';
    document.body.classList.remove('selecting');
    highlight.hidden = true;
    targetLabel.hidden = true;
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

    const hint = { nav: 'open', media: 'view', link: 'opens on phone only' }[t.kind] || '';
    targetLabel.innerHTML = '';
    targetLabel.append(document.createTextNode(t.label));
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
      exitSelect();
      openMedia(t.mediaIndex);
    } else if (t.kind === 'link') {
      flashHud(`${t.label.replace(/^Link: /, '')}: external sites can’t open on the glasses`, 3000);
    } else {
      exitSelect();
      pushLevel();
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
    menu.hidden = false;
    menu.querySelector('button:not([hidden])').focus();
  }

  function closeMenu() {
    mode = 'post';
    menu.hidden = true;
    document.activeElement?.blur();
  }

  menu.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const action = btn.dataset.action;
    closeMenu();
    if (action === 'like' || action === 'bookmark' || action === 'refresh') {
      send(action);
      if (action === 'refresh') pushed = 0;
    } else if (action === 'feed') {
      send('feed', { feed: btn.dataset.feed });
    } else if (action === 'place') {
      pushLevel();
      send('place', { name: btn.dataset.place });
    } else if (action === 'search') {
      openSearch();
    }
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
    // Focus only highlights the field; selecting it opens the glasses' text composer.
    searchInput.focus();
  }

  function closeSearch() {
    mode = 'post';
    search.hidden = true;
    document.activeElement?.blur();
  }

  search.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = searchInput.value.trim();
    closeSearch();
    if (!q) return;
    pushLevel();
    send('search', { q });
  });
  $('search-cancel').addEventListener('click', closeSearch);

  // ---- image viewer ----------------------------------------------------------

  function openMedia(index = 0) {
    if (!frame?.media?.length) return;
    mode = 'media';
    mediaIndex = Math.min(index, frame.media.length - 1);
    showMedia();
    media.hidden = false;
  }

  function showMedia() {
    mediaImg.src = frame.media[mediaIndex];
    mediaCount.textContent = frame.media.length > 1 ? `${mediaIndex + 1} / ${frame.media.length}` : '';
  }

  function closeMedia() {
    mode = 'post';
    media.hidden = true;
    mediaImg.removeAttribute('src');
  }

  function closeOverlays() {
    if (mode === 'menu') closeMenu();
    else if (mode === 'media') closeMedia();
    else if (mode === 'search') closeSearch();
    else if (mode === 'select') exitSelect();
  }

  // ---- input -----------------------------------------------------------------

  document.addEventListener('keydown', (e) => {
    const k = e.key;

    if (mode === 'search') {
      if (k === 'Escape') {
        e.preventDefault();
        closeSearch();
      }
      return; // let the field, the composer and spatial navigation work normally
    }

    if (mode === 'menu') {
      if (k === 'Escape' || k === 'Backspace') {
        e.preventDefault();
        closeMenu();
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
        closeMedia();
      }
      return;
    }

    if (mode === 'select') {
      e.preventDefault();
      if (k === 'ArrowDown') moveSelection(1);
      else if (k === 'ArrowUp') moveSelection(-1);
      else if (k === 'Enter' || k === 'ArrowRight') activateSelection();
      else if (k === 'ArrowLeft' || k === 'Escape' || k === 'Backspace') exitSelect();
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
