// Starts the server and a Cloudflare quick tunnel, then prints the HTTPS URL
// (with your access code) to add to the glasses.
import { spawn } from 'node:child_process';
import qrcode from 'qrcode-terminal';
import { config } from './config.js';
import { startServer } from './server.js';

await startServer();

const tunnel = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://localhost:${config.port}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
});

tunnel.on('error', (err) => {
  if (err.code === 'ENOENT') {
    console.error('\ncloudflared is not installed. Install it (macOS: brew install cloudflared) or see README for Tailscale Funnel.');
  } else {
    console.error('Tunnel error:', err.message);
  }
});

let announced = false;
const scan = (chunk) => {
  const m = chunk.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (!m || announced) return;
  announced = true;
  const url = `${m[0]}/?k=${config.accessCode}`;
  console.log(`\nGlasses URL (keep it private, it contains your access code):\n\n  ${url}\n`);
  qrcode.generate(url, { small: true });
  console.log('Meta AI app > App Settings > Apps > Web Apps > Connect Web App, then paste the URL.');
  console.log('Quick-tunnel URLs change every run. See README for a permanent URL.\n');
};
tunnel.stdout.on('data', scan);
tunnel.stderr.on('data', scan);

const stop = () => tunnel.kill();
process.on('exit', stop);
process.once('SIGINT', () => {
  stop();
  process.exit(0);
});
