# Notes for AI coding agents

- Glasses target: Meta Ray-Ban Display Web App. Fixed 600×600 viewport, additive display (pure black = transparent),
  input arrives only as `ArrowUp/Down/Left/Right` + `Enter` keydown events, HTTPS required, max 5 history entries.
  Look up current details with the `wearables` MCP server (`search_webapps_docs`) rather than guessing.
- x.com returns HTTP 403 to headless Chrome, so the remote browser runs headed. Do not add bot-detection evasion
  ("stealth" plugins, UA spoofing, fingerprint patches); this project stays a real browser used at human pace.
- Login is done by hand in a plain Chrome started directly (src/login.js), never through Playwright: x.com blocks
  automated logins. It shares the profile and uses `--use-mock-keychain` (macOS) / `--password-store=basic` (Linux)
  so the Playwright-launched browser can read the cookies.
- Never log, print, commit or send `.profile/`, `.access-code` or `.env`.
- Page-side code lives in `src/runtime.js` (`xgRuntime`, serialized into the page as an init script, so it must be
  self-contained). It holds the x.com selectors (`ITEM_SELECTOR`, `VIEW_CSS`, `targets()`); they are the usual thing to
  fix when x.com changes.
- Navigate with `XBrowser.go()` (in-app pushState + popstate), not `page.goto`, so Back returns to the same post.
- Verify with `npm run check` (syntax) and a manual run: `npm start`, then open the printed localhost URL in Chrome
  with the Meta Ray-Ban Display Simulator extension.
