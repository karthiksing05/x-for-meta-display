// Opens a normal Chrome window using the app's private profile so you can log in
// to x.com by hand. The login is saved in the profile folder; nothing else is stored.
import { config } from './config.js';
import { launchContext } from './browser.js';

const context = await launchContext({ headless: false, viewport: false });
const page = context.pages()[0] ?? (await context.newPage());
await page.goto('https://x.com/login');

console.log(`
A Chrome window is open using the profile in ${config.profileDir}

  1. Log in to x.com as you normally would.
  2. Recommended: Settings > Accessibility, display and languages > Display >
     Background: "Lights out". Black is transparent on the glasses.
  3. Close the window (or press Ctrl+C here) when you're done.
`);

const done = async () => {
  await context.close().catch(() => {});
  process.exit(0);
};
context.on('close', () => process.exit(0));
process.once('SIGINT', done);
