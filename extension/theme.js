/* Тема оформления: «system» (по умолчанию, prefers-color-scheme), «light», «dark».
   Выбор пользователя хранится в chrome.storage.local как `theme`; применяется
   через color-scheme на <html> — все цвета в popup.css уже light-dark(). */
(async () => {
  try {
    const { theme } = await chrome.storage.local.get("theme");
    if (theme === "light" || theme === "dark") {
      document.documentElement.style.colorScheme = theme;
    } else {
      document.documentElement.style.colorScheme = "";
    }
  } catch (e) {
    document.documentElement.style.colorScheme = "";
  }
})();