/* Pochitushki — Chrome extension background service worker.
 *
 * Auth model (mirrors the web app): the app authenticates via an `auth_token`
 * cookie (HttpOnly, Secure, SameSite=Lax) JWT; POST /api/v1/posts is guarded by
 * JwtAuthInterceptor. A page's own JS cannot read the cookie, but the extension
 * can via the `cookies` API — the background reads it for the configured app
 * origin and attaches it as a Cookie header.
 *
 * The extension has NO login of its own; it reuses the web session on the app's
 * origin. If there is no auth_token cookie there (never logged in on that
 * origin, logged in on the .ru redirect instead of .com, the 1-day JWT expired,
 * a different Chrome profile), save fails with not_logged_in and the popup
 * shows an explicit «Войти…» button — it never opens /login on its own.
 *
 * The server's CsrfOriginFilter trusts extension-scheme origins like same-origin
 * (a page cannot forge a chrome-extension:// Origin). The app must be deployed
 * with v0.5.1+ or the client gets 403.
 *
 * Extension service-worker requests to hosts covered by host_permissions are
 * exempt from CORS in Chromium. credentials:"omit" + a manual Cookie header
 * keeps the request from depending on the browser attaching the cookie.
 */

const DEFAULT_BASE_URL = "https://pochitushki.proshik.com";
const COOKIE_NAME = "auth_token";
const API_PATH = "/api/v1/posts";
const RESPONSE_TIMEOUT_MS = 20000;

async function getBaseUrl() {
  try {
    const stored = await chrome.storage.sync.get("baseUrl").catch(() => ({ baseUrl: DEFAULT_BASE_URL }));
    return (stored.baseUrl || "").trim() || DEFAULT_BASE_URL;
  } catch (e) {
    log("storage read failed: " + e.message);
    return DEFAULT_BASE_URL;
  }
}

function normalizeBaseUrl(raw) { return ((raw || "").trim().replace(/\/+$/, "")) || DEFAULT_BASE_URL; }

function log(msg, detail) {
  try { console.log("[pochitushki] " + msg + (detail != null ? " " + String(detail) : "")); } catch (e) {}
}

async function readAuthToken(baseUrl) {
  const origin = normalizeBaseUrl(baseUrl);
  try {
    if (!chrome.cookies || !chrome.cookies.get) { log("cookies API unavailable (permissions?)"); return null; }
    const cookie = await chrome.cookies.get({ url: origin, name: COOKIE_NAME });
    const exp = cookie && cookie.expirationDate ? new Date(cookie.expirationDate * 1000).toISOString().slice(0, 19) + "Z" : "session(no max-age)";
    const expiresIn = cookie && cookie.expirationDate ? Math.round((cookie.expirationDate * 1000 - Date.now()) / 60000) : "n/a";
    log(cookie
      ? "cookie found for " + origin + " len=" + cookie.value.length + " prefix=" + cookie.value.slice(0, 6) + "… exp=" + exp + " min_left=" + expiresIn
      : "cookie missing on " + origin);
    return cookie ? cookie.value : null;
  } catch (e) {
    log("cookie read failed: " + (e && e.message ? e.message : e));
    return null;
  }
}

/** Save a url. Returns {ok, status, detail} quickly; notification is fire-and-forget. */
async function saveUrl(url, baseUrl) {
  const origin = normalizeBaseUrl(baseUrl);
  const token = await readAuthToken(baseUrl);
  if (!token) {
    log("no cookie for " + origin + " → not_logged_in");
    return { ok: false, status: 0, detail: "not_logged_in", origin };
  }
  log("cookie len=" + token.length + " prefix=" + token.slice(0, 6) + "… for " + origin);
  const endpoint = origin + API_PATH;
  log("POST " + endpoint);
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: COOKIE_NAME + "=" + token,
        "X-Auth-Token": token,
      },
      body: "url=" + encodeURIComponent(url) + "&view=list",
      credentials: "omit",
    });
    log("POST response status=" + response.status);
  } catch (e) {
    log("network error: " + (e && e.message ? e.message : e));
    return { ok: false, status: 0, detail: "network:" + (e && e.message ? e.message : String(e)), origin };
  }
  if (response.ok) return { ok: true, status: response.status, detail: "saved", origin };
  if (response.status === 401 || response.status === 403) return { ok: false, status: response.status, detail: "unauthorized", origin };
  if (response.status === 429) return { ok: false, status: response.status, detail: "rate_limited", origin };
  return { ok: false, status: response.status, detail: "http:" + response.status, origin };
}

const STATUS_TEXT = {
  saved: "Сохранено",
  not_logged_in: "Нет входа в Pochitushki на этом origin",
  unauthorized: "Сессия истекла (JWT живёт 1 день) — кука `auth_token` на этом origin устарела: удалите её в chrome://settings/siteData (pochitushki.proshik.com) и войдите на https://pochitushki.proshik.com/login",
  rate_limited: "Слишком много сохранений, подождите",
  network_error: "Нет сети до приложения — проверьте адрес в настройках",
};

async function describe(result) {
  if (result.ok) return { title: "Сохранено в Pochitushki", message: "Ссылка добавлена в «Новое»." };
  const base = normalizeBaseUrl(await getBaseUrl());
  const key = result.detail && STATUS_TEXT[result.detail] ? result.detail : "network_error";
  if (key === "not_logged_in" || key === "unauthorized")
    return { title: "Нет входа в Pochitushki", message: "Куки `auth_token` нет на " + base + ". Откройте вход кнопкой в попапе." };
  if (key === "rate_limited") return { title: "Подождите", message: STATUS_TEXT[key] };
  return { title: "Не удалось сохранить", message: STATUS_TEXT.network_error + " (HTTP " + result.status + ")" };
}

function notify(d) {
  try {
    if (chrome.notifications && chrome.notifications.create)
      chrome.notifications.create("pochitushki-save-" + Date.now(), { type: "basic", iconUrl: "icons/icon.svg", title: d.title, message: d.message }, () => {});
  } catch (e) { log("notification failed: " + (e && e.message ? e.message : e)); }
}

/* ── Message from popup. Kept unblocked: notification is fire-and-forget, and
   the port is ALWAYS answered (watchdog at 20s as a hard backstop). */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const done = (value) => { try { sendResponse(value); } catch (e) { log("sendResponse failed: " + (e && e.message ? e.message : e)); } };
  if (message.type === "save") {
    let answered = false;
    const guard = setTimeout(() => { if (!answered) { answered = true; log("watchdog: forcing response"); done({ ok: false, status: 0, detail: "internal_timeout" }); } }, RESPONSE_TIMEOUT_MS);
    const finish = (r) => { if (!answered) { answered = true; clearTimeout(guard); done(r); } };
    getBaseUrl()
      .then((baseUrl) => saveUrl(message.url, baseUrl))
      .then(async (r) => { try { notify(await describe(r)); } catch (e) {} finish(r); })
      .catch((e) => { log("save handler crashed: " + (e && e.message ? e.message : e)); finish({ ok: false, status: 0, detail: "internal_error:" + (e && e.message ? e.message : String(e)) }); });
    return true;
  }
  if (message.type === "resetLogin") {
    getBaseUrl().then(async (baseUrl) => {
      const origin = normalizeBaseUrl(baseUrl);
      let hostname;
      try { hostname = new URL(origin).hostname.replace(/^www\./, ""); } catch (e) { hostname = origin; }
      let removed = 0;
      try {
        const list = await chrome.cookies.getAll({ name: COOKIE_NAME });
        for (const c of list) {
          const d = (c.domain || "").replace(/^\./, "").replace(/^www\./, "");
          if (d !== hostname && !d.endsWith("." + hostname)) continue;
          const u = (c.secure ? "https://" : "http://") + d + (c.path || "/");
          try { await chrome.cookies.remove({ url: u, name: COOKIE_NAME }); removed++; } catch (e) { log("remove failed: " + e.message); }
        }
        await chrome.cookies.remove({ url: origin + "/", name: COOKIE_NAME }).catch(() => {});
      } catch (e) { log("cookie cleanup failed: " + (e && e.message ? e.message : e)); }
      log("resetLogin: removed " + removed + " auth_token cookie(s) for " + hostname);
      sendSafe(sendResponse, { ok: true, removed });
    }).catch((e) => sendSafe(sendResponse, { ok: false, detail: "reset:" + (e && e.message ? e.message : e) }));
    return true;
  }
  if (message.type === "openLogin") {
    getBaseUrl().then((baseUrl) => {
      const url = normalizeBaseUrl(baseUrl) + "/login";
      log("open login (user action): " + url);
      try { if (chrome.tabs && chrome.tabs.create) chrome.tabs.create({ url }); } catch (e) { log("tabs.create failed: " + (e && e.message ? e.message : e)); }
    });
    done({ ok: true });
    return false;
  }
  if (message.type === "getBaseUrl") {
    getBaseUrl().then((baseUrl) => done({ baseUrl })).catch(() => done({ baseUrl: DEFAULT_BASE_URL }));
    return true;
  }
  return false;
});

/* ── Commands (keyboard shortcut) — fire-and-forget notification ── */
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "save-page") return;
  const baseUrl = await getBaseUrl();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const r = await saveUrl(tab && tab.url ? tab.url : null, baseUrl);
  try { notify(await describe(r)); } catch (e) {}
  log("command save -> " + JSON.stringify(r));
});

/* ── Context menus (notifications only, no auto-open login) ── */
chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.contextMenus.create({ id: "save-page", title: "Сохранить страницу в Pochitushki", contexts: ["page"] });
    chrome.contextMenus.create({ id: "save-link", title: "Сохранить ссылку в Pochitushki", contexts: ["link"] });
  } catch (e) { log("contextMenus.create failed: " + (e && e.message ? e.message : e)); }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const baseUrl = await getBaseUrl();
  const url = info.menuItemId === "save-link" ? info.linkUrl : info.pageUrl;
  const r = await saveUrl(url, baseUrl);
  try { notify(await describe(r)); } catch (e) {}
  log("context save -> " + JSON.stringify(r));
});

chrome.runtime.onStartup.addListener(() => {});