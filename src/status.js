// A small status file the menu bar app reads: .runtime/status.json
// (private to this machine: it contains the glasses URL with your access code).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';

export const RUNTIME_DIR = path.join(ROOT, '.runtime');
const FILE = path.join(RUNTIME_DIR, 'status.json');

let current = {};

export function updateStatus(patch) {
  current = { ...current, ...patch, pid: process.pid, updatedAt: new Date().toISOString() };
  try {
    fs.mkdirSync(RUNTIME_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(current, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  } catch (err) {
    console.warn('Could not write status file:', err.message);
  }
}

export function getStatus() {
  return current;
}
