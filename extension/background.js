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
 * Cross-origin requests from an extension page/service-worker to a host covered by
 * host_permissions are exempt from CORS in Chromium, so no server-side CORS change is
 * needed. credentials:"omit" + a manual Cookie header keeps the request from depending
 * on the browser attaching the cookie itself (the cookie is SameSite=Lax/Secure).
 */

const DEFAULT_BASE_URL = "http://localhost:8080";
const COOKIE_NAME = "auth_token";
const API_PATH = "/api/v1/posts";

async function getBaseUrl() {
  const stored = await chrome.storage.sync.get("baseUrl");
  return (stored.baseUrl || "").trim() || DEFAULT_BASE_URL;
}

function normalizeBaseUrl(raw) {
  const url = raw.trim().replace(/\/+$/, "");
  return url || DEFAULT_BASE_URL;
}

/** Read the auth cookie for the app origin. HttpOnly is readable via the cookies API. */
async function readAuthToken(baseUrl) {
  const origin = baseUrl;
  try {
    const cookie = await chrome.cookies.get({ url: origin, name: COOKIE_NAME });
    return cookie ? cookie.value : null;
  } catch (e) {
    console.warn("[pochitushki] cookie read failed:", e);
    return null;
  }
}

function openLoginPage(baseUrl) {
  chrome.tabs.create({ url: normalizeBaseUrl(baseUrl) + "/login" });
}

/** Save a url. Returns {ok, status, detail} — never throws. */
async function saveUrl(url, baseUrl) {
  const token = await readAuthToken(baseUrl);
  if (!token) {
    return { ok: false, status: 0, detail: "not_logged_in" };
  }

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
    // Network error / extension host permission missing / server down.
    return { ok: false, status: 0, detail: "network:" + e.message };
  }

  if (response.ok) {
    return { ok: true, status: response.status, detail: "saved" };
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, status: response.status, detail: "unauthorized" };
  }
  if (response.status === 429) {
    return { ok: false, status: response.status, detail: "rate_limited" };
  }
  return { ok: false, status: response.status, detail: "http:" + response.status };
}

const STATUS_TEXT = {
  saved: "Сохранено",
  not_logged_in: "Нет входа в Pochitushki",
  unauthorized: "Сессия истекла — войдите заново",
  rate_limited: "Слишком много сохранений, подождите",
};

function describe(result) {
  if (result.ok) return { title: "Сохранено в Pochitushki", message: "Ссылка добавлена в «Новое»." };
  const key = result.detail && STATUS_TEXT[result.detail] ? result.detail : "network:error";
  if (key === "not_logged_in" || key === "unauthorized") {
    return { title: "Войдите в Pochitushki", message: STATUS_TEXT[key] };
  }
  if (key === "rate_limited") return { title: "Подождите", message: STATUS_TEXT[key] };
  return { title: "Не удалось сохранить", message: "Сервер недоступен или отказал." };
}

async function handleSave(url, baseUrl, notifyId) {
  if (!url) return;
  const result = await saveUrl(url, baseUrl);
  const d = describe(result);
  chrome.notifications.create(
    notifyId || "pochitushki-save-" + Date.now(),
    {
      type: "basic",
      iconUrl: "icons/icon.svg",
      title: d.title,
      message: d.message,
    },
    () => {}
  );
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
  await handleSave(url, baseUrl, "pochitushki-command");
});

/* ── Context menus ── */
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "save-page",
    title: "Сохранить страницу в Pochitushki",
    contexts: ["page"],
  });
  chrome.contextMenus.create({
    id: "save-link",
    title: "Сохранить ссылку в Pochitushki",
    contexts: ["link"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const baseUrl = await getBaseUrl();
  const url = info.menuItemId === "save-link" ? info.linkUrl : info.pageUrl;
  await handleSave(url, baseUrl, "pochitushki-context");
});

/* ── Message from popup ── */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "save") {
    getBaseUrl()
      .then((baseUrl) => handleSave(message.url, baseUrl, "pochitushki-popup"))
      .then(sendResponse);
    return true; // async response
  }
  if (message.type === "getBaseUrl") {
    getBaseUrl().then((baseUrl) => sendResponse({ baseUrl }));
    return true;
  }
});

/* Keep the service worker alive for the async cookie + fetch flow. */
chrome.runtime.onStartup.addListener(() => {});