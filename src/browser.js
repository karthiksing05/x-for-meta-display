// Drives one real Chrome window that is logged into x.com as you, and turns
// "the post you're looking at" into a 600px-wide JPEG for the glasses.
import { chromium } from 'playwright';
import { config } from './config.js';

// Our "view" over x.com: CSS added to every page load in the remote browser.
// Edit this to change what the glasses see.
const VIEW_CSS = `
  [data-testid="BottomBar"], [data-testid="DMDrawer"], [data-testid="sidebarColumn"],
  [data-testid="GrokDrawer"], header[role="banner"] { display: none !important; }
  html, body { background: #000 !important; scrollbar-width: none !important; }
  .xg-hidden { visibility: hidden !important; }
`;

const INIT_SCRIPT = `(() => {
  const add = () => {
    if (document.getElementById('xg-style')) return;
    const s = document.createElement('style');
    s.id = 'xg-style';
    s.textContent = ${JSON.stringify(VIEW_CSS)};
    (document.head || document.documentElement).appendChild(s);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add);
  else add();
})();`;

const POST = 'article[data-testid="tweet"]';
const FEED_TABS = { for_you: 0, following: 1 };

export async function launchContext({ headless, viewport = true }) {
  const opts = {
    headless,
    colorScheme: 'dark',
    // Playwright turns Chrome's sandbox off by default; keep it on.
    chromiumSandbox: true,
    // Keep rendering while the window is behind other windows.
    args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  };
  if (viewport) {
    opts.viewport = { width: config.viewportWidth, height: config.viewportHeight };
    opts.deviceScaleFactor = config.scale;
  } else {
    opts.viewport = null;
  }
  if (config.chromeChannel) opts.channel = config.chromeChannel;
  try {
    return await chromium.launchPersistentContext(config.profileDir, opts);
  } catch (err) {
    if (!opts.channel) throw err;
    console.warn(`Could not launch "${opts.channel}" (${err.message.split('\n')[0]}). Falling back to bundled Chromium.`);
    delete opts.channel;
    return chromium.launchPersistentContext(config.profileDir, opts);
  }
}

// ---- functions that run inside the x.com page ----------------------------

function pageListPosts(sel) {
  const hash = (s) => {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return 'h' + (h >>> 0).toString(36);
  };
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.height < 10) continue;
    const link = el.querySelector('a[href*="/status/"] time')?.closest('a');
    const m = link?.getAttribute('href')?.match(/status\/(\d+)/);
    // Ads have no timestamp link; identify them by their text instead.
    const id = m ? m[1] : hash((el.innerText || '').slice(0, 120));
    out.push({ id, top: r.top, bottom: r.bottom });
  }
  return out.sort((a, b) => a.top - b.top);
}

async function pageCapture({ sel, id }) {
  const find = () => {
    for (const el of document.querySelectorAll(sel)) {
      const link = el.querySelector('a[href*="/status/"] time')?.closest('a');
      const m = link?.getAttribute('href')?.match(/status\/(\d+)/);
      if (m && m[1] === id) return el;
      if (!m) {
        let h = 0;
        const s = (el.innerText || '').slice(0, 120);
        for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
        if ('h' + (h >>> 0).toString(36) === id) return el;
      }
    }
    return null;
  };
  let el = find();
  if (!el) return null;
  window.scrollBy(0, el.getBoundingClientRect().top);
  await new Promise((r) => setTimeout(r, 150));
  el = find() || el;

  const imgs = [...el.querySelectorAll('img')];
  await Promise.race([
    Promise.all(imgs.map((i) => (i.complete ? null : i.decode().catch(() => null)))),
    new Promise((r) => setTimeout(r, 1500)),
  ]);

  // Hide sticky/fixed bars (tabs, "new posts" pill...) so they don't cover the post.
  for (const n of document.querySelectorAll('body *')) {
    const pos = getComputedStyle(n).position;
    if ((pos === 'fixed' || pos === 'sticky') && !n.contains(el) && !el.contains(n)) n.classList.add('xg-hidden');
  }

  const r = el.getBoundingClientRect();
  const media = [...el.querySelectorAll('img[src*="pbs.twimg.com/media"]')].map((i) => {
    const u = new URL(i.src);
    u.searchParams.set('name', 'large');
    return u.toString();
  });
  return {
    x: Math.max(0, r.left),
    y: Math.max(0, r.top),
    width: Math.min(r.width, innerWidth),
    height: Math.max(1, Math.min(r.bottom, innerHeight) - Math.max(0, r.top)),
    media,
    liked: !!el.querySelector('[data-testid="unlike"]'),
    bookmarked: !!el.querySelector('[data-testid="removeBookmark"]'),
    background: getComputedStyle(document.body).backgroundColor,
  };
}

function pageClickInPost({ sel, id, target }) {
  for (const el of document.querySelectorAll(sel)) {
    const link = el.querySelector('a[href*="/status/"] time')?.closest('a');
    if (!link?.getAttribute('href')?.includes(`/status/${id}`)) continue;
    const node = target === 'open' ? link : el.querySelector(target);
    if (!node) return false;
    node.click();
    return true;
  }
  return false;
}

// ---- the controller --------------------------------------------------------

export class XBrowser {
  constructor() {
    this.queue = Promise.resolve();
    this.current = null; // id of the post on screen
    this.stack = []; // post ids to return to when going back from a thread
    this.feed = 'for_you';
  }

  // Run actions one at a time: there is only one real browser tab.
  run(fn) {
    const p = this.queue.then(fn);
    this.queue = p.catch(() => {});
    return p;
  }

  async start() {
    this.context = await launchContext({ headless: config.headless });
    // Ask x.com for its darkest ("Lights out") theme: black is transparent on the glasses.
    await this.context.addCookies([{ name: 'night_mode', value: '2', domain: '.x.com', path: '/' }]);
    await this.context.addInitScript({ content: INIT_SCRIPT });
    this.page = this.context.pages()[0] ?? (await this.context.newPage());
  }

  async close() {
    await this.context?.close();
  }

  async loginRequired() {
    const url = this.page.url();
    if (/\/(login|i\/flow|logout)/.test(url) || url === 'https://x.com/') return true;
    return (await this.page.locator('[data-testid="loginButton"], [data-testid="login"]').count()) > 0;
  }

  async waitForPosts(timeout = 15000) {
    try {
      await this.page.waitForSelector(POST, { timeout });
      return true;
    } catch {
      return false;
    }
  }

  async posts() {
    return this.page.evaluate(pageListPosts, POST);
  }

  async home() {
    this.stack = [];
    this.current = null;
    try {
      await this.page.goto(config.startUrl, { waitUntil: 'domcontentloaded' });
    } catch (err) {
      const hint = config.headless ? ' x.com blocks headless Chrome: set HEADLESS=false.' : '';
      return { type: 'status', state: 'error', message: `Could not load x.com (${err.message.split('\n')[0]}).${hint}` };
    }
    if (!(await this.waitForPosts())) {
      if (await this.loginRequired()) return { type: 'status', state: 'login_required' };
      return { type: 'status', state: 'error', message: 'No posts loaded. Check the remote browser.' };
    }
    if (this.feed !== 'for_you') return this.switchFeed(this.feed);
    return this.capture();
  }

  async switchFeed(feed) {
    if (!(feed in FEED_TABS)) throw new Error(`Unknown feed: ${feed}`);
    this.feed = feed;
    if (!/x\.com\/home/.test(this.page.url())) {
      this.stack = [];
      await this.page.goto(config.startUrl, { waitUntil: 'domcontentloaded' });
      await this.waitForPosts();
    }
    await this.page.evaluate((i) => {
      document.querySelectorAll('[role="tablist"] [role="tab"]')[i]?.click();
      window.scrollTo(0, 0);
    }, FEED_TABS[feed]);
    await this.page.waitForTimeout(1500);
    await this.waitForPosts();
    this.current = null;
    return this.capture();
  }

  // dir = +1 for next post, -1 for previous.
  async step(dir) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const posts = await this.posts();
      const i = posts.findIndex((p) => p.id === this.current);
      let next;
      if (i >= 0) next = posts[i + dir];
      else if (dir > 0) next = posts.find((p) => p.top >= -2);
      else next = [...posts].reverse().find((p) => p.bottom <= 2);
      if (next) {
        this.current = next.id;
        return this.capture();
      }
      // Nothing loaded in that direction yet: scroll so x.com loads more.
      const atTop = await this.page.evaluate((d) => {
        if (d < 0 && window.scrollY <= 0) return true;
        window.scrollBy(0, d * window.innerHeight * 0.8);
        return false;
      }, dir);
      if (atTop) return this.capture();
      await this.page.waitForTimeout(700);
    }
    return this.capture();
  }

  async open() {
    if (!this.current) return this.capture();
    const from = this.current;
    const clicked = await this.page.evaluate(pageClickInPost, { sel: POST, id: from, target: 'open' });
    if (!clicked) return this.capture();
    await this.page.waitForURL(new RegExp(`/status/${from}`), { timeout: 8000 }).catch(() => {});
    await this.waitForPosts();
    await this.page.waitForTimeout(400);
    this.stack.push(from);
    this.current = from; // the post you opened stays in focus; replies are below it
    return this.capture();
  }

  async back() {
    if (!this.stack.length) return this.capture();
    this.current = this.stack.pop();
    await this.page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await this.waitForPosts();
    await this.page.waitForTimeout(500);
    return this.capture();
  }

  async toggle(kind) {
    const target = kind === 'like' ? '[data-testid="like"], [data-testid="unlike"]' : '[data-testid="bookmark"], [data-testid="removeBookmark"]';
    if (this.current) {
      await this.page.evaluate(pageClickInPost, { sel: POST, id: this.current, target });
      await this.page.waitForTimeout(400);
    }
    return this.capture();
  }

  async capture() {
    const posts = await this.posts();
    if (!posts.some((p) => p.id === this.current)) {
      this.current = (posts.find((p) => p.bottom > 40) ?? posts[0])?.id ?? null;
    }
    if (!this.current) {
      if (await this.loginRequired()) return { type: 'status', state: 'login_required' };
      return { type: 'status', state: 'error', message: 'No post on screen.' };
    }
    const info = await this.page.evaluate(pageCapture, { sel: POST, id: this.current });
    if (!info) return { type: 'status', state: 'error', message: 'Lost track of the post. Try Refresh.' };
    const jpeg = await this.page.screenshot({
      type: 'jpeg',
      quality: config.jpegQuality,
      clip: { x: info.x, y: info.y, width: info.width, height: info.height },
    });
    return {
      type: 'frame',
      id: this.current,
      image: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
      width: Math.round(info.width * config.scale),
      height: Math.round(info.height * config.scale),
      media: info.media,
      liked: info.liked,
      bookmarked: info.bookmarked,
      lightTheme: !/rgb\(0, 0, 0\)|rgba\(0, 0, 0/.test(info.background),
      feed: this.feed,
      depth: this.stack.length,
    };
  }
}
