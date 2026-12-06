/* Popup UI for the Pochitushki extension. */

const DEFAULT_BASE_URL = "http://localhost:8080";

const $ = (id) => document.getElementById(id);
const urlInput = $("url");
const baseUrlInput = $("baseUrl");
const saveBtn = $("save");
const saveSettingsBtn = $("saveSettings");
const statusEl = $("status");

let baseUrl = DEFAULT_BASE_URL;

function setStatus(kind, text) {
  statusEl.textContent = text;
  statusEl.className = "status " + (kind || "");
  statusEl.hidden = !text;
}

function clearStatus() {
  statusEl.hidden = true;
  statusEl.textContent = "";
}

async function loadSettings() {
  const stored = await chrome.storage.sync.get("baseUrl");
  baseUrl = (stored.baseUrl || "").trim() || DEFAULT_BASE_URL;
  baseUrlInput.value = baseUrl;
}

async function persistSettings() {
  const value = baseUrlInput.value.trim() || DEFAULT_BASE_URL;
  await chrome.storage.sync.set({ baseUrl: value });
  baseUrl = value;
  setStatus("ok", "Настройки сохранены.");
  setTimeout(() => clearStatus(), 1600);
}

/* Fill the URL box with the current tab's URL. */
async function fillCurrentUrl() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab && tab.url && tab.url.startsWith("http")) {
      urlInput.value = tab.url;
    }
  } catch (e) {
    console.warn("[pochitushki] tab query failed:", e);
  }
}

/* Ask the background script to save. It owns cookies/host permissions. */
async function saveCurrent() {
  const url = urlInput.value.trim();
  if (!url) {
    setStatus("err", "Вставьте ссылку.");
    return;
  }
  if (!/^https?:\/\//i.test(url)) {
    setStatus("err", "Ссылка должна начинаться с http(s)://.");
    return;
  }
  clearStatus();
  saveBtn.disabled = true;
  saveBtn.textContent = "Сохраняю…";
  try {
    const result = await chrome.runtime.sendMessage({ type: "save", url });
    const ok = result && result.ok;
    setStatus(ok ? "ok" : "err", ok ? "Сохранено в «Новое»." : "Не удалось сохранить.");
    if (!ok && result && (result.detail === "not_logged_in" || result.detail === "unauthorized")) {
      /* Background already opened the login page; nothing to do here. */
    }
  } catch (e) {
    setStatus("err", "Не удалось связаться с фоновым скриптом.");
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Сохранить в «Новое»";
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  await loadSettings();
  await fillCurrentUrl();

  saveBtn.addEventListener("click", saveCurrent);
  urlInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveCurrent();
  });
  saveSettingsBtn.addEventListener("click", persistSettings);
});