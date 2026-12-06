/* Pochitushki — Chrome extension background service worker.
 *
 * Auth model (mirrors the web app):
 *   - The app authenticates via a `auth_token` cookie (HttpOnly, Secure, SameSite=Lax)
 *     carrying a JWT. POST /api/v1/posts is guarded by JwtAuthInterceptor, which reads
 *     that cookie.
 *   - A page's own JS cannot read the cookie (HttpOnly), but the extension can via the
 *     `cookies` API. The background script reads it for the configured app origin and
 *     attaches it to the API request as a Cookie header.
 *   - The extension has NO login of its own: it reuses your web session on the app's
 *     origin. If there is no `auth_token` cookie for that origin (never logged in,
 *     logged in on a different origin like .ru instead of .com, expired 1-day JWT,
 *     different Chrome profile), save fails with not_logged_in.
 *
 * CsrfOriginFilter on the server trusts extension-scheme origins (chrome-extension://,
 * moz-extension://, …) like same-origin — a web page cannot forge that header. The app
 * must be deployed with the exemption (v0.5.1+); otherwise this client gets 403.
 *
 * Cross-origin requests from an extension service-worker to a host covered by
 * host_permissions are exempt from CORS in Chromium, so no server-side CORS change is
 * needed. credentials:"omit" + a manual Cookie header keeps the request from depending
 * on the browser attaching the cookie itself (the cookie is SameSite=Lax/Secure).
 */

const DEFAULT_BASE_URL = "https://pochitushki.proshik.com";
const COOKIE_NAME = "auth_token";
const API_PATH = "/api/v1/posts";

async function getBaseUrl() {
  const stored = await chrome.storage.sync.get("baseUrl").catch(() => ({ baseUrl: DEFAULT_BASE_URL }));
  return (stored.baseUrl || "").trim() || DEFAULT_BASE_URL;
}

function normalizeBaseUrl(raw) {
  const url = (raw || "").trim().replace(/\/+$/, "");
  return url || DEFAULT_BASE_URL;
}

function log(msg, detail) {
  console.log("[pochitushki] " + msg + (detail != null ? " " + String(detail) : ""));
}

/** Read the auth cookie for the app origin. HttpOnly is readable via the cookies API. */
async function readAuthToken(baseUrl) {
  const origin = normalizeBaseUrl(baseUrl);
  try {
    if (!chrome.cookies || !chrome.cookies.get) {
      log("cookies API unavailable (permissions?)");
      return null;
    }
    const cookie = await chrome.cookies.get({ url: origin, name: COOKIE_NAME });
    log(cookie ? "cookie found for " + origin : "cookie missing on " + origin);
    return cookie ? cookie.value : null;
  } catch (e) {
    log("cookie read failed: " + (e && e.message ? e.message : e));
    return null;
  }
}

/** Save a url. Returns {ok, status, detail} — never throws. */
async function saveUrl(url, baseUrl) {
  const token = await readAuthToken(baseUrl);
  if (!token) return { ok: false, status: 0, detail: "not_logged_in" };

  const endpoint = normalizeBaseUrl(baseUrl) + API_PATH;
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: COOKIE_NAME + "=" + token,
      },
      body: "url=" + encodeURIComponent(url) + "&view=list",
      credentials: "omit",
    });
  } catch (e) {
    log("network error: " + (e && e.message ? e.message : e));
    return { ok: false, status: 0, detail: "network:" + (e && e.message ? e.message : String(e)) };
  }

  if (response.ok) return { ok: true, status: response.status, detail: "saved" };
  if (response.status === 401 || response.status === 403) {
    return { ok: false, status: response.status, detail: "unauthorized" };
  }
  if (response.status === 429) return { ok: false, status: response.status, detail: "rate_limited" };
  return { ok: false, status: response.status, detail: "http:" + response.status };
}

const STATUS_TEXT = {
  saved: "Сохранено",
  not_logged_in: "Нет входа в Pochitushki на этом origin",
  unauthorized: "Сессия истекла (JWT живёт 1 день) — войдите заново",
  rate_limited: "Слишком много сохранений, подождите",
  network_error: "Нет сети до приложения — проверьте адрес в настройках",
};

function describe(result) {
  if (result.ok) return { title: "Сохранено в Pochitushki", message: "Ссылка добавлена в «Новое»." };
  const key = result.detail && STATUS_TEXT[result.detail] ? result.detail : "network_error";
  if (key === "not_logged_in" || key === "unauthorized") {
    return { title: "Нет входа в Pochitushki", message: "Куки `auth_token` нет на " + normalizeBaseUrl(await getBaseUrl()) + ". Откройте вход кнопкой в попапе." };
  }
  if (key === "rate_limited") return { title: "Подождите", message: STATUS_TEXT[key] };
  return { title: "Не удалось сохранить", message: STATUS_TEXT.network_error };
}

async function handleSave(url, baseUrl, notifyId) {
  if (!url) return { ok: false, status: 0, detail: "no_url" };
  const result = await saveUrl(url, baseUrl);
  const d = await describe(result);
  try {
    if (chrome.notifications && chrome.notifications.create) {
      await new Promise((res) => chrome.notifications.create(
        notifyId || "pochitushki-save-" + Date.now(),
        { type: "basic", iconUrl: "icons/icon.svg", title: d.title, message: d.message },
        res
      )).catch(() => {});
    }
  } catch (e) {
    log("notification failed: " + (e && e.message ? e.message : e));
  }
  /* Не открываем /login автоматически — это была «новая вкладка» из попапа. Popup сам покажет кнопку. */
  return result;
}

function sendSafe(sendResponse, value) {
  try { sendResponse(value); } catch (e) { log("sendResponse failed: " + (e && e.message ? e.message : e)); }
}

/* ── Message from popup ── */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "save") {
    getBaseUrl()
      .then((baseUrl) => handleSave(message.url, baseUrl, "pochitushki-popup"))
      .then((r) => sendSafe(sendResponse, r))
      .catch((e) => {
        log("save handler crashed: " + (e && e.message ? e.message : e));
        sendSafe(sendResponse, { ok: false, status: 0, detail: "internal_error:" + (e && e.message ? e.message : String(e)) });
      });
    return true; // async response
  }
  if (message.type === "openLogin") {
    getBaseUrl().then((baseUrl) => {
      const url = normalizeBaseUrl(baseUrl) + "/login";
      log("opening login (explicit, user action): " + url);
      if (chrome.tabs && chrome.tabs.create) chrome.tabs.create({ url }).catch((e) => log("tabs.create failed: " + e.message));
    });
    sendSafe(sendResponse, { ok: true });
    return false;
  }
  if (message.type === "getBaseUrl") {
    getBaseUrl().then((baseUrl) => sendSafe(sendResponse, { baseUrl })).catch(() => sendSafe(sendResponse, { baseUrl: DEFAULT_BASE_URL }));
    return true;
  }
  return false;
});

/* ── Commands (keyboard shortcut) ── */
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "save-page") return;
  const baseUrl = await getBaseUrl();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const url = tab && tab.url ? tab.url : null;
  const r = await handleSave(url, baseUrl, "pochitushki-command");
  log("command save -> " + JSON.stringify(r));
});

/* ── Context menus (notifications only — no auto-open login) ── */
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "save-page", title: "Сохранить страницу в Pochitushki", contexts: ["page"] });
  chrome.contextMenus.create({ id: "save-link", title: "Сохранить ссылку в Pochitushki", contexts: ["link"] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const baseUrl = await getBaseUrl();
  const url = info.menuItemId === "save-link" ? info.linkUrl : info.pageUrl;
  const r = await handleSave(url, baseUrl, "pochitushki-context");
  log("context save -> " + JSON.stringify(r));
});

/* Keep the service worker alive for the async cookie + fetch flow. */
chrome.runtime.onStartup.addListener(() => {});