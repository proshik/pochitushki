/* Login-offer window for the Pochitushki extension: shown when a save is attempted
   without a valid session. Options page lives in options.html. Language: profile. */

const $ = (id) => document.getElementById(id);
const loginBtn = $("loginBtn");
const optionsBtn = $("optionsBtn");
const statusEl = $("status");

function setStatus(kind, text) {
  statusEl.textContent = text;
  statusEl.className = "status " + (kind || "");
  statusEl.hidden = !text;
}

async function applyLang(lang) {
  loginBtn.textContent = t(lang, "resetLogin");
  optionsBtn.textContent = t(lang, "openSettings");
  $("hintLogin").textContent = t(lang, "hintLogin");
}

async function refreshState() {
  let state = { loggedIn: false, baseUrl: "", lang: "ru" };
  try {
    state = await chrome.runtime.sendMessage({ type: "checkAuth" });
  } catch (e) {
    setStatus("err", t("ru", "noBackground"));
    return;
  }
  const lang = (state && state.lang) || "ru";
  await applyLang(lang);
  if (state && state.baseUrl) $("originTag").textContent = state.baseUrl;
  if (state && state.loggedIn) {
    setStatus("ok", t(lang, "sessionActive"));
    loginBtn.hidden = true;
  } else {
    loginBtn.hidden = false;
  }
}

loginBtn.addEventListener("click", async () => {
  const lang = await uiLang();
  loginBtn.disabled = true;
  setStatus("pending", t(lang, "resetOpening"));
  try {
    await chrome.runtime.sendMessage({ type: "resetLogin" });
    await chrome.runtime.sendMessage({ type: "openLogin" });
    setStatus("ok", t(lang, "resetDone"));
    loginBtn.hidden = true;
  } catch (e) {
    setStatus("err", t(lang, "failed") + (e && e.message ? e.message : e));
    loginBtn.disabled = false;
  }
});

optionsBtn.addEventListener("click", () => chrome.runtime.openOptionsPage());

document.addEventListener("DOMContentLoaded", refreshState);