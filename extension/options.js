/* Options page for the Pochitushki extension: app origin + re-login. Language: profile. */

const DEFAULT_BASE_URL = "https://pochitushki.proshik.com";
const $ = (id) => document.getElementById(id);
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
  setStatus("ok", t(lang, "settingsSaved"));
  setTimeout(() => { statusEl.hidden = true; }, 1800);
}

loginBtn.addEventListener("click", async () => {
  const lang = await uiLang();
  loginBtn.disabled = true;
  setStatus("pending", t(lang, "resetOpening"));
  try {
    await chrome.runtime.sendMessage({ type: "resetLogin" });
    await chrome.runtime.sendMessage({ type: "openLogin" });
    setStatus("ok", t(lang, "resetDone"));
  } catch (e) {
    setStatus("err", t(lang, "failed") + (e && e.message ? e.message : e));
  } finally {
    loginBtn.disabled = false;
  }
});

saveBtn.addEventListener("click", persist);

document.addEventListener("DOMContentLoaded", async () => {
  await load();
  /* Подтянуть язык из профиля (GET /api/v1/profile/settings) и применить. */
  try {
    const res = await chrome.runtime.sendMessage({ type: "refreshProfile" });
    const lang = res && res.lang === "en" ? "en" : (res && res.lang === "ru" ? "ru" : await uiLang());
    await applyLang(lang);
  } catch (e) {
    await applyLang(await uiLang());
  }
});