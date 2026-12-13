/* Shared UI strings for the extension (background via importScripts, pages via <script>).
   Language comes from the Pochitushki profile settings (GET /api/v1/profile/settings),
   cached in chrome.storage.local as `lang`; default ru. */
const UI_STRINGS = {
  ru: {
    addressLabel: "Адрес приложения",
    saveSettings: "Сохранить настройки",
    settingsSaved: "Настройки сохранены.",
    resetLogin: "Сбросить сессию и войти…",
    resetOpening: "Сбрасываю сессию и открываю вход…",
    saving: "Сохраняю…",
    resetDone: "Готово: войди через Telegram во вкладке — вкладка входа закроется сама.",
    sessionActive: "Сессия активна — эту вкладку можно закрыть.",
    hintOptions: "Сохранение по клику на иконку идёт на /api/v1/posts этого адреса с cookie auth_token (или заголовком X-Auth-Token) — той же сессией, что и веб-приложение. Кнопка входа удаляет устаревшую куку и открывает вход через Telegram.",
    hintLogin: "Сохранение работает через вход в веб-приложение: расширение берёт cookie auth_token с адреса из настроек. Кнопка выше удалит устаревшую куку, откроет вход через Telegram, а вкладка закроется сама.",
    savedTitle: "Сохранено в Pochitushki",
    savedMsg: "Ссылка добавлена в «Новое».",
    alreadySavedMsg: "Эта ссылка уже была в «Новом» — открыл существующую.",
    noSessionTitle: "Нет входа в Pochitushki",
    noSessionMsg: "Куки auth_token нет на этом origin (или она устарела). Вкладка входа открыта.",
    rateLimited: "Слишком много сохранений, подождите",
    networkError: "Нет сети до приложения — проверь адрес в настройках расширения",
    cannotSave: "На этой странице ссылку сохранить нельзя (не http/https).",
    openSettings: "Открыть настройки",
    settingsTitle: "Настройки",
    permGranted: "Доступ к домену разрешён.",
    grantAccess: "Разрешить доступ к сайту",
    grantOpening: "Запрашиваю доступ…",
    permDenied: "Доступ не выдан — сохранение работать не будет.",
    noPermissionHint: "Нет разрешения на доступ к домену. Нажми «Разрешить доступ к сайту».",
    hintPopup: "Расширение сохраняет активную вкладку в Pochitushki. Для доступа к домену и сессии используй кнопки выше.",
    themeLabel: "Тема",
    themeSystem: "Системная",
    themeLight: "Светлая",
    themeDark: "Тёмная",
    failed: "Не получилось: ",
    noBackground: "Нет связи с фоновым скриптом — перезагрузите расширение.",
  },
  en: {
    addressLabel: "App URL",
    saveSettings: "Save settings",
    settingsSaved: "Settings saved.",
    resetLogin: "Reset session & sign in…",
    resetOpening: "Resetting session and opening sign-in…",
    saving: "Saving…",
    resetDone: "Done: sign in with Telegram in the tab — the sign-in tab closes itself.",
    sessionActive: "Session is active — you can close this tab.",
    hintOptions: "Clicking the toolbar icon posts to /api/v1/posts on this URL with the auth_token cookie (or the X-Auth-Token header) — the same session as the web app. The sign-in button clears a stale cookie and opens Telegram sign-in.",
    hintLogin: "Saving works through the web app session: the extension reads the auth_token cookie from the URL in settings. The button above clears a stale cookie, opens Telegram sign-in, and this tab closes itself.",
    savedTitle: "Saved to Pochitushki",
    savedMsg: "Link added to “New”.",
    alreadySavedMsg: "This link was already in “New” — returned the existing entry.",
    noSessionTitle: "Not signed in to Pochitushki",
    noSessionMsg: "No auth_token cookie on this origin (or it is stale). The sign-in tab is open.",
    rateLimited: "Too many saves, wait a moment",
    networkError: "Cannot reach the app — check the URL in extension settings",
    cannotSave: "Cannot save this page (not http/https).",
    openSettings: "Open settings",
    settingsTitle: "Settings",
    permGranted: "Domain access granted.",
    grantAccess: "Allow site access",
    grantOpening: "Requesting access…",
    permDenied: "Access was not granted — saving won't work.",
    noPermissionHint: "No permission for the domain yet. Press “Allow site access”.",
    hintPopup: "The extension saves the active tab to Pochitushki. Use the buttons above to grant domain access and sign in.",
    themeLabel: "Theme",
    themeSystem: "System",
    themeLight: "Light",
    themeDark: "Dark",
    failed: "Failed: ",
    noBackground: "No connection to the background script — reload the extension.",
  },
};

async function uiLang() {
  try {
    const stored = await chrome.storage.local.get("lang");
    return stored.lang === "en" ? "en" : "ru";
  } catch (e) {
    return "ru";
  }
}

function t(lang, key) {
  const pack = UI_STRINGS[lang] || UI_STRINGS.ru;
  return pack[key] != null ? pack[key] : UI_STRINGS.ru[key] || key;
}