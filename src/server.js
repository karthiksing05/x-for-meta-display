// Serves the glasses web app (public/) and a WebSocket that relays
// glasses input -> remote browser, and post images -> glasses.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { config, ROOT } from './config.js';
import { XBrowser } from './browser.js';

const PUBLIC = path.join(ROOT, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

function serveStatic(req, res) {
  const { pathname } = new URL(req.url, 'http://local');
  let rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  // Short URL form: https://host/<access-code> serves the app (the code is checked on the WebSocket).
  if (/^[A-Za-z0-9_-]{6,}$/.test(rel) && !fs.existsSync(path.join(PUBLIC, rel))) rel = 'index.html';
  const file = path.resolve(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'Referrer-Policy': 'no-referrer',
  });
  fs.createReadStream(file).pipe(res);
}

function codeMatches(given) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(config.accessCode);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const ACTIONS = {
  next: (b) => b.step(1),
  prev: (b) => b.step(-1),
  activate: (b, msg) => b.activate(msg.t),
  expand: (b) => b.expand(),
  search: (b, msg) => b.search(msg.q),
  place: (b, msg) => b.place(msg.name),
  back: (b) => b.back(),
  like: (b) => b.toggle('like'),
  bookmark: (b) => b.toggle('bookmark'),
  refresh: (b) => b.home(),
  feed: (b, msg) => b.switchFeed(msg.feed),
  frame: (b) => b.capture(),
};

export async function startServer() {
  const browser = new XBrowser();
  const clients = new Set();
  let last = { type: 'status', state: 'loading', message: 'Starting browser…' };

  const broadcast = (msg) => {
    last = msg;
    const data = JSON.stringify(msg);
    for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(data);
  };

  const server = http.createServer(serveStatic);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });


  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://local');
    if (url.pathname !== '/ws' || !codeMatches(url.searchParams.get('k'))) {
      socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  });

  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.send(JSON.stringify(last));
    ws.on('close', () => clients.delete(ws));
    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      const action = ACTIONS[msg?.type];
      if (!action) return;
      browser
        .run(() => action(browser, msg))
        .then(broadcast)
        .catch((err) => {
          console.error(`[${msg.type}]`, err.message);
          broadcast({ type: 'status', state: 'error', message: err.message.split('\n')[0] });
        });
    });
  });

  await new Promise((resolve) => server.listen(config.port, resolve));
  const localUrl = `http://localhost:${config.port}/${config.accessCode}`;
  console.log(`Glasses app on ${localUrl}`);

  await browser.start();
  browser
    .run(() => browser.home())
    .then((msg) => {
      broadcast(msg);
      if (msg.state === 'login_required') console.warn('Not logged in to x.com. Stop this and run: npm run login');
      else console.log('Remote browser ready.');
    })
    .catch((err) => broadcast({ type: 'status', state: 'error', message: err.message.split('\n')[0] }));

  const shutdown = async () => {
    server.close();
    await browser.close().catch(() => {});
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return { server, browser, localUrl };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
