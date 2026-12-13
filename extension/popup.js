/* Action popup for the Pochitushki extension.
 *
 * Two modes:
 *  - default (opened by the toolbar click): auto-saves the ACTIVE tab immediately,
 *    shows the result in our design (✓ then auto-close; errors stay with buttons);
 *  - ?mode=login: login-only UI (used by the background when a context-menu/command
 *    save hits «no session»).
 *
 * The app origin is protected by optional_host_permissions: the popup asks the user
 * to grant access to the configured domain on first use (permissions.request needs
 * a user gesture, so the click on the button is the moment we ask).
 */

const $ = (id) => document.getElementById(id);
const loginBtn = $("loginBtn");
const grantBtn = $("grantBtn");
const optionsBtn = $("optionsBtn");
const themeBtn = $("themeBtn");
const settingsBtn = $("settingsBtn");
const statusEl = $("status");
const hintEl = $("hint");

let lang = "ru";
let closed = false;
let origin = "";
let loggedIn = false;

const THEME_ORDER = ["system", "light", "dark"];

async function currentTheme() {
  const { theme } = await chrome.storage.local.get("theme").catch(() => ({ theme: "system" }));
  return theme || "system";
}

function applyThemeAttr(theme) {
  if (theme === "light" || theme === "dark") {
    document.documentElement.dataset.theme = theme;
  } else {
    delete document.documentElement.dataset.theme;
  }
}

function themeButtonFace(theme) {
  const icons = { system: "💻", light: "☀️", dark: "🌙" };
  const names = { system: t(lang, "themeSystem"), light: t(lang, "themeLight"), dark: t(lang, "themeDark") };
  themeBtn.textContent = icons[theme] || "💻";
  themeBtn.title = t(lang, "themeLabel") + ": " + (names[theme] || theme);
}

async function cycleTheme() {
  const current = await currentTheme();
  const next = THEME_ORDER[(THEME_ORDER.indexOf(current) + 1) % THEME_ORDER.length];
  await chrome.storage.local.set({ theme: next });
  applyThemeAttr(next);
  themeButtonFace(next);
}

function setStatus(kind, text) {
  statusEl.textContent = text;
  statusEl.className = "status " + (kind || "");
  statusEl.hidden = !text;
}

function show(el, on) { el.hidden = !on; }

function applyLang() {
  loginBtn.textContent = t(lang, "resetLogin");
  grantBtn.textContent = t(lang, "grantAccess");
  optionsBtn.textContent = t(lang, "openSettings");
  settingsBtn.title = t(lang, "settingsTitle");
  hintEl.textContent = t(lang, "hintPopup");
  currentTheme().then(themeButtonFace);
}

function originDisplay(url) {
  try { return new URL(url).hostname; } catch (e) { return url; }
}

function closeSoon(ms) {
  setTimeout(() => {
    if (!closed) window.close();
  }, ms);
}

async function send(msg) {
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch (e) {
    return { ok: false, status: 0, detail: "no_background" };
  }
}

/* Запрос доступа к origin'у — только из UI-контекста по жесту пользователя. */
async function grantAccess() {
  let pattern;
  try { pattern = new URL(origin).origin + "/*"; } catch (e) { return false; }
  try {
    if (!chrome.permissions || !chrome.permissions.request) { setStatus("err", t(lang, "permDenied")); return false; }
    return await chrome.permissions.request({ origins: [pattern] });
  } catch (e) {
    setStatus("err", t(lang, "permDenied"));
    return false;
  }
}

/* ── Default mode: auto-save the active tab ── */
async function autoSave() {
  setStatus("pending", t(lang, "saving"));
  const result = await send({ type: "saveActiveTab" });
  const r = result || { ok: false, status: 0, detail: "no_response" };
  if (r.origin) $("originTag").textContent = originDisplay(r.origin);

  if (r.detail === "no_permission") {
    show(grantBtn, true);
    setStatus("err", t(lang, "noPermissionHint"));
    return;
  }

  if (r.ok) {
    setStatus(
      "ok",
      "✓ " + (r.alreadySaved ? t(lang, "alreadySavedMsg") : t(lang, "savedMsg"))
    );
    show(loginBtn, false);
    show(optionsBtn, false);
    closed = true;
    closeSoon(3000); // успех — попап закрывается сам
    return;
  }

  const needLogin = r.detail === "not_logged_in" || r.detail === "unauthorized";
  if (needLogin) {
    show(loginBtn, true);
    show(optionsBtn, true);
    setStatus("err", t(lang, "noSessionMsg"));
    return;
  }

  const friendly = (r.detail === "cannot_save" || r.detail === "no_tab")
    ? t(lang, "cannotSave")
    : r.detail === "rate_limited"
      ? t(lang, "rateLimited")
      : t(lang, "networkError");
  setStatus("err", friendly + " (HTTP " + (r.status || 0) + ")");
  show(optionsBtn, true);
}

/* ── Login mode: ?mode=login (opened from context-menu/command flows) ── */
async function loginMode() {
  const state = await send({ type: "checkAuth" });
  lang = (state && state.lang) || "ru";
  applyLang();
  origin = (state && state.baseUrl) || origin;
  $("originTag").textContent = originDisplay(origin);
  loggedIn = !!(state && state.loggedIn);
  if (!(state && state.permission)) {
    show(grantBtn, true);
    setStatus("err", t(lang, "noPermissionHint"));
    return;
  }
  if (loggedIn) {
    setStatus("ok", t(lang, "sessionActive"));
    show(loginBtn, false);
    closed = true;
    closeSoon(1800);
    return;
  }
  await startLogin();
}

async function startLogin() {
  setStatus("pending", t(lang, "resetOpening"));
  const reset = await send({ type: "resetLogin" });
  if (reset && reset.detail === "no_permission") {
    const granted = await grantAccess();
    if (!granted) return;
    return startLogin();
  }
  await send({ type: "openLogin" });
  setStatus("ok", t(lang, "resetDone"));
  show(loginBtn, false);
}

grantBtn.addEventListener("click", async () => {
  grantBtn.disabled = true;
  setStatus("pending", t(lang, "grantOpening"));
  const granted = await grantAccess();
  grantBtn.disabled = false;
  if (!granted) return;
  show(grantBtn, false);
  if (closed) return;
  if (loggedIn) await autoSave();
  else await startLogin();
});

optionsBtn.addEventListener("click", () => chrome.runtime.openOptionsPage());

themeBtn.addEventListener("click", cycleTheme);

document.addEventListener("DOMContentLoaded", async () => {
  const mode = new URLSearchParams(location.search).get("mode");
  const state = await send({ type: "checkAuth" });
  lang = (state && state.lang) || "ru";
  applyLang();
  origin = (state && state.baseUrl) || origin;
  $("originTag").textContent = originDisplay(origin);
  loggedIn = !!(state && state.loggedIn);

  if (mode === "login") return loginMode();

  if (!(state && state.permission)) {
    show(grantBtn, true);
    setStatus("err", t(lang, "noPermissionHint"));
    return;
  }
  if (!loggedIn) {
    show(loginBtn, true);
    setStatus("err", t(lang, "noSessionMsg"));
    return;
  }
  await autoSave();
});