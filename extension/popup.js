/* Popup UI for the Pochitushki extension. */

const DEFAULT_BASE_URL = "https://pochitushki.proshik.com";
const SAVE_TIMEOUT_MS = 15000;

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
  statusEl.textContent = "";
  statusEl.className = "status";
  statusEl.hidden = true;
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

async function fillCurrentUrl() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab && tab.url && tab.url.startsWith("http")) urlInput.value = tab.url;
  } catch (e) {
    console.warn("[pochitushki] tab query failed:", e);
  }
}

const FAIL_TEXT = {
  no_url: "Вставьте ссылку.",
  not_logged_in: "Нет входа в Pochitushki. Открываю страницу входа…",
  unauthorized: "Сессия истекла — открывю страницу входа заново.",
  rate_limited: "Слишком много сохранений — подождите.",
  network_error: "Сервер недоступен по адресу из настроек.",
};

async function saveCurrent() {
  const url = urlInput.value.trim();
  if (!url) { setStatus("err", "Вставьте ссылку."); return; }
  if (!/^https?:\/\//i.test(url)) { setStatus("err", "Ссылка должна начинаться с http(s)://."); return; }

  clearStatus();
  const startedAt = Date.now();
  saveBtn.disabled = true;
  const prevText = saveBtn.textContent;
  saveBtn.textContent = "Сохраняю…";

  /* Жёсткий таймаут: если фоновый скрипт не ответил (не перезагружено расширение,
     service worker убит, старый background) — не висим на кнопке навсегда. */
  let settled = false;
  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    saveBtn.disabled = false;
    saveBtn.textContent = prevText;
    setStatus("err", "Нет ответа от фонового скрипта за 15 с: перезагрузите расширение (chrome://extensions → Перезагрузить) и убедитесь, что открыт именно этот popup.");
  }, SAVE_TIMEOUT_MS);

  try {
    const result = await chrome.runtime.sendMessage({ type: "save", url });
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    const ok = result && result.ok;
    let msg = ok ? "Сохранено в «Новое»." : (result && result.detail && FAIL_TEXT[result.detail]) || "Не удалось сохранить.";
    if (!ok && result && result.status) msg += " (HTTP " + result.status + ")";
    setStatus(ok ? "ok" : "err", msg);
  } catch (e) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    saveBtn.disabled = false;
    saveBtn.textContent = prevText;
    const lastErr = chrome.runtime.lastError ? chrome.runtime.lastError.message : "";
    setStatus("err", "Не удалось связаться с фоновым скриптом." + (lastErr ? " (" + lastErr + ")" : "") + " Перезагрузите расширение.");
  } finally {
    if (!settled) return;
    saveBtn.disabled = false;
    saveBtn.textContent = prevText;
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