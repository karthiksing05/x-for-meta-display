// Drives one real Chrome window that is logged into x.com as you, and turns
// "the item you're looking at" into a 600px-wide JPEG (plus the positions of
// the parts you can open) for the glasses.
import { chromium } from 'playwright';
import { config } from './config.js';
import { INIT_SCRIPT, ITEM_SELECTOR } from './runtime.js';

const FEED_TABS = { for_you: 0, following: 1 };
const TOP = '__top'; // pseudo-item: the page header (e.g. a profile's bio)

export const PLACES = {
  explore: 'https://x.com/explore',
  bookmarks: 'https://x.com/i/bookmarks',
  notifications: 'https://x.com/notifications',
};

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

function placeName(href, feed) {
  const u = new URL(href);
  const p = u.pathname;
  if (p === '/home') return feed === 'following' ? 'Following' : 'For you';
  if (/\/status\/\d+/.test(p)) return 'Thread';
  if (p.startsWith('/search')) return `Search: ${u.searchParams.get('q') || ''}`.slice(0, 40);
  if (p.startsWith('/explore')) return 'Explore';
  if (p.startsWith('/i/bookmarks')) return 'Bookmarks';
  if (p.startsWith('/i/history')) return 'Bookmarks & history';
  if (p.startsWith('/i/trending')) return 'Trending';
  if (p.startsWith('/notifications')) return 'Notifications';
  if (p.startsWith('/hashtag/')) return `#${decodeURIComponent(p.split('/')[2] || '')}`;
  const handle = p.split('/')[1];
  return handle && handle !== 'i' ? `@${handle}` : p;
}

export class XBrowser {
  constructor() {
    this.queue = Promise.resolve();
    this.waiting = 0; // user actions queued or running (prefetch yields to them)
    this.current = null; // id of the item on screen, or TOP
    this.stack = []; // item ids to return to, one per page we navigated into
    this.feed = 'for_you';
    this.cache = new Map(); // item id -> frame, for the page in cachePage
    this.cachePage = '';
  }

  // Run actions one at a time: there is only one real browser tab.
  run(fn) {
    this.waiting++;
    const p = this.queue.then(fn).finally(() => this.waiting--);
    this.queue = p.catch(() => {});
    return p;
  }

  // Background work (prefetch): runs only when no user action is waiting.
  idle(fn) {
    const p = this.queue.then(() => (this.waiting > 0 ? null : fn()));
    this.queue = p.catch(() => {});
    return p;
  }

  cacheFor(url = this.page.url()) {
    if (url !== this.cachePage) {
      this.cache.clear();
      this.cachePage = url;
    }
    return this.cache;
  }

  async start() {
    this.context = await launchContext({ headless: config.headless });
    // Ask x.com for its darkest ("Lights out") theme: black is transparent on the glasses.
    await this.context.addCookies([{ name: 'night_mode', value: '2', domain: '.x.com', path: '/' }]);
    await this.context.addInitScript({ content: INIT_SCRIPT });
    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    // Links that try to open a new tab (external sites) are closed: the glasses only show x.com.
    this.context.on('page', (p) => {
      if (p !== this.page) p.close().catch(() => {});
    });
  }

  async close() {
    await this.context?.close();
  }

  async loginRequired() {
    const url = this.page.url();
    if (/\/(login|i\/flow|i\/jf|logout)/.test(url) || url === 'https://x.com/') return true;
    return (await this.page.locator('[data-testid="loginButton"], [data-testid="login"]').count()) > 0;
  }

  async waitForItems(timeout = 12000) {
    try {
      await this.page.waitForSelector(ITEM_SELECTOR, { timeout });
      await this.page.waitForTimeout(300);
      return true;
    } catch {
      return false;
    }
  }

  async items() {
    return this.page.evaluate(() => window.__xg.list());
  }

  // Pages with a header worth showing (profiles, hashtags) open on it.
  async headerWorthShowing() {
    const p = new URL(this.page.url()).pathname;
    if (/^\/(home|search|explore|i\/|notifications)|\/status\//.test(p)) return false;
    return (await this.page.evaluate(() => window.__xg.headerHeight())) > 200;
  }

  async landingItem() {
    const m = this.page.url().match(/status\/(\d+)/);
    if (m && (await this.items()).some((i) => i.id === m[1])) return m[1];
    if (await this.headerWorthShowing()) return TOP;
    return null;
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
    if (!(await this.waitForItems(15000))) {
      if (await this.loginRequired()) return { type: 'status', state: 'login_required' };
      return { type: 'status', state: 'error', message: 'No posts loaded. Check the remote browser.' };
    }
    if (this.feed !== 'for_you' && /x\.com\/home/.test(config.startUrl)) return this.switchFeed(this.feed);
    return this.capture();
  }

  async switchFeed(feed) {
    if (!(feed in FEED_TABS)) throw new Error(`Unknown feed: ${feed}`);
    this.feed = feed;
    if (!/x\.com\/home/.test(this.page.url())) {
      this.stack = [];
      await this.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
      await this.waitForItems();
    }
    await this.page.evaluate((i) => {
      document.querySelectorAll('[role="tablist"] [role="tab"]')[i]?.click();
      window.scrollTo(0, 0);
    }, FEED_TABS[feed]);
    await this.page.waitForTimeout(1500);
    await this.waitForItems();
    this.current = null;
    return this.capture();
  }

  // Open an x.com URL as a new level (Back returns to where you were).
  // Navigates inside x.com's own app (no page reload), so the feed you came
  // from stays in memory and Back returns to the same post.
  async go(url) {
    const from = this.current;
    this.stack.push(from);
    const u = new URL(url);
    await this.page.evaluate((p) => {
      history.pushState({}, '', p);
      dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    }, u.pathname + u.search);
    const switched = await this.page
      .waitForFunction(
        (old) => {
          const l = window.__xg.list();
          return l.length > 0 && !l.some((i) => i.id === old);
        },
        from,
        { timeout: 10000 },
      )
      .then(() => true)
      .catch(() => false);
    if (!switched) {
      // In-app navigation didn't take: fall back to a full page load.
      await this.page.goto(url, { waitUntil: 'domcontentloaded' });
      await this.waitForItems();
    }
    await this.page.waitForTimeout(300);
    this.current = await this.landingItem();
    return this.capture();
  }

  search(q) {
    const query = String(q || '').trim().slice(0, 200);
    if (!query) return this.capture();
    return this.go(`https://x.com/search?q=${encodeURIComponent(query)}&src=typed_query`);
  }

  place(name) {
    if (!PLACES[name]) throw new Error(`Unknown place: ${name}`);
    return this.go(PLACES[name]);
  }

  // dir = +1 for next item, -1 for previous.
  async step(dir) {
    if (this.current === TOP) {
      if (dir < 0) return this.capture();
      this.current = (await this.items())[0]?.id ?? null;
      return this.capture();
    }
    for (let attempt = 0; attempt < 6; attempt++) {
      const items = await this.items();
      const i = items.findIndex((p) => p.id === this.current);
      if (i === 0 && dir < 0 && (await this.headerWorthShowing())) {
        this.current = TOP;
        return this.capture();
      }
      let next;
      if (i >= 0) next = items[i + dir];
      else if (dir > 0) next = items.find((p) => p.top >= -2);
      else next = [...items].reverse().find((p) => p.bottom <= 2);
      if (next) {
        this.current = next.id;
        const cached = this.cacheFor().get(next.id);
        if (cached) return { ...cached, depth: this.stack.length };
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

  // Open one of the highlighted parts of the current item (thread, profile, quote, hashtag...).
  async activate(t) {
    if (!this.current || this.current === TOP) return this.capture();
    const before = this.page.url();
    const from = this.current;
    const ok = await this.page.evaluate(([id, target]) => window.__xg.activate(id, target), [from, String(t)]);
    if (!ok) return this.capture();
    const moved = await this.page
      .waitForURL((u) => u.href !== before, { timeout: 8000 })
      .then(() => true)
      .catch(() => false);
    if (!moved) return this.capture();
    this.stack.push(from);
    await this.waitForItems();
    this.current = await this.landingItem();
    return this.capture();
  }

  async back() {
    if (!this.stack.length) return this.capture();
    this.current = this.stack.pop();
    await this.page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await this.waitForItems();
    return this.capture();
  }

  // Show the full text of a truncated post in place.
  async expand() {
    if (this.current && this.current !== TOP) {
      const ok = await this.page.evaluate((id) => window.__xg.expand(id), this.current);
      if (ok) await this.page.waitForTimeout(700);
    }
    return this.capture();
  }


  async toggle(kind) {
    const sel = kind === 'like' ? '[data-testid="like"], [data-testid="unlike"]' : '[data-testid="bookmark"], [data-testid="removeBookmark"]';
    if (this.current && this.current !== TOP) {
      await this.page.evaluate(([id, s]) => window.__xg.toggle(id, s), [this.current, sel]);
      await this.page.waitForTimeout(400);
    }
    return this.capture();
  }

  // The glasses already showed a prefetched item: just make it current.
  async goto(id) {
    const items = await this.items();
    this.current = String(id);
    if (items.some((p) => p.id === this.current)) return { type: 'ack', id: this.current };
    return this.capture();
  }

  // The items before and after the current one that are already loaded.
  async neighbors() {
    if (!this.current || this.current === TOP) return [];
    const items = await this.items();
    const i = items.findIndex((p) => p.id === this.current);
    if (i < 0) return [];
    return [
      [1, items[i + 1]?.id],
      [-1, items[i - 1]?.id],
    ].filter(([, id]) => id);
  }

  // Capture the neighbors of the current item ahead of time.
  // Returns [{ dir, of, frame }] for frames not captured before.
  async prefetch() {
    const of = this.current;
    const out = [];
    for (const [dir, id] of await this.neighbors()) {
      if (this.waiting > 0 || this.current !== of) break;
      const cache = this.cacheFor();
      if (cache.has(id)) {
        out.push({ dir, of, frame: cache.get(id), cached: true });
        continue;
      }
      const frame = await this.captureItem(id);
      if (frame?.type === 'frame') out.push({ dir, of, frame });
    }
    return out;
  }

  async capture() {
    const where = placeName(this.page.url(), this.feed);
    if (this.current !== TOP) {
      const items = await this.items();
      if (!items.some((p) => p.id === this.current)) {
        this.current = (items.find((p) => p.bottom > 40) ?? items[0])?.id ?? null;
      }
      if (!this.current) {
        if (await this.loginRequired()) return { type: 'status', state: 'login_required' };
        return { type: 'status', state: 'error', message: `Nothing to show in ${where}.`, depth: this.stack.length };
      }
    }
    return this.captureItem(this.current);
  }

  async captureItem(id) {
    const where = placeName(this.page.url(), this.feed);
    let info;
    if (id === TOP) {
      info = await this.page.evaluate(() => window.__xg.captureHeader());
    } else {
      if (config.autoExpand && (await this.page.evaluate((i) => window.__xg.expand(i), id))) {
        await this.page.waitForTimeout(600);
      }
      info = await this.page.evaluate((i) => window.__xg.capture(i), id);
    }
    if (!info) return { type: 'status', state: 'error', message: 'Lost track of the post. Try Refresh.' };
    const { box } = info;
    // Most items fit in the window: a plain viewport screenshot is much faster.
    // Taller ones need fullPage, with page coordinates, to run past the bottom.
    const fits = box.y + box.height <= config.viewportHeight;
    const jpeg = await this.page.screenshot({
      type: 'jpeg',
      quality: config.jpegQuality,
      ...(fits ? { clip: box } : { fullPage: true, clip: { x: box.x, y: info.pageY, width: box.width, height: box.height } }),
    });
    const s = config.scale;
    const frame = {
      type: 'frame',
      id,
      page: this.page.url(),
      jpeg,
      width: Math.round(box.width * s),
      height: Math.round(box.height * s),
      // Target rectangles in image pixels, for drawing highlights.
      targets: info.targets.map((t) => ({ ...t, rect: t.rect.map((v) => Math.round(v * s)) })),
      media: info.media,
      liked: info.liked,
      bookmarked: info.bookmarked,
      lightTheme: !/rgb\(0, 0, 0\)|rgba\(0, 0, 0/.test(info.background),
      feed: this.feed,
      where,
      depth: this.stack.length,
    };
    if (id !== TOP) this.cacheFor().set(id, frame);
    return frame;
  }
}
