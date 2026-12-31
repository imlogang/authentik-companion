# authentik Companion

An unofficial Firefox extension for a self-hosted [authentik](https://goauthentik.io).

- **App launcher**: the toolbar popup lists your authentik applications (the same set as "My applications"), grouped and searchable. Star apps to pin them to the **Favorites** tab; the **Recent** tab shows what you opened last.
- **Bookmarks**: add sites that don't sign in through authentik (e.g. claude.ai) from the popup ("Bookmark this tab") or the settings page. They appear in the launcher with your apps, in their own groups, and work with search, Favorites, Recent and the address-bar search. They're saved with Firefox Sync, so they follow you to other Firefoxes signed in to the same Mozilla account.
- **Address-bar search**: type `ak` and a space in the address bar, then part of an app's name (`ak son`), and pick a suggestion or press Enter to open the best match.
- **App health**: each app in the launcher gets a green or red dot from a quick request to its launch URL every few minutes. A redirect to the login page counts as up; gateway errors (502/503/504), timeouts and connection failures count as down.
- **Session status**: the toolbar badge shows `!` when you're signed out and a countdown like `8m` when your session is about to expire. You also get a notification before it expires.
- **One-click SSO**: on your apps' login pages, the extension finds the "Sign in with SSO / authentik" button and puts an icon in the address bar that clicks it. You can also have it click automatically when your authentik session is live.

## How it works

The extension makes no login of its own and stores no tokens. It calls the authentik API (`/api/v3/...`) with your normal browser session cookie, so whatever you're signed into in Firefox is what it sees.

Permissions are requested only when needed:

| Permission | Why |
| --- | --- |
| Your authentik site | Read your user, session expiry and app list |
| Each app's site (optional) | Requested when you turn on health dots or sign-in detection. Used for health checks and the detector; apps without access show no health dot |
| `storage`, `alarms`, `notifications`, `scripting` | Settings, the once-a-minute session check, expiry warnings, registering the detector |
| `activeTab` | Read the current tab's address and title when you click "Bookmark this tab" in the popup |

## Development

Requires Node 22+ (or Docker).

```sh
npm install
npm test          # unit tests (node:test)
npm run test:e2e  # end-to-end tests in a real Firefox (see below)
npm run lint      # web-ext lint
npm start         # launches a temporary Firefox profile with the extension loaded
npm run build     # unsigned zip in web-ext-artifacts/
```

Without a local Node install:

```sh
docker run --rm -v "$PWD":/app -w /app node:24-alpine sh -c "npm install && npm test"
```

### End-to-end tests

`e2e/` loads the built extension into a headless Firefox with Selenium and runs it against a fake authentik (`e2e/fake-authentik.js`). That one server acts as Firefox's proxy for every hostname: `auth.test` is the authentik API, and `dash.test`, `wiki.test` and `down.test` are apps (a login page with an SSO button, a plain page, and a 502). Requests are HTTPS because MV3 extension pages upgrade insecure requests. The server terminates the tunnels with a throwaway self-signed certificate made by `openssl`, which the session accepts.

The tests cover connecting, the app list (including the pre-`@accessible` fallback), search, signed-out and expiring badges, health dots, favorites and recents, SSO detection with auto-click, and bookmarks (adding, editing and removing them on the settings page, listing and launching them from the popup, and "Bookmark this tab").

Requirements: Firefox 142 or newer and `openssl`. Selenium finds or downloads geckodriver itself. Set `FIREFOX_BIN` to use a specific Firefox and `E2E_HEADFUL=1` to watch it run. Screenshots of failed tests land in `reports/e2e/`.

To try it in your everyday Firefox, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and pick `manifest.json`. It stays loaded until Firefox restarts.

### First run

1. Open the extension's settings, enter your authentik URL, and click **Connect**.
2. Sign in to authentik in a normal tab if you aren't already. Within a minute the popup should show your name and apps.
3. Optional: turn on **Detect SSO buttons on my apps** and grant access to the app sites it lists.

If the popup says "Signed out" even though you're signed in, Firefox isn't sending the authentik cookie with the extension's requests. Check whether you're signed in inside a Container tab: the extension only sees the default container's cookies.

## Releasing (signed, unlisted)

Release Firefox only installs extensions signed by Mozilla. CI submits builds to addons.mozilla.org on the **unlisted** channel: Mozilla signs them automatically, and they never appear in the public catalog.

One-time setup:

1. Create API credentials at <https://addons.mozilla.org/developers/addon/api/key/>.
2. In CircleCI, create a context named `amo` with `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`.
3. For auto-updates, create a GitHub fine-grained token for this repo only with **Contents: Read and write**, and add it to the `amo` context as `GITHUB_UPDATES_TOKEN`.

To release:

1. Bump `version` in both `manifest.json` and `package.json`. CI fails if they differ from each other or from the tag.
2. Commit, then tag and push: `git tag v0.2.0 && git push origin v0.2.0`.
3. The `sign` job stores the signed `.xpi` as a build artifact. Then `publish-update` commits it and an updated `updates.json` to the `updates` branch.

Mozilla runs an automated review on each upload, so the job can take a few minutes.

### Auto-updates

The manifest's `update_url` points at `updates.json` on this repo's `updates` branch, served from `raw.githubusercontent.com` (the repo must stay public for that to work). Firefox checks it about once a day. To update right away, go to `about:addons` → gear menu → **Check for Updates**.

To install on a new computer, download the latest signed `.xpi` from <https://github.com/imlogang/authentik-companion/tree/updates/releases>, then in `about:addons` use the gear menu → **Install Add-on From File…**. It keeps itself up to date from then on.

Copies from 0.2.0 to 0.4.0 check the old Gitea mirror instead. They switch to GitHub once they get 0.4.1, either from the mirror or by installing 0.4.1 by hand as above. Copies older than 0.2.0 have no `update_url` and need installing by hand.

## CI

`.circleci/config.yml`:

- **Every commit**: unit tests and end-to-end tests (results in the Tests tab, failure screenshots as artifacts), `web-ext lint`, a Trivy CVE scan of `package-lock.json`, and an unsigned build artifact.
- **`vX.Y.Z` tags**: unit and end-to-end tests, lint, the Trivy scan, a version check, AMO signing, then publishing to the `updates` branch.

The `trivy` job fails on fixable HIGH or CRITICAL CVEs, dev dependencies included: the extension ships no npm packages, but signing and publishing run the dev tooling with the AMO and GitHub secrets. It uses `install_trivy`/`run_trivy` from the `logan/reusable-commands` orb.

The `e2e` job runs on `cimg/node:<version>-browsers` and installs Firefox and geckodriver with the `circleci/browser-tools` orb.
