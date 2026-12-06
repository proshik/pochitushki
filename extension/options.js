/* Options page for the Pochitushki extension: app origin + re-login. */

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

async function load() {
  try {
    const stored = await chrome.storage.sync.get("baseUrl").catch(() => ({ baseUrl: DEFAULT_BASE_URL }));
    baseUrlInput.value = (stored.baseUrl || "").trim() || DEFAULT_BASE_URL;
  } catch (e) {
    baseUrlInput.value = DEFAULT_BASE_URL;
  }
}

async function persist() {
  const value = baseUrlInput.value.trim() || DEFAULT_BASE_URL;
  await chrome.storage.sync.set({ baseUrl: value });
  setStatus("ok", "Настройки сохранены.");
  setTimeout(() => { statusEl.hidden = true; }, 1800);
}

loginBtn.addEventListener("click", async () => {
  loginBtn.disabled = true;
  setStatus("pending", "Сбрасываю сессию и открываю вход…");
  try {
    await chrome.runtime.sendMessage({ type: "resetLogin" });
    await chrome.runtime.sendMessage({ type: "openLogin" });
    setStatus("ok", "Открыл страницу входа — войди через Telegram во вкладке.");
  } catch (e) {
    setStatus("err", "Не получилось: " + (e && e.message ? e.message : e));
  } finally {
    loginBtn.disabled = false;
  }
});

saveBtn.addEventListener("click", persist);
document.addEventListener("DOMContentLoaded", load);