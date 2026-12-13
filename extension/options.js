/* Options page for the Pochitushki extension: app origin, theme, re-login.
   Language: profile (ru/en). */

const DEFAULT_BASE_URL = "https://pochitushki.proshik.com";
const $ = (id) => document.getElementById(id);

async function send(msg) {
  try { return await chrome.runtime.sendMessage(msg); } catch (e) { return null; }
}

const baseUrlInput = $("baseUrl");
const saveBtn = $("saveSettings");
const loginBtn = $("loginBtn");
const statusEl = $("status");

function setStatus(kind, text) {
  statusEl.textContent = text;
  statusEl.className = "status " + (kind || "");
  statusEl.hidden = !text;
}

async function applyLang(lang) {
  $("addressLabel").textContent = t(lang, "addressLabel");
  saveBtn.textContent = t(lang, "saveSettings");
  loginBtn.textContent = t(lang, "resetLogin");
  $("themeLabel").textContent = t(lang, "themeLabel");
  const names = { system: t(lang, "themeSystem"), light: t(lang, "themeLight"), dark: t(lang, "themeDark") };
  document.querySelectorAll("#themeGroup .seg").forEach((b) => {
    b.textContent = names[b.dataset.theme] || b.dataset.theme;
  });
  $("hintOptions").textContent = t(lang, "hintOptions");
}

async function load() {
  try {
    const stored = await chrome.storage.sync.get("baseUrl").catch(() => ({ baseUrl: DEFAULT_BASE_URL }));
    baseUrlInput.value = (stored.baseUrl || "").trim() || DEFAULT_BASE_URL;
  } catch (e) {
    baseUrlInput.value = DEFAULT_BASE_URL;
  }
}

async function persist() {
  const lang = await uiLang();
  const value = baseUrlInput.value.trim() || DEFAULT_BASE_URL;
  await chrome.storage.sync.set({ baseUrl: value });
  /* Доступ к (новому) origin'у запрашиваем сразу — клик по кнопке даёт жест. */
  let permNote = "";
  try {
    const pattern = new URL(value).origin + "/*";
    const granted = await chrome.permissions.request({ origins: [pattern] });
    permNote = granted ? " · " + t(lang, "permGranted") : " · " + t(lang, "permDenied");
  } catch (e) {
    permNote = " · " + t(lang, "permDenied");
  }
  const ok = permNote.includes(t(lang, "permGranted"));
  setStatus(ok ? "ok" : "err", t(lang, "settingsSaved") + permNote);
  setTimeout(() => { statusEl.hidden = true; }, 3000);
}

/* Тема: system | light | dark — применяется мгновенно (data-theme на <html>). */
async function applyThemeButtons() {
  const { theme } = await chrome.storage.local.get("theme").catch(() => ({ theme: "system" }));
  const current = theme || "system";
  document.querySelectorAll("#themeGroup .seg").forEach((b) => {
    b.classList.toggle("active", b.dataset.theme === current);
  });
  if (current === "light" || current === "dark") {
    document.documentElement.dataset.theme = current;
  } else {
    delete document.documentElement.dataset.theme;
  }
}

document.querySelectorAll("#themeGroup .seg").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const theme = btn.dataset.theme;
    await chrome.storage.local.set({ theme });
    await applyThemeButtons();
  });
});

loginBtn.addEventListener("click", async () => {
  const lang = await uiLang();
  loginBtn.disabled = true;
  setStatus("pending", t(lang, "resetOpening"));
  let reset = await send({ type: "resetLogin" });
  if (reset && reset.detail === "no_permission") {
    try {
      const pattern = new URL(baseUrlInput.value.trim() || DEFAULT_BASE_URL).origin + "/*";
      await chrome.permissions.request({ origins: [pattern] });
      reset = await send({ type: "resetLogin" });
    } catch (e) { /* жест уже есть */ }
  }
  await send({ type: "openLogin" });
  setStatus("ok", t(lang, "resetDone"));
  loginBtn.hidden = true;
  loginBtn.disabled = false;
});

saveBtn.addEventListener("click", persist);

document.addEventListener("DOMContentLoaded", async () => {
  await load();
  await applyThemeButtons();
  /* Подтянуть язык из профиля (GET /api/v1/profile/settings) и применить. */
  try {
    const res = await chrome.runtime.sendMessage({ type: "refreshProfile" });
    const lang = res && res.lang === "en" ? "en" : (res && res.lang === "ru" ? "ru" : await uiLang());
    await applyLang(lang);
  } catch (e) {
    await applyLang(await uiLang());
  }
});