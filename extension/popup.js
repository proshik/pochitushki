/* Action popup for the Pochitushki extension.
 *
 * Two modes:
 *  - default (opened by the toolbar click): auto-saves the ACTIVE tab immediately,
 *    shows the result in our design (✓ then auto-close; errors stay with buttons);
 *  - ?mode=login: login-only UI (used by the background when a context-menu/command
 *    save hits «no session»).
 */

const $ = (id) => document.getElementById(id);
const loginBtn = $("loginBtn");
const optionsBtn = $("optionsBtn");
const themeBtn = $("themeBtn");
const settingsBtn = $("settingsBtn");
const statusEl = $("status");
const hintEl = $("hint");

let lang = "ru";
let closed = false;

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

function applyLang() {
  loginBtn.textContent = t(lang, "resetLogin");
  optionsBtn.textContent = t(lang, "openSettings");
  settingsBtn.title = t(lang, "settingsTitle");
  currentTheme().then(themeButtonFace);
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

/* ── Default mode: auto-save the active tab ── */
async function autoSave() {
  setStatus("pending", t(lang, "saving"));
  const result = await send({ type: "saveActiveTab" });
  const r = result || { ok: false, status: 0, detail: "no_response" };
  if (r.origin) {
    try { $("originTag").textContent = new URL(r.origin).hostname; }
    catch (e) { $("originTag").textContent = r.origin; }
  }

  if (r.ok) {
    setStatus("ok", t(lang, "savedMsg"));
    loginBtn.hidden = true;
    closed = true;
    closeSoon(3000); // успех — попап закрывается сам
    return;
  }

  const needLogin = r.detail === "not_logged_in" || r.detail === "unauthorized";
  if (needLogin) {
    loginBtn.hidden = false;
    optionsBtn.hidden = false;
    setStatus("err", t(lang, "noSessionMsg"));
    return;
  }

  const friendly = r.detail === "cannot_save" || r.detail === "no_tab"
    ? t(lang, "cannotSave")
    : r.detail === "rate_limited"
      ? t(lang, "rateLimited")
      : t(lang, "networkError");
  setStatus("err", friendly + " (HTTP " + (r.status || 0) + ")");
  optionsBtn.hidden = false;
}

/* ── Login mode: ?mode=login (opened from context-menu/command flows) ── */
async function loginMode() {
  const state = await send({ type: "checkAuth" });
  lang = (state && state.lang) || "ru";
  applyLang();
  if (state && state.baseUrl) {
    try { $("originTag").textContent = new URL(state.baseUrl).hostname; }
    catch (e) { $("originTag").textContent = state.baseUrl; }
  }
  if (state && state.loggedIn) {
    setStatus("ok", t(lang, "sessionActive"));
    loginBtn.hidden = true;
    closed = true;
    closeSoon(1800);
    return;
  }
  loginBtn.hidden = false;
  setStatus("pending", t(lang, "resetOpening"));
  await send({ type: "resetLogin" });
  await send({ type: "openLogin" });
  setStatus("ok", t(lang, "resetDone"));
  loginBtn.hidden = true;
}

loginBtn.addEventListener("click", async () => {
  loginBtn.disabled = true;
  setStatus("pending", t(lang, "resetOpening"));
  await send({ type: "resetLogin" });
  await send({ type: "openLogin" });
  setStatus("ok", t(lang, "resetDone"));
  loginBtn.hidden = true;
});

optionsBtn.addEventListener("click", () => chrome.runtime.openOptionsPage());

settingsBtn.addEventListener("click", () => chrome.runtime.openOptionsPage());

themeBtn.addEventListener("click", cycleTheme);

document.addEventListener("DOMContentLoaded", async () => {
  const mode = new URLSearchParams(location.search).get("mode");
  if (mode === "login") return loginMode();

  const state = await send({ type: "checkAuth" });
  lang = (state && state.lang) || "ru";
  applyLang();
  if (state && state.baseUrl) {
    try { $("originTag").textContent = new URL(state.baseUrl).hostname; }
    catch (e) { $("originTag").textContent = state.baseUrl; }
  }
  if (state && state.loggedIn) await autoSave();
  else {
    loginBtn.hidden = false;
    optionsBtn.hidden = false;
    setStatus("err", t(lang, "noSessionMsg"));
  }
});