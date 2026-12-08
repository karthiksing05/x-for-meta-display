// Code that runs INSIDE the x.com page (added by the remote browser on every
// load). It finds the "items" you step through (posts, trends, people), works
// out which parts of an item can be opened ("targets"), and reports their
// positions so the glasses can draw highlights over the image.
//
// Everything here must be self-contained: it is serialized with toString().

export const ITEM_SELECTOR = [
  'article[data-testid="tweet"]', // posts
  '[data-testid="trend"]', // Explore / trending
  '[data-testid="UserCell"]', // people lists, "Who to follow"
  'article[data-testid="notification"]', // notifications (likes, follows...)
].join(', ');

export const VIEW_CSS = `
  [data-testid="BottomBar"], [data-testid="DMDrawer"], [data-testid="sidebarColumn"],
  [data-testid="GrokDrawer"], header[role="banner"] { display: none !important; }
  html, body { background: #000 !important; scrollbar-width: none !important; }
  .xg-hidden { visibility: hidden !important; }
`;

export function xgRuntime(ITEM, CSS) {
  if (window.__xg) return;

  const addStyle = () => {
    if (document.getElementById('xg-style')) return;
    const s = document.createElement('style');
    s.id = 'xg-style';
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addStyle);
  else addStyle();

  const hash = (s) => {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return 'h' + (h >>> 0).toString(36);
  };
  const statusLink = (el) => el.querySelector('a[href*="/status/"] time')?.closest('a') || null;
  const itemId = (el) => {
    const m = statusLink(el)?.getAttribute('href')?.match(/status\/(\d+)/);
    return m ? m[1] : hash((el.innerText || '').slice(0, 160));
  };
  const items = () =>
    [...document.querySelectorAll(ITEM)].filter((el) => {
      if (el.parentElement?.closest(ITEM)) return false; // skip nested (e.g. a person inside a post)
      return el.getBoundingClientRect().height >= 10;
    });
  const find = (id) => items().find((el) => itemId(el) === id) || null;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isInternal = (a) => /^\/(?!\/)/.test(a?.getAttribute('href') || '');

  function list() {
    return items()
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { id: itemId(el), top: r.top, bottom: r.bottom };
      })
      .sort((a, b) => a.top - b.top);
  }

  // Parts of an item you can open. Each gets data-xg-target so it can be clicked later.
  function targets(el) {
    for (const n of el.querySelectorAll('[data-xg-target]')) n.removeAttribute('data-xg-target');
    const out = [];
    const seen = new Set();
    const add = (node, kind, label, extra = {}) => {
      if (!node || seen.has(node)) return;
      const r = node.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return;
      seen.add(node);
      const t = String(out.length);
      node.setAttribute('data-xg-target', t);
      out.push({ t, kind, label, rect: [r.left, r.top, r.width, r.height], ...extra });
    };

    if (!el.matches('article')) {
      add(el, 'nav', (el.innerText || '').split('\n').filter(Boolean).slice(0, 2).join(' · ').slice(0, 60) || 'Open');
      return out;
    }

    const onThisPost = (statusLink(el)?.getAttribute('href') || '').split('/status/')[1]?.split(/[/?]/)[0];
    const pageStatus = location.pathname.match(/status\/(\d+)/)?.[1];
    if (onThisPost && onThisPost !== pageStatus) add(el, 'nav', 'Open thread', { self: true });

    const ctx = el.querySelector('[data-testid="socialContext"]')?.closest('a');
    if (isInternal(ctx)) add(ctx, 'nav', ctx.innerText.trim().slice(0, 40) || 'Reposted by');

    const author = el.querySelector('[data-testid="User-Name"] a[href^="/"]:not([href*="/status/"])');
    if (author) {
      const handle = author.getAttribute('href').slice(1);
      add(el.querySelector('[data-testid="Tweet-User-Avatar"] a') || author, 'nav', `@${handle}`);
    }

    const more = el.querySelector('[data-testid="tweet-text-show-more-link"]');
    if (more) add(more, 'expand', 'Expand post');

    const text = el.querySelector('[data-testid="tweetText"]');
    let links = 0;
    for (const a of text?.querySelectorAll('a') || []) {
      if (links >= 6 || !isInternal(a)) continue;
      add(a, 'nav', a.innerText.trim().slice(0, 40));
      links++;
    }

    let photo = 0;
    for (const p of el.querySelectorAll('[data-testid="tweetPhoto"]')) {
      const img = p.querySelector('img[src*="pbs.twimg.com/media"]');
      if (img) add(p, 'media', `Image ${photo + 1}`, { mediaIndex: photo++ });
    }

    // A quoted post is a clickable block inside the post that contains its own author line.
    for (const q of el.querySelectorAll('div[role="link"]')) {
      if (q.querySelector('[data-testid="User-Name"]') || q.querySelector('[data-testid="Tweet-User-Avatar"]')) {
        add(q, 'nav', 'Quoted post');
      }
    }

    const card = el.querySelector('[data-testid="card.wrapper"] a[href]');
    if (card) {
      let host = '';
      try {
        host = new URL(card.href).hostname;
      } catch {}
      const shown = el.querySelector('[data-testid="card.wrapper"]')?.innerText.split('\n').find((s) => /\./.test(s)) || host;
      add(card.closest('[data-testid="card.wrapper"]'), 'link', `Link: ${shown}`.slice(0, 50), { href: card.href });
    }
    return out;
  }

  function hideOverlays(keep) {
    for (const n of document.querySelectorAll('body *')) {
      const pos = getComputedStyle(n).position;
      if ((pos === 'fixed' || pos === 'sticky') && !(keep && (n.contains(keep) || keep.contains(n)))) {
        n.classList.add('xg-hidden');
      }
    }
  }

  async function waitImages(root) {
    const imgs = [...root.querySelectorAll('img')];
    await Promise.race([
      Promise.all(imgs.map((i) => (i.complete ? null : i.decode().catch(() => null)))),
      sleep(800),
    ]);
  }

  function describe(el, box) {
    const media = [...el.querySelectorAll('img[src*="pbs.twimg.com/media"]')].map((i) => {
      const u = new URL(i.src);
      u.searchParams.set('name', 'large');
      return u.toString();
    });
    const ts = targets(el)
      .map((t) => ({ ...t, rect: [t.rect[0] - box.x, t.rect[1] - box.y, t.rect[2], t.rect[3]] }))
      .filter((t) => t.rect[1] < box.height - 8);
    return {
      media,
      targets: ts,
      liked: !!el.querySelector('[data-testid="unlike"]'),
      bookmarked: !!el.querySelector('[data-testid="removeBookmark"]'),
    };
  }

  // Scroll an item to the top of the window and report where to screenshot.
  async function capture(id) {
    let el = find(id);
    if (!el) return null;
    const top = el.getBoundingClientRect().top;
    if (Math.abs(top) > 0.5) {
      window.scrollBy(0, top);
      // Two animation frames: enough for x.com to lay out after scrolling.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      el = find(id) || el;
    }
    await waitImages(el);
    hideOverlays(el);
    const r = el.getBoundingClientRect();
    // The whole item, even past the bottom of the window (long, expanded posts), up to a sane limit.
    const box = {
      x: Math.max(0, r.left),
      y: Math.max(0, r.top),
      width: Math.min(r.width, innerWidth),
      height: Math.max(1, Math.min(r.height, 4000)),
    };
    return { box, pageY: box.y + window.scrollY, ...describe(el, box), background: getComputedStyle(document.body).backgroundColor };
  }

  // Click "Show more" so the full text shows in place. Returns false if there is nothing to expand.
  function expand(id) {
    const more = find(id)?.querySelector('[data-testid="tweet-text-show-more-link"]');
    if (!more) return false;
    more.click();
    return true;
  }

  // The part of a page above its first item (a profile's header and bio, for example).
  function headerHeight() {
    window.scrollTo(0, 0);
    const first = list()[0];
    const top = first ? first.top : innerHeight;
    return Math.min(top, innerHeight);
  }

  async function captureHeader() {
    const h = headerHeight();
    await sleep(150);
    await waitImages(document.querySelector('[data-testid="primaryColumn"]') || document.body);
    hideOverlays(null);
    const box = { x: 0, y: 0, width: innerWidth, height: Math.max(1, h) };
    return { box, pageY: window.scrollY, media: [], targets: [], liked: false, bookmarked: false, background: getComputedStyle(document.body).backgroundColor };
  }

  function activate(id, t) {
    const el = find(id);
    if (!el) return null;
    const node = el.querySelector(`[data-xg-target="${t}"]`) || (el.getAttribute('data-xg-target') === t ? el : null);
    if (!node) return null;
    if (el.matches('article') && node === el) {
      statusLink(el)?.click();
      return 'nav';
    }
    const a = node.matches('a') ? node : node.querySelector('a') || node;
    a.click();
    return 'nav';
  }

  function toggle(id, sel) {
    const node = find(id)?.querySelector(sel);
    if (!node) return false;
    node.click();
    return true;
  }

  window.__xg = { list, capture, captureHeader, headerHeight, activate, expand, toggle };
}

export const INIT_SCRIPT = `(${xgRuntime.toString()})(${JSON.stringify(ITEM_SELECTOR)}, ${JSON.stringify(VIEW_CSS)});`;
