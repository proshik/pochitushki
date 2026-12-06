/* Pochitushki — Chrome extension background service worker.
 *
 * Click the toolbar icon → the CURRENT page is saved immediately (no popup).
 * If there is no valid session, a small popup window offers to log in; it closes
 * itself once the auth cookie lands.
 *
 * Auth model (mirrors the web app): the app authenticates via an `auth_token`
 * cookie (HttpOnly, Secure, SameSite=Lax) JWT guarded by JwtAuthInterceptor.
 * The extension reads that cookie via the `cookies` API and sends it BOTH as a
 * `Cookie` header and as `X-Auth-Token`: Chromium service-worker cross-origin
 * fetch does not guarantee delivery of a hand-set Cookie header, and the server
 * (v0.5.2+) accepts the header fallback. The extension has no login of its own —
 * it reuses the web session on the app origin (1-day JWT).
 *
 * The server's CsrfOriginFilter trusts extension-scheme origins like same-origin
 * (v0.5.1+). Extension service-worker requests to hosts covered by
 * host_permissions are exempt from CORS in Chromium.
 */

const DEFAULT_BASE_URL = "https://pochitushki.proshik.com";
const COOKIE_NAME = "auth_token";
const API_PATH = "/api/v1/posts";
const OFFER_W = 380;
const OFFER_H = 320;

function normalizeBaseUrl(raw) { return ((raw || "").trim().replace(/\/+$/, "")) || DEFAULT_BASE_URL; }

function log(msg, detail) {
  try { console.log("[pochitushki] " + msg + (detail != null ? " " + String(detail) : "")); } catch (e) {}
}

async function getBaseUrl() {
  try {
    const stored = await chrome.storage.sync.get("baseUrl").catch(() => ({ baseUrl: DEFAULT_BASE_URL }));
    return (stored.baseUrl || "").trim() || DEFAULT_BASE_URL;
  } catch (e) {
    log("storage read failed: " + e.message);
    return DEFAULT_BASE_URL;
  }
}

async function readAuthToken(baseUrl) {
  const origin = normalizeBaseUrl(baseUrl);
  try {
    if (!chrome.cookies || !chrome.cookies.get) { log("cookies API unavailable"); return null; }
    const cookie = await chrome.cookies.get({ url: origin, name: COOKIE_NAME });
    log(cookie ? "cookie found for " + origin : "cookie missing on " + origin);
    return cookie ? cookie.value : null;
  } catch (e) {
    log("cookie read failed: " + (e && e.message ? e.message : e));
    return null;
  }
}

/** Save a url. Returns {ok, status, detail, origin} — never throws. */
async function saveUrl(url, baseUrl) {
  const origin = normalizeBaseUrl(baseUrl);
  const token = await readAuthToken(baseUrl);
  if (!token) {
    log("no cookie for " + origin + " → not_logged_in");
    return { ok: false, status: 0, detail: "not_logged_in", origin };
  }
  log("cookie len=" + token.length + " for " + origin);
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
  not_logged_in: "Нет входа в Pochitushki",
  unauthorized: "Сессия истекла (JWT живёт 1 день)",
  rate_limited: "Слишком много сохранений, подождите",
  network_error: "Нет сети до приложения — проверьте адрес в настройках расширения",
};

async function describe(result) {
  if (result.ok) return { title: "Сохранено в Pochitushki", message: "Ссылка добавлена в «Новое»." };
  const base = normalizeBaseUrl(await getBaseUrl());
  const key = result.detail && STATUS_TEXT[result.detail] ? result.detail : "network_error";
  if (key === "not_logged_in" || key === "unauthorized")
    return { title: "Нет входа в Pochitushki", message: "Куки `auth_token` нет на " + base + " (или она устарела)." };
  if (key === "rate_limited") return { title: "Подождите", message: STATUS_TEXT[key] };
  return { title: "Не удалось сохранить", message: STATUS_TEXT.network_error + " (HTTP " + result.status + ")" };
}

function notify(d) {
  try {
    if (chrome.notifications && chrome.notifications.create)
      chrome.notifications.create("pochitushki-save-" + Date.now(), { type: "basic", iconUrl: "icons/icon-128.png", title: d.title, message: d.message }, () => {});
  } catch (e) { log("notification failed: " + (e && e.message ? e.message : e)); }
}

/* ── Login-offer window (opened when a save hits «no session») ── */
let offerWindowId = null;

async function openLoginOffer() {
  try {
    if (offerWindowId != null) {
      await chrome.windows.update(offerWindowId, { focused: true });
      return;
    }
    const win = await chrome.windows.create({ url: chrome.runtime.getURL("popup.html"), type: "popup", width: OFFER_W, height: OFFER_H });
    offerWindowId = win ? win.id : null;
  } catch (e) {
    log("openLoginOffer failed: " + (e && e.message ? e.message : e));
  }
}

chrome.windows.onRemoved.addListener((windowId) => {
  if (windowId === offerWindowId) offerWindowId = null;
});

/* Закрыть окно входа, как только в хранилище легла свежая auth_token для origin'а. */
chrome.cookies.onChanged.addListener((change) => {
  if (!change.cookie || change.cookie.name !== COOKIE_NAME) return;
  if (change.removed || !change.cookie.value) return;
  getBaseUrl().then((baseUrl) => {
    const host = new URL(normalizeBaseUrl(baseUrl)).hostname;
    const d = (change.cookie.domain || "").replace(/^\./, "");
    if (d === host || d.endsWith("." + host)) {
      log("fresh auth_token detected → closing login offer");
      if (offerWindowId != null) chrome.windows.remove(offerWindowId).catch(() => {}).finally(() => { offerWindowId = null; });
    }
  }).catch(() => {});
});

/* Единый сценарий сохранения для иконки, контекстного меню и шортката. */
async function saveAndReport(url, source) {
  const baseUrl = await getBaseUrl();
  if (!url || !/^https?:\/\//i.test(url)) {
    notify({ title: "Не сохранено", message: "На этой странице ссылку сохранить нельзя (не http/https)." });
    return;
  }
  const result = await saveUrl(url, baseUrl);
  log(source + " save -> " + JSON.stringify(result));
  const needLogin = !result.ok && (result.detail === "not_logged_in" || result.detail === "unauthorized");
  if (needLogin) {
    await openLoginOffer(); // «сразу попап, предлагающий залогиниться»
    return;
  }
  notify(await describe(result));
}

/* Клик по иконке = мгновенно сохранить текущую страницу. */
chrome.action.onClicked.addListener((tab) => {
  saveAndReport(tab && tab.url ? tab.url : null, "action");
});

/* ── Context menus ── */
chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.contextMenus.create({ id: "save-page", title: "Сохранить страницу в Pochitushki", contexts: ["page"] });
    chrome.contextMenus.create({ id: "save-link", title: "Сохранить ссылку в Pochitushki", contexts: ["link"] });
  } catch (e) { log("contextMenus.create failed: " + (e && e.message ? e.message : e)); }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const url = info.menuItemId === "save-link" ? info.linkUrl : info.pageUrl;
  saveAndReport(url, "context");
});

/* ── Keyboard shortcut ── */
chrome.commands.onCommand.addListener((command) => {
  if (command !== "save-page") return;
  chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
    saveAndReport(tab && tab.url ? tab.url : null, "command");
  });
});

/* ── Messages from offer window / options page ── */
function sendSafe(sendResponse, value) {
  try { sendResponse(value); } catch (e) { log("sendResponse failed: " + (e && e.message ? e.message : e)); }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "save") { // на случай внешних вызовов; UI больше не шлёт
    getBaseUrl()
      .then((baseUrl) => saveUrl(message.url, baseUrl))
      .then((r) => sendSafe(sendResponse, r))
      .catch((e) => sendSafe(sendResponse, { ok: false, status: 0, detail: "internal_error:" + (e && e.message ? e.message : e) }));
    return true;
  }
  if (message.type === "checkAuth") {
    getBaseUrl()
      .then(async (baseUrl) => {
        const token = await readAuthToken(baseUrl);
        sendSafe(sendResponse, { loggedIn: !!token, baseUrl: normalizeBaseUrl(baseUrl) });
      })
      .catch(() => sendSafe(sendResponse, { loggedIn: false, baseUrl: DEFAULT_BASE_URL }));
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
    doneSafe(sendResponse, { ok: true });
    return false;
  }
  if (message.type === "getBaseUrl") {
    getBaseUrl().then((baseUrl) => sendSafe(sendResponse, { baseUrl })).catch(() => sendSafe(sendResponse, { baseUrl: DEFAULT_BASE_URL }));
    return true;
  }
  return false;
});

function doneSafe(sendResponse, value) {
  try { sendResponse(value); } catch (e) { log("sendResponse failed: " + (e && e.message ? e.message : e)); }
}

chrome.runtime.onStartup.addListener(() => {});