/* Тема оформления: «system» (по умолчанию, prefers-color-scheme), «light», «dark».
   Выбор пользователя хранится в chrome.storage.local как `theme`; применяется
   атрибутом data-theme на <html> — popup.css держит наборы переменных
   для system-light, system-dark (медиазапрос) и явных light/dark. */
(async () => {
  try {
    const { theme } = await chrome.storage.local.get("theme");
    if (theme === "light" || theme === "dark") {
      document.documentElement.dataset.theme = theme;
    } else {
      delete document.documentElement.dataset.theme;
    }
  } catch (e) {
    delete document.documentElement.dataset.theme;
  }
})();