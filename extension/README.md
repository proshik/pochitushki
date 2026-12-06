# Pochitushki — Chrome extension

Сохраняет страницу или ссылку в read-it-later сервис **Pochitushki** («Новое»).

## Как это работает

Аутентификация — ровно та же, что у веб-приложения: cookie `auth_token` (HttpOnly,
Secure, SameSite=Lax) с JWT, который проверяет `JwtAuthInterceptor` на `/api/v1/**`.
Расширение ничего не знает про Telegram/OIDC — оно пользуется уже существующей сессией:

1. Фоновый скрипт читает `auth_token` для адреса приложения через `chrome.cookies.get`
   (API умеет читать HttpOnly-куки при наличии `cookies` + host-разрешения на origin).
2. `POST /api/v1/posts` с телом `url=<ссылка>&view=list` и ручным заголовком
   `Cookie: auth_token=…`. Ответ не важен — достаточно HTTP-статуса:
   - `200` — сохранено;
   - `401/403` — сессия истекла/отозвана (logout штампует `users.tokens_valid_after`) →
     открывается страница входа `/login`;
   - `429` — бюджет `RateLimitService.Action.ADD_POST` (защита от SSRF-усиления);
   - прочее/сетевая ошибка — «Не удалось».
3. Команда `Ctrl+Shift+S` (mac: `Command+Shift+S`), контекстное меню страницы
   («Сохранить страницу») и ссылки («Сохранить ссылку»), кнопка в popup.

Адрес приложения хранится в `chrome.storage.sync` (`baseUrl`), дефолт `http://localhost:8080`
(как в `.env.dev.example`).

## Сборка и установка

```
git clone … && cd pochitushki/extension
```
«Дополнительные инструменты» → «Расширения» → «Загрузить распакованное» → выбрать папку
`extension/`. Адрес приложения меняется в popup → «Настройки».

## Разрешения

- `cookies` — читать `auth_token` origin'а приложения.
- `tabs` — подставлять URL активной вкладки.
- `contextMenus` — пункты контекстного меню.
- `storage` — хранить `baseUrl`.
- `commands` — клавиатурное сокращение.
- `host_permissions: http(s)://*/*` — два следствия:
  1. `chrome.cookies.get` для произвольного origin, который пользователь впишет в настройки;
  2. CORS-экзмепция для фонового `fetch` к этому origin'у (расширения с host-разрешением не
     ограничены CORS в Chromium), поэтому серверная CORS-конфигурация не нужна.

## Серверное изменение (одно)

`CsrfOriginFilter` — вторая линия CSRF-защиты для cookie-auth эндпоинтов: небезопасные методы
должны нести `Origin` этого сервиса либо `Sec-Fetch-Site: same-origin|none`. Фоновый `fetch`
расширения приходит с `Origin: chrome-extension://<id>` (веб-страница не может подделать такой
заголовок), поэтому фильтр принимает extension-origin'ы как доверенные — наравне с
same-origin. Затронуты `chrome-extension`, `moz-extension`, `safari-web-extension`,
`edge-extension`. Покрыто тестом `CsrfOriginFilterTest`.

## Ограничения v0.1

- Дедупликации нет: повторное сохранение той же ссылки вставит ещё одну строку (серверный
  `PostService.addPost` не проверяет дубликаты; отдельного «exists» эндпоинта нет).
- Ответ `POST /api/v1/posts` — HTML-фрагмент карточки; расширение читает только статус.
- `SameSite=Lax` на куке не мешает: cookie отправляется ручным заголовком `Cookie` из
  фонового скрипта, а не полагается на автосборку браузером.