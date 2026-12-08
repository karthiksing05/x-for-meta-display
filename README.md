# SlopMedia: your x.com feed on Meta Ray-Ban Display

A self-hosted web app that shows **your own x.com feed** (the real *For you*
recommendations, or *Following*) on Meta Ray-Ban Display glasses, one post per
screen, controlled with the Neural Band.

It does not use the X API and has no API costs. A real Chrome window on your
own computer stays logged into x.com as you. A small server adds a
glasses-friendly view on top of the page: it captures the post you're on as an
image and sends it to the glasses. Swipes on the band go back to that Chrome
window as "next post", "open thread" and so on.

While you read, the server also captures the next and previous posts and
pushes them to the glasses, so swiping between posts shows the next one
instantly instead of waiting on the network.

```
 Your computer                                           Glasses (web app)
 ┌───────────────────────────────────────┐   WebSocket   ┌────────────────────┐
 │ Chrome (Playwright), logged in as you │ ── JPEG ───▶  │ 600×600 post view  │
 │  + our CSS on x.com                   │               │                    │
 │  + "current post" tracking            │ ◀── input ──  │ Neural Band swipes │
 └───────────────────────────────────────┘               └────────────────────┘
            ▲ HTTPS tunnel (Cloudflare / Tailscale) so the glasses can reach it
```

> **Read this first.** This is a personal tool. It automates a browser that is
> logged into your account, and X's Terms of Service restrict automated access.
> It runs at human pace for one person, but X could still flag or lock the
> account. Use it only with an account you're comfortable taking that risk
> with. Don't run it as a service for other people: never ask anyone else for
> their X login.

## Requirements

- macOS, Linux or Windows with **Node.js 20.12+** and **Google Chrome**
  (otherwise run `npm run setup` and set `CHROME_CHANNEL=` to use bundled Chromium)
- **Meta Ray-Ban Display** with Developer Mode on (glasses firmware v125+, Meta AI app v272+)
- A way to give your computer an HTTPS URL: [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
  (`brew install cloudflared`) or [Tailscale Funnel](https://tailscale.com/kb/1223/funnel)

## Quick start

```bash
git clone <this repo> && cd x-for-meta-display
npm install
npm run login     # a normal Chrome window opens: log in to x.com, then quit it
npm run share     # starts the server + HTTPS tunnel, prints your glasses URL and a QR code
```

`npm run login` opens a plain Chrome window, not one controlled by automation, because x.com refuses logins from automated browsers. It saves the login in `./.profile/`. That folder **is** your X
session: it's ignored by git, so keep it private. While you're logged in, set
X to **Settings › Accessibility, display and languages › Display ›
Background: Lights out**. Pure black is transparent on the glasses, so a white
theme shows up as a bright glowing rectangle.

`npm run share` prints a URL like `https://your-mac.tailnet.ts.net/x7Qp9aZk2mRt`
(with [Tailscale](#a-permanent-url)) or `https://random-words.trycloudflare.com/x7Qp9aZk2mRt`
(otherwise). The last part is your access code: anyone who has the full URL
can see your feed, so don't share it. The code is generated once and stored
in `.access-code`. To get a new one, delete that file, or set `ACCESS_CODE`
in `.env`. The older `/?k=CODE` form still works.

The remote browser is a real Chrome window, because x.com refuses headless
Chrome. On macOS the server **hides** it (like ⌘H), so nothing shows on
screen, and it keeps working while hidden. Use the menu bar app's *Show
Remote Browser* or `HIDE_BROWSER=false` to see it. On other systems it's a
normal window: it can sit behind other windows, but don't minimize it.

### Menu bar app (macOS)

```bash
npm run mac-app -- --install   # builds and copies SlopMedia.app to ~/Applications
open ~/Applications/SlopMedia.app
```

This adds a glasses icon to the menu bar; there's no Dock icon. The app
starts the server and tunnel when it opens, and its menu has:

- **Start / Stop** for the server
- **Copy Glasses URL** and **Show QR Code…** (scan the code with your phone)
- **Preview in Browser**, to open the glasses view on your Mac
- **Show / Hide Remote Browser**
- **Log In to X…**, which stops the server, opens the login window, then restarts the server
- **Start Server When App Opens** and **Open at Login**
- **View Log**

The icon turns into a warning triangle if you're logged out or something
failed. Quitting the app stops everything. The app is built from this
folder and remembers its location, so rebuild it if you move the repo.
Building it needs the Xcode Command Line Tools (`xcode-select --install`).

### Add it to the glasses

1. Meta AI app › Settings › App Info › tap the version number 5× › enable **Developer Mode**
   (Meta now requires a verified developer account for this).
2. Meta AI app › **App Settings › Apps › Web Apps › Connect Web App** › paste the URL › Save.
3. Open it from the apps list on the glasses.

## Controls

**Browsing**

| Input (Neural Band / touchpad) | Action |
|---|---|
| Swipe **down** / **up** | Scroll a tall post, then go to the next / previous post |
| Swipe **right** | **Select mode**: highlight the parts of this post you can open |
| Swipe **left**, or **middle-finger pinch** (system Back) | Go back to where you were (same post, same place) |
| **Pinch** (Enter) | Menu: Like, Bookmark, Expand post, For you / Following, Explore, Search, Bookmarks, Notifications, Refresh |

**Select mode** puts a glowing outline on one part of the post at a time and
names it at the bottom of the screen:

| Input | Action |
|---|---|
| Swipe **down** / **up** | Move the highlight: Open thread, @author, who reposted it, Expand post, quoted post, @mentions and #hashtags, images, link card |
| **Pinch** or swipe **right** | Open it: a thread, profile (opens on the bio, swipe down for their posts), hashtag, quoted post, or the full-screen image viewer. **Expand post** shows the full text right where you are |
| Swipe **left** or middle-finger pinch | Leave select mode |

A **middle-finger pinch** (the glasses' Back) always closes the menu, select mode, image viewer or search first, without leaving the post. Everything you open stacks up, and Back unwinds one level at a time. Explore
and Notifications work the same way as the feed: each trend, person or
notification is one item, and you open it from select mode. Search opens the
glasses' text composer, so you can dictate or write your search.

On a computer, the arrow keys, Enter and Escape do the same things.

## Testing without glasses

1. `npm start`, then open the printed `http://localhost:3000/?k=...` in Chrome.
2. Install Meta's [Ray-Ban Display Simulator](https://chromewebstore.google.com/detail/jpjlmmodokemlepklkdbimceggpbjcll)
   extension and click it to preview the 600×600 display, with on-screen
   arrow and Select buttons.

## A permanent URL

You add the URL to the glasses once, so it should stay the same.

- **Tailscale (recommended).** Install [Tailscale](https://tailscale.com/download),
  log in, and turn on [Funnel](https://tailscale.com/kb/1223/funnel) for the
  machine. `npm run share` detects it and uses
  `https://<machine>.<tailnet>.ts.net/<code>`, which never changes. The Funnel
  only runs while `npm run share` does, so your Mac isn't reachable from the
  internet the rest of the time. For a shorter URL, rename the machine (for
  example to `glass`) and pick a tailnet name in the Tailscale admin console:
  `https://glass.your-tailnet.ts.net/<code>`.
- **Cloudflare quick tunnel** (`TUNNEL=cloudflare npm run share`): no account
  needed, but the URL changes every run.
- **Cloudflare named tunnel:** if you have a domain on Cloudflare, follow
  [Create a locally-managed tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/local-management/create-local-tunnel/)
  and point it at `http://localhost:3000`. Then run `npm start` instead of `share`.

Either way, the server must be running on your computer whenever you use the
glasses. Run it on an always-on machine, or keep your laptop awake (for
example `caffeinate -i npm run share` on macOS).

## Make it your own

All settings are in `.env`; see [.env.example](.env.example).

| Want to… | Change |
|---|---|
| Bigger / smaller text on the glasses | `VIEWPORT_WIDTH` and `SCALE` (keep width × scale = 600, e.g. `360` × `1.667`) |
| Faster over mobile data | Lower `JPEG_QUALITY` |
| Always show the full text of long posts | `AUTO_EXPAND=true` |
| Start on a List, Bookmarks or a profile | `START_URL=https://x.com/i/lists/123…` |
| Hide or restyle parts of x.com | `VIEW_CSS` in [src/runtime.js](src/runtime.js) |
| Change what select mode highlights | `targets()` in [src/runtime.js](src/runtime.js) |
| Add menu destinations | `PLACES` in [src/browser.js](src/browser.js) and a button in [public/index.html](public/index.html) |
| New gestures or menu items | [public/app.js](public/app.js) (client) and `ACTIONS` in [src/server.js](src/server.js) |
| Debug what the remote browser is doing | Just watch the Chrome window |

### Project layout

```
src/config.js     settings from .env
src/browser.js    Playwright Chrome: navigation, the back stack, screenshots
src/runtime.js    runs inside x.com: our CSS, which items to step through, which parts can be opened
src/server.js     static files + WebSocket (input in, frames out), access code check
src/login.js      opens Chrome with the app profile so you can log in
src/share.js      server + HTTPS tunnel (Tailscale Funnel or Cloudflare) + QR code
public/           the glasses web app (600×600, arrow keys + Enter)
src/status.js     .runtime/status.json, read by the menu bar app
src/macos.js      hide/show the remote Chrome on macOS
macos/            the menu bar app (one Swift file, no Xcode project)
scripts/          icon generator, menu bar app build script
.mcp.json         Meta's Wearables docs MCP server, for AI coding tools
```

### Building on it with an AI coding agent

`.mcp.json` registers Meta's Wearables documentation MCP server
(`https://mcp.developer.meta.com/wearables`). In Claude Code it's picked up
automatically when you open this folder, so the agent can look up current
Web Apps docs for input, design and distribution.

## Troubleshooting

| Problem | Fix |
|---|---|
| x.com says "We've temporarily limited your login" | x.com saw an automated login attempt. Wait about an hour without retrying, then use `npm run login` (it opens a plain Chrome window) |
| Glasses say "Not logged in" | Stop the server, run `npm run login`, log in, close the window, start again |
| "Could not load x.com … 403" | You set `HEADLESS=true`; x.com blocks headless Chrome. Set it back to `false` |
| Posts are white and glaring | Set X's background to **Lights out** (see Quick start) |
| Stuck on "Connecting…" | The server or tunnel is down, or the URL has an old tunnel address |
| Tailscale URL doesn't load | Funnel isn't enabled for this machine: `npm run share` prints the link to enable it |
| A link card says "external sites can't open" | The glasses only show x.com through this app; open the link on your phone |
| "Can't reach your server, or the access code is wrong" | Check that `?k=` in the URL matches `.access-code` |
| "Lost track of the post" | Pinch › Refresh. x.com changed the page under us |
| Profile is "in use" | Quit the login Chrome window (or the server) before starting the other |
| `npm run login` can't find Chrome | Set `CHROME_PATH` in `.env` to your Chrome executable |
| Something broke after an x.com update | x.com's markup changes now and then; the selectors are in [src/runtime.js](src/runtime.js) |

## Security notes

- Only the static app files are public. Every feed action goes over a
  WebSocket that needs the access code.
- The server sends images of posts plus the image URLs of each post's media.
  It never sends your cookies or account data.
- Anyone with your `.profile/` folder can use your X session. Keep it off
  shared drives and out of backups you don't control.

## License

MIT. See [LICENSE](LICENSE). Not affiliated with X Corp. or Meta.
