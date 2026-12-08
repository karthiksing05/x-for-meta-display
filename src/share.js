// Starts the server plus an HTTPS tunnel, then prints the glasses URL.
//
//   TUNNEL=tailscale   permanent URL: https://<machine>.<tailnet>.ts.net/<code>  (default when Tailscale is running)
//   TUNNEL=cloudflare  quick tunnel: new https://<random>.trycloudflare.com URL each run
import { spawn, execFileSync } from 'node:child_process';
import qrcode from 'qrcode-terminal';
import { config } from './config.js';
import { startServer } from './server.js';
import { updateStatus } from './status.js';

function tailscaleHost() {
  try {
    const status = JSON.parse(execFileSync('tailscale', ['status', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    if (status.BackendState !== 'Running') return null;
    return status.Self?.DNSName?.replace(/\.$/, '') || null;
  } catch {
    return null;
  }
}

function announce(base) {
  const url = `${base}/${config.accessCode}`;
  updateStatus({ publicUrl: url, tunnel: base.includes('.ts.net') ? 'tailscale' : 'cloudflare' });
  console.log(`\nGlasses URL (keep it private: the last part is your access code):\n\n  ${url}\n`);
  qrcode.generate(url, { small: true });
  console.log('Meta AI app > App Settings > Apps > Web Apps > Connect Web App, then paste the URL.\n');
}

const choice = (process.env.TUNNEL || '').toLowerCase();
const tsHost = choice === 'cloudflare' ? null : tailscaleHost();
if (choice === 'tailscale' && !tsHost) {
  console.error('TUNNEL=tailscale but Tailscale is not running or logged in. Start Tailscale, or use TUNNEL=cloudflare.');
  process.exit(1);
}

await startServer();

let tunnel;
if (tsHost) {
  // Foreground funnel: public only while this process runs; the hostname never changes.
  tunnel = spawn('tailscale', ['funnel', String(config.port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let announced = false;
  const scan = (chunk) => {
    const text = chunk.toString();
    if (/funnel.*not (enabled|available)|must be enabled|admin/i.test(text) && !announced) {
      console.error(`\nTailscale Funnel needs enabling for this machine:\n${text.trim()}\n`);
    }
    if (!announced && /https:\/\//.test(text)) {
      announced = true;
      announce(`https://${tsHost}`);
    }
  };
  tunnel.stdout.on('data', scan);
  tunnel.stderr.on('data', scan);
  // Fallback if tailscale prints nothing recognisable.
  setTimeout(() => {
    if (!announced) {
      announced = true;
      announce(`https://${tsHost}`);
    }
  }, 4000);
} else {
  tunnel = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://localhost:${config.port}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let announced = false;
  const scan = (chunk) => {
    const m = chunk.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (!m || announced) return;
    announced = true;
    announce(m[0]);
    console.log('Quick-tunnel URLs change every run. Install Tailscale for a permanent one (see README).\n');
  };
  tunnel.stdout.on('data', scan);
  tunnel.stderr.on('data', scan);
}

tunnel.on('error', (err) => {
  const tool = tsHost ? 'tailscale' : 'cloudflared';
  console.error(err.code === 'ENOENT' ? `\n${tool} is not installed. See README > A permanent URL.` : `Tunnel error: ${err.message}`);
});
tunnel.on('exit', (code) => {
  if (code) console.error(`Tunnel exited (code ${code}).`);
});

const stop = () => tunnel.kill('SIGINT');
process.on('exit', stop);
process.once('SIGINT', () => {
  stop();
  setTimeout(() => process.exit(0), 300);
});
