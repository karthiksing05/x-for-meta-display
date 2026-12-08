// Glasses client. Input arrives as ArrowUp/Down/Left/Right + Enter key events
// (Neural Band / touchpad). Posts arrive as JPEGs from the remote browser.
//
//   Down / Up     scroll a tall post, then next / previous post
//   Right         open the thread (replies)
//   Left          back out of the thread
//   Enter         actions menu (like, bookmark, images, switch feed, refresh)
(() => {
  'use strict';

  const SCREEN = 600;
  const PAN = 400;
  const MAX_HISTORY = 4; // the glasses allow 5 history entries including the first page

  const $ = (id) => document.getElementById(id);
  const postImg = $('post');
  const message = $('message');
  const hud = $('hud');
  const busy = $('busy');
  const menu = $('menu');
  const media = $('media');
  const mediaImg = $('media-img');
  const mediaCount = $('media-count');

  // Access code: from ?k= on first load, remembered afterwards.
  const params = new URLSearchParams(location.search);
  const key = params.get('k') || localStorage.getItem('xg-key') || '';
  if (params.get('k')) localStorage.setItem('xg-key', key);

  let ws = null;
  let retry = 0;
  let frame = null;
  let offset = 0;
  let pending = 0;
  let mode = 'post'; // post | menu | media
  let mediaIndex = 0;
  let pushed = 0;
  let hudTimer = 0;

  // ---- connection ----------------------------------------------------------

  function connect() {
    if (!key) {
      showMessage('Add <code>?k=YOUR_ACCESS_CODE</code> to this URL.<br>The server prints the full link when it starts.');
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
    ws.onclose = (e) => {
      ws = null;
      if (e.code === 1006 && retry > 3 && !frame) {
        showMessage('Can’t reach your server, or the access code is wrong.');
      } else if (!frame) {
        showMessage('Connecting…');
      }
      const delay = Math.min(10000, 500 * 2 ** retry++);
      setTimeout(connect, delay);
    };
  }

  function send(type, extra = {}) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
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
      if (frame) flashHud(msg.message || 'Something went wrong');
      else showMessage(msg.message || 'Something went wrong');
    }
  }

  function postHeight() {
    return frame ? Math.round(frame.height * (SCREEN / frame.width)) : 0;
  }

  function showFrame(f) {
    const samePost = frame && frame.id === f.id;
    frame = f;
    if (!samePost) offset = 0;
    offset = Math.min(offset, Math.max(0, postHeight() - SCREEN));
    postImg.src = f.image;
    applyOffset();
    message.hidden = true;
    const bits = [f.feed === 'following' ? 'Following' : 'For you'];
    if (f.depth > 0) bits.push('thread');
    if (f.liked) bits.push('♥');
    if (f.bookmarked) bits.push('saved');
    if (f.media?.length) bits.push(`${f.media.length} image${f.media.length > 1 ? 's' : ''}`);
    if (f.lightTheme) bits.push('tip: set X to “Lights out”');
    flashHud(bits.join(' · '));
  }

  function applyOffset() {
    postImg.style.transform = `translateY(${-offset}px)`;
  }

  function flashHud(text) {
    hud.textContent = text;
    hud.classList.add('show');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => hud.classList.remove('show'), 1800);
  }

  // ---- navigation ------------------------------------------------------------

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

  function openThread() {
    if (!frame) return;
    if (pushed < MAX_HISTORY) {
      history.pushState({ thread: ++pushed }, '');
    }
    send('open');
  }

  function goBack() {
    if (!frame || frame.depth === 0) return;
    if (pushed > 0) history.back(); // popstate sends 'back'
    else send('back');
  }

  // The glasses' system Back gesture calls history.back() when there is history.
  window.addEventListener('popstate', () => {
    pushed = Math.max(0, pushed - 1);
    if (mode === 'menu') closeMenu();
    if (mode === 'media') closeMedia();
    send('back');
  });

  // ---- menu ------------------------------------------------------------------

  function openMenu() {
    if (!frame) {
      send('refresh');
      return;
    }
    mode = 'menu';
    $('btn-like').textContent = frame.liked ? 'Unlike' : 'Like';
    $('btn-bookmark').textContent = frame.bookmarked ? 'Unsave' : 'Bookmark';
    $('btn-media').hidden = !frame.media?.length;
    $('btn-foryou').classList.toggle('active', frame.feed === 'for_you');
    $('btn-following').classList.toggle('active', frame.feed === 'following');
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
    if (action === 'open') openThread();
    else if (action === 'like' || action === 'bookmark' || action === 'refresh') send(action);
    else if (action === 'feed') send('feed', { feed: btn.dataset.feed });
    else if (action === 'media') openMedia();
  });

  // Fallback focus movement for desktop browsers without spatial navigation.
  function moveMenuFocus(key) {
    const buttons = [...menu.querySelectorAll('button:not([hidden])')];
    const i = buttons.indexOf(document.activeElement);
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 }[key];
    const next = buttons[Math.min(buttons.length - 1, Math.max(0, (i < 0 ? 0 : i + step)))];
    next?.focus();
  }

  // ---- image viewer ----------------------------------------------------------

  function openMedia() {
    if (!frame?.media?.length) return;
    mode = 'media';
    mediaIndex = 0;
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

  // ---- input -----------------------------------------------------------------

  document.addEventListener('keydown', (e) => {
    if (e.repeat && e.key === 'Enter') return;

    if (mode === 'menu') {
      if (e.key === 'Escape' || e.key === 'Backspace') {
        e.preventDefault();
        closeMenu();
      } else if (e.key.startsWith('Arrow')) {
        // The menu is a simple 2-column grid, so DOM order matches screen
        // position. Moving focus ourselves behaves the same on the glasses
        // and in desktop browsers that lack spatial navigation.
        e.preventDefault();
        moveMenuFocus(e.key);
      }
      return; // Enter activates the focused button natively.
    }

    if (mode === 'media') {
      e.preventDefault();
      if (e.key === 'ArrowRight' && mediaIndex < frame.media.length - 1) {
        mediaIndex++;
        showMedia();
      } else if (e.key === 'ArrowLeft' && mediaIndex > 0) {
        mediaIndex--;
        showMedia();
      } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape', 'Backspace'].includes(e.key)) {
        closeMedia();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); down(); break;
      case 'ArrowUp': e.preventDefault(); up(); break;
      case 'ArrowRight': e.preventDefault(); openThread(); break;
      case 'ArrowLeft': e.preventDefault(); goBack(); break;
      case 'Enter': e.preventDefault(); openMenu(); break;
      case 'Escape':
      case 'Backspace': e.preventDefault(); goBack(); break;
      case 'r': send('refresh'); break;
    }
  });

  connect();
})();
