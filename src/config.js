import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Load .env if present (Node >= 20.12).
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  /* no .env: defaults below apply */
}

const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));
const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

function loadAccessCode() {
  if (env.ACCESS_CODE) return env.ACCESS_CODE;
  // Generate once and keep it, so the URL you add to the glasses stays valid across restarts.
  const file = path.join(ROOT, '.access-code');
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved) return saved;
  } catch {
    /* first run */
  }
  // 12 characters (72 random bits): short enough to read, long enough not to guess.
  const code = crypto.randomBytes(9).toString('base64url');
  fs.writeFileSync(file, code + '\n', { mode: 0o600 });
  return code;
}

export const config = {
  port: num(env.PORT, 3000),
  accessCode: loadAccessCode(),
  // Where the logged-in browser profile lives. Treat this folder like a password.
  profileDir: path.resolve(ROOT, env.PROFILE_DIR || '.profile'),
  // "chrome" uses your installed Google Chrome; leave empty to use Playwright's bundled Chromium.
  chromeChannel: env.CHROME_CHANNEL ?? 'chrome',
  // x.com refuses headless Chrome (HTTP 403), so by default a real Chrome window opens.
  // It keeps working behind other windows; just don't minimize it.
  headless: bool(env.HEADLESS, false),
  // The remote page is rendered at VIEWPORT_WIDTH x SCALE pixels wide; 400 x 1.5 = 600 = glasses width.
  viewportWidth: num(env.VIEWPORT_WIDTH, 400),
  viewportHeight: num(env.VIEWPORT_HEIGHT, 1100),
  scale: num(env.SCALE, 1.5),
  jpegQuality: num(env.JPEG_QUALITY, 70),
  startUrl: env.START_URL || 'https://x.com/home',
  // macOS: hide the remote Chrome (like Cmd+H) so nothing is on screen. It keeps working while hidden.
  hideBrowser: bool(env.HIDE_BROWSER, process.platform === 'darwin'),
  // Expand every truncated post ("Show more") automatically.
  autoExpand: bool(env.AUTO_EXPAND, false),
};
