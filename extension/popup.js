/* Login-offer window for the Pochitushki extension: shown when a save is attempted
   without a valid session. Options page lives in options.html. */

const $ = (id) => document.getElementById(id);
const loginBtn = $("loginBtn");
const optionsBtn = $("optionsBtn");
const statusEl = $("status");

function setStatus(kind, text) {
  statusEl.textContent = text;
  statusEl.className = "status " + (kind || "");
  statusEl.hidden = !text;
}

async function refreshState() {
  let state = { loggedIn: false, baseUrl: "" };
  try {
    state = await chrome.runtime.sendMessage({ type: "checkAuth" });
  } catch (e) {
    setStatus("err", "Нет связи с фоновым скриптом — перезагрузите расширение.");
    return;
  }
  if (state && state.baseUrl) $("originTag").textContent = state.baseUrl;
  if (state && state.loggedIn) {
    setStatus("ok", "Сессия активна — это окно можно закрыть.");
    loginBtn.hidden = true;
  } else {
    loginBtn.hidden = false;
  }
}

loginBtn.addEventListener("click", async () => {
  loginBtn.disabled = true;
  setStatus("pending", "Сбрасываю сессию и открываю вход…");
  try {
    await chrome.runtime.sendMessage({ type: "resetLogin" });
    await chrome.runtime.sendMessage({ type: "openLogin" });
    setStatus("ok", "Готово: войди через Telegram во вкладке — окно закроется само.");
    loginBtn.hidden = true;
  } catch (e) {
    setStatus("err", "Не получилось: " + (e && e.message ? e.message : e));
    loginBtn.disabled = false;
  }
});

optionsBtn.addEventListener("click", () => chrome.runtime.openOptionsPage());

document.addEventListener("DOMContentLoaded", refreshState);