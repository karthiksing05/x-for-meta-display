// Opens a plain (not automation-controlled) Chrome window on the app's private
// profile so you can log in to x.com by hand. x.com refuses logins from
// automation-controlled browsers, so this window is started directly, not
// through Playwright. The server later reuses the saved session.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { config } from './config.js';

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  if (!config.chromeChannel) return chromium.executablePath();
  const candidates = {
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    linux: ['/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'],
    win32: [
      path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    ],
  }[process.platform] || [];
  return candidates.find((p) => fs.existsSync(p)) ?? chromium.executablePath();
}

const exe = findChrome();
const args = [
  `--user-data-dir=${config.profileDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  // Store cookies the same way the Playwright-launched browser reads them,
  // so the server sees this login.
  ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
  ...(process.platform === 'linux' ? ['--password-store=basic'] : []),
  'https://x.com/login',
];

console.log(`
Opening Chrome with the app profile (${config.profileDir}).

  1. Log in to x.com as you normally would.
  2. Recommended: Settings > Accessibility, display and languages > Display >
     Background: "Lights out". Black is transparent on the glasses.
  3. Quit that Chrome window (Cmd+Q / close it) when you're done, then run: npm start

If x.com says your login is temporarily limited, wait an hour before trying again.
`);

const child = spawn(exe, args, { stdio: 'ignore' });
child.on('error', (err) => {
  console.error(`Could not start Chrome at ${exe}: ${err.message}\nSet CHROME_PATH in .env to your Chrome executable.`);
  process.exit(1);
});
child.on('exit', () => {
  console.log('Chrome closed. Login saved in the profile.');
  process.exit(0);
});
process.once('SIGINT', () => child.kill());
