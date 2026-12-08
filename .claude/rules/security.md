---
paths:
  - "src/**/*Auth*.kt"
  - "src/**/*Jwt*.kt"
  - "src/**/*Interceptor*.kt"
  - "src/**/controller/Auth*.kt"
  - "src/**/controller/MiniApp*.kt"
  - "src/**/miniapp/**"
  - "src/**/*SecurityHeaders*.kt"
---

# Security Rules

Веб-аутентификация реализована, входов два. В браузере — **Telegram OIDC/OAuth 2.0
Authorization Code + PKCE** (не Login Widget). Внутри Telegram (Mini App) — по
`initData` с HMAC `WebAppData`, см. раздел «Mini App». Это два разных флоу: проверки
одного не переносить в другой

## Telegram OIDC (`TelegramOidcService`, `AuthController`)

- Вход: `/auth/telegram` → `${telegram.oauth.base-url}/auth` (scope
  `openid profile`), колбэк `/auth/telegram/callback`. База по умолчанию
  `oauth.telegram.org`; локально переводится на `telegram-login-broker`
- PKCE: `code_verifier` = 32 случайных байта base64url, `code_challenge` =
  BASE64URL(SHA-256(verifier)), метод `S256`
- `state` и `code_verifier` живут в HttpOnly-куках 5 минут; `state` из куки
  обязательно сверяется с параметром запроса
- Данные пользователя берутся из `id_token` (UserInfo-endpoint у Telegram нет).
  Telegram ID — в нестандартном claim `id`, **не** в `sub`
- Подпись `id_token` не верифицируется: токен получен server-to-server по TLS.
  JWKS у Telegram при этом **есть** (`/.well-known/jwks.json`) — не проверять
  подпись это решение, а не отсутствие возможности
- **Поэтому проверки claim'ов несущие, а не defense-in-depth, и все обязательны.**
  Проверять claim «только если присутствует» значит отдать решение тому, кто
  выпустил токен. Обязательны `iss`, `aud`, `exp`; `iat` — если есть, с допуском
  60 с. Не ослаблять ни одну до условной
- `iss` сверяется **побайтово** с `telegram.oauth.expected-issuer`, а не на
  вхождение подстроки «telegram»: под подстроку подходит любой хост, который её
  содержит. `expected-issuer` меняется вместе с `base-url` и никогда из неё не
  выводится — переключение на другого провайдера обязано быть осознанным
- `aud` разбирается **и как строка, и как массив**. Как `as? String` массив даёт
  `null`, и проверка аудитории молча отключается
- При отсутствии `id` — падать. `sub` **не** подставлять ни при каких условиях:
  это другое число, и подстановка выдаст стабильную, правдоподобную и чужую
  личность. Худший баг, доступный в этом флоу
- Feign-клиенту `telegram-oidc` запрещено следовать редиректам
  (`followRedirects: false`). У token-эндпоинта легитимных редиректов не бывает,
  а по умолчанию `id_token` разбирался бы оттуда, куда увёл последний хоп
- Новые проверки claim'ов добавлять там же, в разбор `id_token`

## Mini App (`InitData`, `MiniAppController`)

- `/tg` — адрес главной Mini App в BotFather. Страница шлёт `Telegram.WebApp.initData` в
  `POST /auth/telegram/webapp`; `/tg` и `/auth/telegram/webapp*` открыты (не в `WebConfig`)
- Проверка (`service/miniapp/InitDataValidator.kt`, core.telegram.org/bots/webapps):
  `secret_key = HMAC_SHA256(key = "WebAppData", message = bot_token)`,
  `hash = hex(HMAC_SHA256(key = secret_key, message = data_check_string))`.
  `data_check_string` — **все** поля, кроме `hash` (и `signature` тоже: «all received
  fields»), `key=value` с однократно декодированным значением, по алфавиту, через `\n`.
  Сравнение — `MessageDigest.isEqual`; повтор ключа → отказ. Алгоритм закреплён
  опубликованным вектором Telegram в `InitDataValidatorTest` — не «чинить» под свой тест
- Подпись проверяется **до** свежести; `auth_date` не старше 24 ч (`InitData.MAX_AGE`)
- Пользователь — `UserService.getOrCreateUser` по Telegram id из `initData.user.id`, как при
  OIDC. `start_param` и `page` (query `?p=` у кнопок бота) — только белый список
  (`MiniAppController.redirectFor`): никакого открытого редиректа
- Режим Mini App — claim `tma=true` в JWT (`JwtService.createToken(userId, miniApp = true)`),
  а не отдельная cookie: он ослабляет CSP (`telegram.org`, фрейм Telegram Web), и подделать
  его без ключа нельзя. Вне `/tg` и вне токена с `tma` заголовки строгие
- Telegram Web открывает страницу во фрейме с чужого сайта, и `SameSite=Lax`-кука там не
  живёт. Это осознанно: `/tg` проверяет `GET /auth/telegram/webapp/session` и предлагает
  открыть сайт в браузере. **`SameSite` ради Telegram Web не ослаблять**

## Куки (`AuthCookies`, `AuthController`, `MiniAppController`)

- Все куки — `HttpOnly`, `SameSite=Lax`, `Path=/`. `Lax`, а не `Strict`: браузер
  приходит на колбэк с чужого сайта, и `Strict` не отдал бы куку именно на этой
  навигации
- `Secure` управляется `app.security.cookie.secure` (`COOKIE_SECURE`), дефолт
  `true` — fail-safe. Локально по http нужен `false`: Safari молча выбрасывает
  Secure-куку с `http://localhost` (Chrome и Firefox принимают), а с
  `http://192.168.x.x` её не принимает никто. Симптом обманчивый —
  `/login?error=state`, хотя со `state` всё в порядке
- `oidc_state` и `oidc_code_verifier` чистятся **безусловно, до** проверки
  `state`. `code_verifier` — половина PKCE-пары, ей нечего делать в браузере
  после попытки, уже признанной подозрительной

## JWT (`JwtService`)

- HS256, ключ из `jwt.secret` (base64, ≥32 байт), валидируется eagerly в init —
  fail fast на старте, а не при первом токене
- Subject токена — **`userId`** (внутренний PK), не `chatId` и не Telegram ID
- Библиотека JJWT 0.12.5, fluent-API: `Jwts.builder()` / `Jwts.parser()`
- `extractUserId` возвращает `null` на любой невалидный токен (ловит
  `JwtException`, `IllegalArgumentException`, `NumberFormatException`) — не бросать
  наружу
- Токен stateless по формату, но **отзываемый**: logout проставляет
  `users.tokens_valid_after`, а `JwtAuthInterceptor` отвергает токен с `iat` раньше
  этой отметки. Поэтому `iat` в токене обязателен — `parseToken` возвращает его
  вместе с `userId`, и токен без `iat` считается отозванным. TTL всё равно короткий
- Выход — **POST** `/logout` (меняет состояние: отзывает токены всех устройств).
  В шаблонах это форма, а не ссылка

## Cookies

- Все куки через `AuthCookies.base()`: `HttpOnly`, `Secure`, `SameSite=Lax`, `path=/`
- `SameSite=Lax` — первая CSRF-защита для cookie-auth; не ослаблять. Вторая —
  `CsrfOriginFilter`: у небезопасных методов сверяется `Origin` (или
  `Sec-Fetch-Site`) с origin самого сервиса. «Same-site» у куки — это
  регистрируемый домен, то есть любой соседний поддомен считается своим;
  «same-origin» — то, что нужно на самом деле. Запросы вообще без этих
  заголовков (curl, webhook, тесты) пропускаются: там нет и куки
- Max-age `auth_token` выводится из `jwt.ttl-days`, чтобы кука и токен не разъезжались
- Chrome-расширение (`extension/`) — тоже клиент этой куки: фон расширения читает
  `auth_token` через `chrome.cookies.get` и шлёт его заголовком `Cookie` **и**
  `X-Auth-Token` (0.5.2+). Ручной `Cookie` из service worker'а Chromium до сервера
  доносит не всегда — заголовок есть запасной канал. `CsrfOriginFilter` с 0.5.1
  доверяет extension-origin'ам (`chrome-extension://`, `moz-extension://`, …):
  веб-страница такой `Origin` подделать не может, для CSRF-угрозы они опасности
  не представляют; GET этим фильтром не блокируется вовсе (безопасный метод)

## Interceptor (`JwtAuthInterceptor` + `WebConfig`)

- Валидация токена — только здесь, в одном месте
- Токен: кука `auth_token`, иначе заголовок `X-Auth-Token` (0.5.2+, не-браузерные
  клиенты; веб-страница не может ставить произвольные заголовки без CORS-одобрения)
- Защищённые пути (`WebConfig`): `/`, `/all`, `/archive`, `/favorites`, `/random`,
  `/profile`, `/api/v1/**`. Открыты: `/login`, `/auth/**`, webhook.
  Новую страницу добавлять сюда сразу — иначе она открыта без входа
- Невалидный токен: `401` для `/api/**`, редирект на `/login` для остального
- Кладёт в request-атрибуты `userId` и `_userLocale`; контроллеры получают
  пользователя через `@RequestAttribute("userId")`, а не из SecurityContext

## Прочие защиты

- `UrlSecurityValidator` — SSRF-проверки для всех внешних загрузок (PDF, OG-image,
  прокси обложек). Любой новый код, ходящий по пользовательскому URL, обязан прогонять
  его через валидатор. Исключения — только через `app.security.ssrf.allowed-hosts`
- `OgImageProxyService` отдаёт байты картинок с нашего origin, поэтому content-type
  проверяется по аллоулисту растровых форматов. `image/svg+xml` запрещён намеренно:
  SVG на своём origin исполняет скрипты. Аллоулист не расширять «за компанию»
- `SecurityHeadersFilter` — `X-Frame-Options: DENY`, `X-Content-Type-Options`,
  `Referrer-Policy`, CSP `frame-ancestors 'none'`, `img-src 'self'` (картинки только
  свои, обложки — через прокси)
- Webhook: постоянный путь `/telegram/webhook`, подлинность — **только** сверка заголовка
  `X-Telegram-Bot-Api-Secret-Token` с `telegram.webhook-secret`; header-проверку не убирать.
  Без настроенного секрета эндпоинт отклоняет всё (polling тоже: путь публичный). Секрет
  **обязателен** в режиме webhook (`TelegramBotConfiguration` не даст стартовать без него),
  сравнение — через `MessageDigest.isEqual`, а не `!=`. Повторные доставки отсекаются по
  `update_id`. Токен бота в путь не возвращать: путь уходит в метку `uri` метрик и в логи прокси
- Метрики: значения меток — только фиксированные словари (`AppMetrics`). Ни URL, ни chat id,
  ни токена; URL запроса к Bot API содержит токен — брать из него только имя метода
- `UrlSecurityValidator` для IPv6 работает как **аллоулист** (только глобальный
  unicast `2000::/3`), а не блоклист: JDK-предикаты не знают про `fc00::/7`, и
  перечисление диапазонов раз за разом оказывалось неполным
- Actuator: выставлен только `health` без деталей; `env`/`heapdump`/`loggers`/
  `threaddump` не включать
- `spring.web.error.include-*: never` (до Boot 4 — `server.error.*`) — не отдавать stacktrace наружу
