// A fake authentik plus a few fake apps, served from one HTTP server that
// Firefox uses as its proxy. Every hostname (auth.test, dash.test, ...) lands
// here, so the extension sees ordinary port-less origins.
//
// Everything is https: MV3 extension pages upgrade insecure requests, so an
// http:// fetch from the extension would never arrive. HTTPS tunnels
// (CONNECT) are terminated here with a throwaway self-signed certificate for
// *.test, which Firefox accepts because the session sets acceptInsecureCerts.
//
// Tests change `state` directly to switch between signed in, signed out and
// a session that is about to expire.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const AUTH_HOST = "auth.test";
export const AUTH_URL = `https://${AUTH_HOST}`;

export const APPS = [
  {
    slug: "dashboards",
    name: "Dashboards",
    group: "Monitoring",
    launch_url: "https://dash.test/login",
    meta_description: "Grafana-ish",
    meta_hide: false,
  },
  {
    slug: "wiki",
    name: "Wiki",
    group: "Docs",
    launch_url: "https://wiki.test/",
    meta_description: "",
    meta_hide: false,
  },
  {
    slug: "broken",
    name: "Broken App",
    group: "Monitoring",
    launch_url: "https://down.test/",
    meta_description: "Always returns 502",
    meta_hide: false,
  },
  {
    slug: "hidden",
    name: "Hidden App",
    group: "",
    launch_url: "https://hidden.test/",
    meta_description: "",
    meta_hide: true,
  },
];

// The login page of dash.test, with an SSO button pointing at authentik.
const DASH_LOGIN = `<!doctype html>
<title>Dashboards login</title>
<form><input name="user"><input name="pass" type="password"><button>Log in</button></form>
<a id="sso" href="${AUTH_URL}/application/o/authorize/?client_id=dash">Sign in with authentik</a>`;

export function defaultState() {
  return {
    signedIn: true,
    user: { username: "akadmin", name: "Test Admin" },
    // Minutes until the current session expires.
    expiresInMinutes: 120,
    // Serve the "My applications" list from the old endpoint only, as
    // authentik releases before @accessible did.
    legacyAppsEndpoint: false,
    // Delay before answering /core/users/me/, to hold a refresh open.
    meDelayMs: 0,
    apps: APPS,
  };
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function html(res, status, body) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(body);
}

function paginate(results) {
  return { pagination: { next: 0, count: results.length }, results };
}

function handleAuthentik(state, url, res) {
  const api = url.pathname.match(/^\/api\/v3(\/.*)$/)?.[1];
  if (!api) return html(res, 200, "<title>authentik</title><h1>authentik</h1>");
  if (!state.signedIn) return json(res, 403, { detail: "Authentication credentials were not provided." });

  switch (api) {
    case "/core/users/me/": {
      const user = state.user;
      return setTimeout(() => json(res, 200, { user }), state.meDelayMs);
    }
    case "/core/authenticated_sessions/": {
      const expires = new Date(Date.now() + state.expiresInMinutes * 60_000).toISOString();
      return json(res, 200, paginate([
        { uuid: "other", current: false, expires: new Date(Date.now() + 86_400_000).toISOString() },
        { uuid: "this", current: true, expires },
      ]));
    }
    case "/core/applications/@accessible/":
      if (state.legacyAppsEndpoint) return json(res, 404, { detail: "Not found." });
      return json(res, 200, paginate(state.apps));
    case "/core/applications/":
      return json(res, 200, paginate(state.apps));
    default:
      return json(res, 404, { detail: "Not found." });
  }
}

function selfSignedCert() {
  const dir = mkdtempSync(join(tmpdir(), "fake-authentik-"));
  try {
    execFileSync(
      "openssl",
      ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=*.test",
        "-addext", "subjectAltName=DNS:*.test", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")],
      { stdio: "ignore" },
    );
    return { key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function startFakeAuthentik() {
  const state = defaultState();
  const requests = [];

  const handler = (req, res) => {
    let url;
    try {
      url = new URL(req.url, `https://${req.headers.host}`);
    } catch {
      return html(res, 400, "bad request");
    }
    requests.push({ method: req.method, host: url.host, path: url.pathname + url.search });

    switch (url.host) {
      case AUTH_HOST:
        return handleAuthentik(state, url, res);
      case "dash.test":
        return html(res, 200, DASH_LOGIN);
      case "wiki.test":
        return html(res, 200, "<title>Wiki</title><h1>Wiki</h1>");
      case "chat.test":
        return html(res, 200, "<title>Chat</title><h1>Chat</h1>");
      case "docs.test":
        return html(res, 200, "<title>Docs</title><h1>Docs</h1>");
      case "down.test":
        return html(res, 502, "<h1>502 Bad Gateway</h1>");
      default:
        // Firefox's own background traffic (telemetry, captive portal, ...).
        return html(res, 404, "not found");
    }
  };

  // Tunnels for *.test are handed to the in-process TLS server; anything
  // else (Firefox's own background traffic) is refused.
  const tls = createHttpsServer(selfSignedCert(), handler);
  const server = createServer(handler);
  server.on("connect", (req, socket) => {
    if (!/\.test:443$/.test(req.url)) return socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    tls.emit("connection", socket);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    state,
    requests,
    port: server.address().port,
    reset() {
      Object.assign(state, defaultState());
      requests.length = 0;
    },
    close: () => {
      server.closeAllConnections();
      tls.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
