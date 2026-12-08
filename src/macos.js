// macOS helpers: find the remote Chrome's process and hide/show it like Cmd+H.
// x.com refuses headless Chrome, so instead the real Chrome runs hidden: no
// window on screen, but it keeps rendering (see the flags in browser.js).
import { execFileSync } from 'node:child_process';
import { config } from './config.js';

export function browserPid() {
  try {
    // The main Chrome process is the oldest one using our profile folder.
    const out = execFileSync('pgrep', ['-o', '-f', `user-data-dir=${config.profileDir}`], { encoding: 'utf8' });
    return Number(out.trim()) || null;
  } catch {
    return null;
  }
}

export function setAppHidden(pid, hidden) {
  if (process.platform !== 'darwin' || !pid) return false;
  try {
    execFileSync('osascript', [
      '-l',
      'JavaScript',
      '-e',
      `ObjC.import('AppKit'); const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${Number(pid)}); if (a) { a.${hidden ? 'hide' : 'unhide'}; }`,
    ]);
    return true;
  } catch {
    return false;
  }
}
