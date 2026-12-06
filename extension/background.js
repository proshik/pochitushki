/* Pochitushki — Chrome extension background service worker.
 *
 * Auth model (mirrors the web app):
 *   - The app authenticates via a `auth_token` cookie (HttpOnly, Secure, SameSite=Lax)
 *     carrying a JWT. POST /api/v1/posts is guarded by JwtAuthInterceptor, which reads
 *     that cookie.
 *   - A page's own JS cannot read the cookie (HttpOnly), but the extension can via the
 *     `cookies` API. The background script reads it for the configured app origin and
 *     attaches it to the API request as a Cookie header.
 *
 * CsrfOriginFilter on the server trusts extension-scheme origins (chrome-extension://,
 * moz-extension://, …) like same-origin — a web page cannot forge that header. The app
 * must be deployed with the exemption; otherwise this client gets 403.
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
  const stored = await chrome.storage.sync.get("baseUrl");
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
    const cookie = await chrome.cookies.get({ url: origin, name: COOKIE_NAME });
    log(cookie ? "cookie found" : "cookie missing (user is not logged in on " + origin + ")", "");
    return cookie ? cookie.value : null;
  } catch (e) {
    log("cookie read failed: " + e.message);
    return null;
  }
}

function openLoginPage(baseUrl) {
  const url = normalizeBaseUrl(baseUrl) + "/login";
  log("opening login: " + url);
  chrome.tabs.create({ url }).catch((e) => log("tabs.create failed: " + e.message));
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
    log("network error: " + e.message);
    return { ok: false, status: 0, detail: "network:" + e.message };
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
  not_logged_in: "Нет входа в Pochitushki — войдите на https://pochitushki.proshik.com/login",
  unauthorized: "Сессия истекла — войдите заново",
  rate_limited: "Слишком много сохранений, подождите",
  network_error: "Нет сети до приложения (проверьте адрес в настройках)",
};

function describe(result) {
  if (result.ok) return { title: "Сохранено в Pochitushki", message: "Ссылка добавлена в «Новое»." };
  const key = result.detail && STATUS_TEXT[result.detail] ? result.detail : "network_error";
  if (key === "not_logged_in" || key === "unauthorized")
    return { title: "Войдите в Pochitushki", message: STATUS_TEXT[key] };
  if (key === "rate_limited") return { title: "Подождите", message: STATUS_TEXT[key] };
  return { title: "Не удалось сохранить", message: STATUS_TEXT.network_error };
}

async function handleSave(url, baseUrl, notifyId) {
  if (!url) return { ok: false, status: 0, detail: "no_url" };
  const result = await saveUrl(url, baseUrl);
  const d = describe(result);
  try {
    await chrome.notifications.create(
      notifyId || "pochitushki-save-" + Date.now(),
      { type: "basic", iconUrl: "icons/icon.svg", title: d.title, message: d.message },
      () => {}
    );
  } catch (e) {
    log("notification failed: " + e.message);
  }
  if (!result.ok && (result.detail === "not_logged_in" || result.detail === "unauthorized")) {
    openLoginPage(baseUrl);
  }
  return result;
}

/* ── Commands (keyboard shortcut) ── */
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "save-page") return;
  const baseUrl = await getBaseUrl();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const url = tab && tab.url ? tab.url : null;
  const r = await handleSave(url, baseUrl, "pochitushki-command");
  log("command save -> " + JSON.stringify(r));
});

/* ── Context menus ── */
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

/* ── Message from popup ── */
function sendSafe(sendResponse, value) {
  try { sendResponse(value); } catch (e) { log("sendResponse failed: " + e.message); }
}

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
  if (message.type === "getBaseUrl") {
    getBaseUrl()
      .then((baseUrl) => sendSafe(sendResponse, { baseUrl }))
      .catch((e) => { log("getBaseUrl crashed: " + e.message); sendSafe(sendResponse, { baseUrl: DEFAULT_BASE_URL }); });
    return true;
  }
  return false;
});