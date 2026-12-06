/* Popup UI for the Pochitushki extension. */

const DEFAULT_BASE_URL = "https://pochitushki.proshik.com";
const SAVE_TIMEOUT_MS = 15000;

const $ = (id) => document.getElementById(id);
const urlInput = $("url");
const baseUrlInput = $("baseUrl");
const saveBtn = $("save");
const loginBtn = $("loginBtn");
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
  const stored = await chrome.storage.sync.get("baseUrl").catch(() => ({ baseUrl: DEFAULT_BASE_URL }));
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
  not_logged_in: "Нет входа в Pochitushki на этом origin (куки `auth_token` на " + DEFAULT_BASE_URL + " нет). Войдите кнопкой ниже.",
  unauthorized: "Сессия истекла (JWT живёт 1 день) — устаревшая кука осталась. Нажми «Сбросить сессию и войти…» — она удалит её и откроет вход.",
  rate_limited: "Слишком много сохранений — подождите.",
  network_error: "Сервер недоступен по адресу из настроек.",
};

function resultMessage(result) {
  if (result && result.ok) return "Сохранено в «Новое».";
  if (result && result.detail && FAIL_TEXT[result.detail]) return FAIL_TEXT[result.detail];
  if (result && result.status) return "Не удалось сохранить (HTTP " + result.status + ").";
  return "Не удалось сохранить.";
}

async function openLogin() {
  try {
    /* Сначала вычистить устаревшие auth_token-куки этого origin'а, затем открыть /login. */
    const reset = await chrome.runtime.sendMessage({ type: "resetLogin" });
    console.log("[pochitushki] resetLogin -> " + JSON.stringify(reset));
    await chrome.runtime.sendMessage({ type: "openLogin" });
    setStatus("ok", "Сбросил сессию, открываю страницу входа…");
    setTimeout(() => clearStatus(), 2500);
  } catch (e) {
    setStatus("err", "Не удалось открыть страницу входа: " + (e && e.message ? e.message : e));
  }
}

async function saveCurrent() {
  const url = urlInput.value.trim();
  if (!url) { setStatus("err", "Вставьте ссылку."); return; }
  if (!/^https?:\/\//i.test(url)) { setStatus("err", "Ссылка должна начинаться с http(s)://."); return; }

  clearStatus();
  saveBtn.disabled = true;
  loginBtn.hidden = true;
  const prevText = saveBtn.textContent;
  saveBtn.textContent = "Сохраняю…";

  let settled = false;
  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    saveBtn.disabled = false;
    saveBtn.textContent = prevText;
    setStatus("err", "Нет ответа от фонового скрипта за 15 с: перезагрузите расширение (chrome://extensions → Перезагрузить).");
  }, SAVE_TIMEOUT_MS);

  try {
    const result = await chrome.runtime.sendMessage({ type: "save", url });
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    const needLogin = result && !result.ok && (result.detail === "not_logged_in" || result.detail === "unauthorized");
    if (loginBtn) loginBtn.hidden = !needLogin;
    if (result && result.ok) { setStatus("ok", "Сохранено в «Новое»."); }
    else {
      const r = result || { ok: false, status: 0, detail: "no_response" };
      setStatus("err", "Не удалось: " + JSON.stringify(r) + (r.origin ? " @ " + r.origin : ""));
    }
  } catch (e) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    const lastErr = chrome.runtime.lastError ? chrome.runtime.lastError.message : "";
    setStatus("err", "Не удалось связаться с фоновым скриптом." + (lastErr ? " (" + lastErr + ")" : "") + " Перезагрузите расширение (chrome://extensions → Перезагрузить).");
  } finally {
    if (!settled) return;
    saveBtn.disabled = false;
    saveBtn.textContent = prevText;
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  await loadSettings();
  await fillCurrentUrl();
  try { document.getElementById('origin').textContent = 'Сервер: ' + baseUrl; } catch (e) {}

  saveBtn.addEventListener("click", saveCurrent);
  if (loginBtn) loginBtn.addEventListener("click", () => { openLogin(); setStatus("ok", "Открываю страницу входа…"); loginBtn.hidden = true; });
  urlInput.addEventListener("keydown", (e) => { if (e.key === "Enter") saveCurrent(); });
  saveSettingsBtn.addEventListener("click", persistSettings);
});