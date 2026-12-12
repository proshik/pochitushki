# Pochitushki — Project Instructions

## Overview

Read-it-later сервис на Kotlin + Spring Boot. Пользователи сохраняют ссылки
через Telegram-бота и через веб-интерфейс. Реализованы: веб-UI на Thymeleaf,
аутентификация через Telegram OIDC/OAuth (PKCE) + JWT, экспорт/импорт постов
(Pocket CSV), избранное и генерация PDF из ссылок.

## Build & Run

```bash
./gradlew build          # Сборка
./gradlew test           # Тесты (поднимает PostgreSQL через TestContainers)
./gradlew bootJar        # Собрать JAR
./gradlew bootRun        # Запустить локально (нужен PostgreSQL на localhost:5432)
```

`compose.dev.yaml` поднимает только зависимости для разработки (PostgreSQL +
telegram-login-broker); само приложение запускается на хосте. Для прода —
`Dockerfile`, PostgreSQL разворачивается отдельно.

Базовый образ в `Dockerfile` и `java-version` в `.github/workflows/build.yml`
должны совпадать с toolchain из `build.gradle.kts` (сейчас 25): toolchain-репозиторий
для авто-скачивания JDK не настроен, поэтому при расхождении сборка падает с
`Cannot find a Java installation ... matching {languageVersion=25}`.

### Required env vars

| Переменная | Назначение |
|------------|-----------|
| `TELEGRAM_CLIENT_ID` / `TELEGRAM_CLIENT_SECRET` | Telegram OAuth-приложение |
| `APP_BASE_URL` | Базовый URL для redirect-uri OAuth-колбэка и адреса Mini App `${APP_BASE_URL}/tg` (`telegram.mini-app-url`). Его же прописать в BotFather как адрес главной Mini App. Кнопки «Открыть в приложении» и кнопка меню бота появляются только для https |
| `JWT_SECRET` | Подпись JWT (≥32 байт base64). Дефолта нет — без переменной приложение падает на старте (осознанный fail-fast) |
| `TELEGRAM_TOKEN` | Токен бота. Обязателен, пока `TELEGRAM_ENABLED` не выставлен в `false`. Ключа `telegram.token` в `application.yml` нет — значение приходит relaxed binding'ом прямо в `TelegramProperties` |
| `TELEGRAM_ENABLED` | Опц. Запуск бота (polling/webhook). `false` — стартовать без бота, bot-токен не нужен (логин через Telegram работает независимо). По умолчанию `true` |
| `TELEGRAM_WEBHOOK_URL` | Опц. Включает webhook вместо polling. Ровно `https://<домен>/telegram/webhook` (`TelegramController.WEBHOOK_PATH`), иначе приложение не стартует |
| `TELEGRAM_WEBHOOK_SECRET` | Обязателен в режиме webhook (`telegram.webhook-url` задан) — без него приложение не стартует. Сверяется с заголовком `X-Telegram-Bot-Api-Secret-Token` через `MessageDigest.isEqual`; без секрета эндпоинт отклоняет всё |
| `TELEGRAM_WEBHOOK_CHECK_INTERVAL` | Опц. Период `getWebhookInfo` для метрик webhook, ISO-8601, дефолт `PT5M` |
| `TELEGRAM_WIDGETS_ENABLED` | Опц. Карточка ленты HTML-виджетом (Bot API 10.4), по умолчанию `false`. Действует только в режиме webhook: в polling — предупреждение на старте и текстовая карточка; любой отказ `sendWidget` — тоже текстовая карточка |
| `APP_LOG_LEVEL` | Опц. Уровень логов приложения, дефолт `INFO`. На `DEBUG` в лог уезжают URL ссылок и тела апдейтов |
| `app.security.ssrf.allowed-hosts` | Опц. Список хостов, исключённых из SSRF-проверок `UrlSecurityValidator` (в тестах — `localhost`) |

## Architecture

**Слои**: Controller → Service → Repository (DAO) → PostgreSQL
**БД**: PostgreSQL 16, Spring JDBC + NamedParameterJdbcTemplate (без ORM), миграции Liquibase
**Telegram**: поддержка polling и webhook, через kotlin-telegram-bot 10.0.0 (диспетчер апдейтов
и простые вызовы) плюс Feign-клиент `TelegramBotApiClient` (карточка поста, см. ниже);
бот включается флагом `telegram.enabled` (см. `TelegramBotConfiguration`) — независим от входа через Telegram
**Web**: Thymeleaf-страницы (`feed/all/archive/favorites/random/profile/login`) + HTML-фрагменты;
дизайн «Обложки»: генеративные обложки постов (`CoverService`), все стили в
`static/css/app.css`, htmx и шрифты в `static/`, внешних CDN нет
**Auth**: Telegram OIDC/OAuth + JWT в cookie `auth_token`; `JwtAuthInterceptor`
кладёт `userId` в request-атрибут и защищает `/`, `/all`, `/archive`,
`/favorites`, `/random`, `/profile`, `/api/v1/**` (см. `WebConfig`). Токен берётся
из куки **или** из заголовка `X-Auth-Token` (0.5.2+): канал для не-браузерных
клиентов — Chrome-расширение фетчит кросс-origin из service worker'а, где ручной
`Cookie` не гарантирован; веб-страница не может ставить произвольные заголовки
без CORS-одобрения, так что поверхности это не добавляет. Выход —
`POST /logout`: отзывает токены через `users.tokens_valid_after` (миграция 9),
интерцептор сверяет с ним `iat` токена. Внутри Telegram сайт открывается как Mini App
(`/tg`): вход по `initData` (`POST /auth/telegram/webapp`, HMAC `WebAppData`), токен с
claim `tma` включает режим Mini App (см. `.claude/rules/security.md`, раздел «Mini App»)
**Chrome-расширение**: каталог `extension/` (Manifest V3, не собирается Gradle'ом,
загружается распакованным или из ZIP релиза) — клик по иконке сохраняет текущую
страницу в «Новое» через `POST /api/v1/posts`; аутентификация — та же
кука/`X-Auth-Token`; `CsrfOriginFilter` доверяет extension-origin'ам
(`chrome-extension://` и родне — веб-страница их подделать не может). Домен
сервиса — `optional_host_permissions`: доступ выдаётся пользователем по клику
(permissions.request требует жеста, поэтому зовётся из попапа/настроек, не из
фона). Настройки профиля читаются расширением через
`GET /api/v1/profile/settings`. Публикация/ревью — `extension/STORE.md`,
privacy policy — `extension/PRIVACY.md`. Детали — `extension/README.md`
**Эксплуатация**: ровно одна реплика (бот + in-memory состояние), probes
`/actuator/health/{liveness,readiness}`, метрики Prometheus — только по
`MANAGEMENT_SERVER_PORT` + `MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE`,
`requestId` в логах и в `X-Request-Id`, страница ошибки — `templates/error.html`.
Продуктовые метрики (алерты строятся только по метрикам, не по логам) — `AppMetrics`
(`pochitushki_telegram_errors_total`, `pochitushki_operation_errors_total`) и
`WebhookHealthCheck` (`pochitushki_telegram_webhook_*`), список — в README, раздел «Эксплуатация».
Метки — только фиксированные словари: ни URL, ни chat id, ни токена

### Key packages

```
ru.proshik.pochitushki/
├── controller/          # WebController, AuthController, PostApiController,
│                        #   ProfileApiController, LabelApiController,
│                        #   TelegramController (webhook)
├── service/             # Бизнес-логика (Post/User/Label/Jwt/TelegramOidc/Export/Import/I18n),
│                        #   TelegramService — оркестратор бота (самый крупный класс),
│                        #   UrlSecurityValidator (SSRF), OgImageProxyService,
│                        #   RateLimitService (бюджеты на пользователя),
│                        #   PocketCsv, Pdf-генераторы
├── service/telegram/    # CommandHandler, CallbackQueryHandler, TelegramKeyboard,
│                        #   TelegramUpdateHandler (интерфейс обработчика),
│                        #   BotTaskExecutor (пул для PDF/импорта/экспорта)
├── service/telegram/card/  # Карточка поста: CardRef (формат callback_data),
│                        #   PostCardService, CardPresenter, PostCardRenderer, PostPdfSender
├── service/telegram/api/   # TelegramBotApiClient (Feign) + TelegramBotApi (ошибки/логи)
├── service/metrics/     # AppMetrics — продуктовые счётчики для алертов
├── configuration/       # TelegramBotConfiguration, BotProvider, JwtAuthInterceptor,
│                        #   WebConfig, PdfConfiguration, MessageConfiguration,
│                        #   SecurityHeadersFilter, CsrfOriginFilter, RequestIdFilter
├── configuration/properties/  # Типизированные @ConfigurationProperties
│                        #   (TelegramProperties, TelegramOAuthProperties, JwtProperties)
├── model/               # Data-классы (PostData, UserData, PostType, ...)
└── repository/          # DAO (UserDao, PostDao, LabelDao, UserToPostDao)
```

Помимо этого файла в `.claude/rules/` лежат path-scoped правила, подключаемые по
маске файлов: `database.md` (DAO и миграции), `security.md` (auth/JWT/interceptor),
`telegram.md` (бот).

### Post storage

- Таблица `post` — непрочитанные ссылки, `archive_post` — архив (та же структура)
- Флаг `is_favorite` в обеих таблицах (миграция `3_add_favorites`)
- JSONB-колонка `settings` в таблице `users` (`languageCode`, `showOgCovers`, `feedSort` и legacy
  `tgFeedEntriesNumber` — его больше никто не читает: бот показывает одну карточку; поле
  оставлено в `UserSettingsData` с дефолтом, чтобы старые строки читались и не теряли значение). Миграции под новые ключи нет и не нужно: Jackson KotlinModule
  подставляет дефолт из конструктора, поэтому старые строки без ключа читаются как
  `showOgCovers = true`. Новый ключ обязан иметь дефолт, иначе чтение старых строк упадёт.
  `feedSort` — строка `newest`|`oldest` (дефолт `newest`), а не enum: незнакомое значение
  не должно ломать чтение строки; разбирает `FeedSort.from` с откатом на `newest`
- `PostType`: `UNREAD` / `ARCHIVE` / `FAVORITES` / `ALL`. Маппинг из строки
  двоякий: контроллеры ищут по `value` (`"unread"`), а `PostType.from`/`stringToType`
  — по имени enum (`"UNREAD"`); не перепутать при добавлении новых lookup'ов
- Перенос поста между unread/archive — через `@Transactional` (insert + delete)

### Labels (фаза 6)

- Три таблицы (миграция 5): `label(user_id, name, UNIQUE(user_id,name))` и две
  связки — `post_label` и `archive_post_label`. Связок именно две, потому что
  таблиц с постами две: одна связка не смогла бы держать FK на обе, а id у них
  из разных сиквенсов и **routinely совпадают**
- Отсюда же главное правило: ключ в `LabelDao.findLabelsForPosts` — пара
  (таблица, id), а не голый id. Иначе архивный пост получит метки непрочитанного
- `PostData.labels` заполняет **`PostService`**, а не row mapper: один запрос на
  страницу вместо запроса на карточку. Все read-методы `PostService` уже прогоняют
  результат через `LabelService.withLabels` — новый read-метод обязан делать так же
- Перенос unread↔archive копирует связки (`copyLabels`) **до** удаления исходной
  строки: `ON DELETE CASCADE` уносит их вместе с ней
- `LabelService` нормализует имя (trim, срез ведущего `#`, схлопывание пробелов,
  лимит `MAX_NAME_LENGTH`), поэтому «Kotlin», «kotlin » и «#kotlin» — одна метка.
  Повторное создание возвращает существующую (`ON CONFLICT DO UPDATE ... RETURNING`)
- Страница `/labels` — по 50 меток (`LabelPaging`), номер в `?page=N`: вне диапазона —
  последняя страница, мусор — первая (параметр принимается строкой, без 400). `?label=ID`
  редиректит на страницу с этой меткой — так страница открывает только что созданную.
  Счётчик в шапке общий. Пейджер — обычные ссылки, без скриптов
- `PostData.tags` (колонка `TEXT[]`) — **legacy**. Метки и теги слиты: миграция 6
  перелила старые `tags[]` в `label`/`post_label`, импорт пишет метки, экспорт отдаёт
  метки, шаблоны `tags` больше не рендерят. Колонка намеренно оставлена и хранит
  исторические значения — чтобы откат был `git revert`, а не восстановлением из бэкапа.
  Ничего в неё больше не пишет; новый код читать её не должен

### REST API (`/api/v1`, cookie-JWT + заголовок `X-Auth-Token` для не-браузерных клиентов)

- `POST /posts`, `GET /posts/fragment`, `GET /posts/random-fragment`,
  `POST /posts/{id}/archive|unread|favorite`, `DELETE /posts/{id}`,
  `GET /posts/{id}/cover-image`, `GET /posts/{id}/og-image`
- `GET /profile/settings` — чтение `{languageCode, showOgCovers, feedSort}` для
  API-клиентов (Chrome-расширение); запись — прежний `POST /profile/settings`
- `POST /posts/{id}/archive` отдаёт `{"archivedId": N}` — id новой строки в
  `archive_post`. htmx его игнорирует (`hx-swap="delete"`), читает только `app.js`
  ради тоста «Вернуть»; не менять на пустой ответ
- `GET/POST /labels`, `DELETE /labels/{id}`
- `POST/DELETE /posts/{id}/labels/{labelId}` (`?type=unread|archive`)
- `GET /posts/fragment?type=unread|all&offset=N&sort=newest|oldest[&label=ID]` — следующая
  страница ленты и «Всех». `sort` несёт сентинел: порядок страницы, которую он продолжает
  (настройку могли сменить в другой вкладке); без него — `feedSort` из атрибута
  `JwtAuthInterceptor.FEED_SORT`. `label` — фильтр. Оба текстом, мусор игнорируется.
  Страница после первой читает на один пост больше (с `offset-1`), чтобы не повторить
  заголовок группы дат на стыке — отдельного параметра для этого нет. Для
  `archive`/`favorites` `label` и `sort` игнорируются. Добавление ссылки формой на `/` и
  `/all` перезагружает страницу (`data-reload-on-add`): место новой ссылки в порядке, группах
  и фильтре решает сервер
- `GET /posts?labelId=N&offset=M` — карточки по метке; отдаёт HTML-фрагмент, но
  **без сентинела** (`hasMore=false`): сентинел в `post-list` всегда ведёт на
  `/fragment?type=…` и дотянул бы посты без метки. Листать — явным `offset`
- `POST /profile/settings` — `languageCode`, `showOgCovers`, `feedSort` (`newest`|`oldest`,
  иное → 400). Переключатель «Новые / Старые» шлёт его из `app.js` и перезагружает страницу

Экспорт/импорт (Pocket CSV) по HTTP **не выставлен** — доступен только через бота
(`TelegramService` инжектит `ExportService`/`ImportService`).

Webhook висит на постоянном `POST /telegram/webhook`, подлинность — только заголовок
`X-Telegram-Bot-Api-Secret-Token`. Путь-токен убран намеренно: он попадал в метку `uri`
метрики `http_server_requests` (то есть в Grafana Cloud), в логи прокси и в `getWebhookInfo`.
Без настроенного секрета (polling) эндпоинт отвечает 403 на всё — иначе любой прислал бы
апдейт от чужого chat id. Тело читается вручную **после** проверки секрета и с потолком 1 МБ
(413): `@RequestBody` вычитал бы его целиком для любого, кто знает публичный путь. Отказы — в
`http_server_requests{uri="/telegram/webhook",status="403"}`, в лог только на DEBUG.
`TelegramController` создаётся только при `telegram.enabled=true`.

Остановка контейнера ничего не шлёт в Telegram (Krill катит `start-first`: новый уже поставил
webhook). Бин `Bot` объявлен с `destroyMethod = ""` — иначе Spring сам позвал бы его публичный
`close()`, а это метод Bot API `close`. `stopWebhook()` не звать: он шлёт `deleteWebhook`;
`stopPolling()` в 10.0.0 падает с `NoSuchMethodError` на нашей версии coroutines. Регрессия —
`TelegramWebhookModeTest`.

### Frontend и CSP (важно при правке шаблонов)

`SecurityHeadersFilter` отдаёт `script-src 'self'` без `'unsafe-inline'` и `'unsafe-eval'`.
Три правила, которые это поддерживают, и одно исключение — нарушение любого тихо ломает страницу
в браузере, но **не** ломает тесты:

1. Никаких инлайновых `<script>` и атрибутов `on*=""`. Вешать `data-*`-хук и
   обрабатывать его в делегированных слушателях в `static/js/app.js`
   (там уже есть `data-action`, `data-view-mode`, `data-fav-btn`,
   `data-unfav-remove`, `data-reload-on-success`, `data-remove-on-success`,
   `data-feed-sort`, `data-kbd-toggle`, `data-kbd-archive`, `data-reload-on-add`).
2. Никаких htmx `hx-on--*`, `hx-vals='js:…'` и фильтров событий в `hx-trigger`
   — htmx исполняет их через `new Function()`. Вместо них — слушатель
   `htmx:afterRequest` в `app.js`. `htmx.config.allowEval = false` выставлен
   там же, чтобы такое падало заметно. Если запрос удаляет свой же элемент
   (`hx-swap="delete"` по `closest .post-card`), `htmx:afterRequest` приходит от ближайшего
   оставшегося предка, а не от кнопки. Поэтому тост «Вернуть» читается на
   `htmx:beforeOnLoad`: это событие приходит от кнопки ещё до замены содержимого
3. Ассеты только свои: `static/js/` (htmx 2.0.4, json-enc, app.js, theme-init.js),
   `static/css/app.css` (вся дизайн-система, инлайновых стилей в шаблонах
   почти нет) + `fonts.css` + `static/fonts/*.woff2`.
   `img-src 'self'` — единственный источник картинок теперь сам сервис:
   OG-обложки идут через `OgImageProxyService` (`GET /api/v1/posts/{id}/cover-image`),
   а не хотлинком. Не возвращать `https:` в `img-src`, не сняв прокси.
4. Режим Mini App — единственное исключение, и узкое: на `/tg` и для сессии, чей JWT несёт
   claim `tma`, `script-src` дополняется `https://telegram.org` (telegram-web-app.js), а
   `frame-ancestors` — `https://web.telegram.org`, без `X-Frame-Options`. Скрипт Telegram
   подключает `layout.html` только при атрибуте `miniApp`; адаптация (тема по `colorScheme`,
   `BackButton`, `openLink` для статей) — `initMiniApp()` в `app.js`, которая в обычном
   браузере ничего не делает. Не расширять исключение на другие пути

Шрифты — Onest (400/600) и JetBrains Mono (400/600), самохостятся
подмножествами (latin, latin-ext, cyrillic, cyrillic-ext — кириллица
обязательна). Обновлять: скачать CSS с fonts.googleapis.com с браузерным
User-Agent, вытащить URL'ы woff2, положить в `static/fonts/` и переписать
`fonts.css`.

### Обложки (дизайн «Обложки», фаза 4.7)

- `CoverService.decorate(post)` → `CoverView(palette, comp, abbrev, domain)`.
  Всё детерминировано: `palette` = `cv-0..cv-11` по hash(домена) — один сайт
  всегда одного цвета; `comp` = `co-mono|co-band|co-frame` по hash(заголовка),
  либо `co-og`, если у поста есть `og_image_url` (фото внутри «суперобложки»
  цвета домена). Цветовые пары `cv-*` заданы только в `app.css` — менять там
- og:image добывается в `PostService.loadPageMeta` тем же Jsoup-запросом, что
  и title (только абсолютные https, ≤2000 символов), хранится в колонке
  `og_image_url` (миграция 4); импорт og не заполняет
- Отдаётся og-картинка только через `OgImageProxyService`: Caffeine-кэш, ограниченный
  суммой байт (48 МБ), TTL 7 дней, аллоулист content-type'ов **без `image/svg+xml`**
  (SVG с нашего origin — это документ со скриптами, а не картинка). Владение постом
  проверяется через `getPost(userId)`, поэтому эндпоинт не превращается в открытый
  SSRF-фетчер; сам URL картинки всё равно прогоняется через `UrlSecurityValidator`
- Тумблер «фото-обложки» в профиле = `settings.showOgCovers`. Флаг доезжает до
  контроллеров request-атрибутом `JwtAuthInterceptor.SHOW_OG_COVERS` — интерцептор
  и так читает пользователя ради локали, второй запрос на карточку не нужен.
  `CoverService.decorate(post, showOgCovers)` при `false` не выбирает `co-og`
- Фрагменты: `post-card :: card(cv, type, viewMode, pageType)`,
  `post-card :: cover(cv)` (переиспользуется hero'м), `post-list :: posts(covers,
  pageType, offset, hasMore, viewMode)` — контроллеры кладут в модель ровно эти
  имена (`cv`/`covers`, `type`, `viewMode`, `pageType`)
- Режимы: `viewMode` = `shelf`|`list`; cookie `pochitushki-view` хранит
  legacy-значения `list`|`grid` (`grid` == shelf). Дефолты без cookie:
  feed/favorites → shelf, all/archive → list (`WebController.resolveViewMode`).
  Переключение = установка cookie + `location.reload()` — сервер рендерит
  только одну разметку на режим
- Hero «следующая к чтению» на `/` — `PostDao.getOldestPost` (самый старый
  unread); перенос unread↔archive сохраняет `created_date`, иначе hero врёт. От порядка
  `feedSort` hero не зависит; при выбранном фильтре по метке hero не показывается.
  Возраст в hero всегда в стиле `age old`
- Пост без заголовка показывается как URL без схемы и завершающего `/` (`CoverView.title`,
  `displayUrl`); `titleParts` — куски после каждого `/`, шаблон (`post-card :: title`)
  ставит между ними `<wbr>`. Только отображение: в данных URL как был. Бот этим не пользуется
- `PostViewService` поверх `CoverService` добавляет то, что зависит от локали и «сегодня»:
  `CoverView.age` (только у непрочитанных: «сегодня» / «лежит N дней», `old` с 30 дней,
  `title` «Сохранена DD.MM.YYYY») и `CoverView.group` — заголовок группы дат перед первой
  карточкой группы, только на `/` и `/all` (`groupedCards`). «Сегодня» — `LocalDate.now()` в
  поясе JVM, тем же, в котором читаются даты постов. Плюралы — `Plurals` + ключи
  `*.one|few|many` (RU) и `*.one|other` (EN). Контроллеры кладут в модель карточки только
  из `PostViewService`, а не из `CoverService` напрямую
- Фильтр по меткам на `/` и `/all` — `?label=ID`, обычные ссылки. Пилюли —
  `LabelDao.getShelfLabelCounts` (метки с постами в этом разделе: на `/` только `post_label`,
  на `/all` обе связки). Фильтр применяется, только если ID есть среди пилюль: чужая,
  пустая здесь метка или мусор — игнор без 400, как `/labels?page=`. В `PostDao.getPosts`
  метка проверяется через связку своей таблицы (`EXISTS` по паре таблица+id)
- Горячие клавиши (`initKeyboard` в `app.js`) — на всех страницах с `#post-list`, по
  `event.code`. `Enter`/`A`/`F`/`L` нажимают уже существующие ссылку и кнопки карточки
  (поэтому работает и `openLink` Mini App). Удаления с клавиатуры нет намеренно; автоповтор
  только у J/K. Кнопка `.kbd-btn` и панель — `layout :: kbdhelp(moves)` (`false` на
  избранном: там нет кнопки переноса), на тач-устройствах и узком экране скрыты
- `/random` — тасовка `PostApiController.RANDOM_SIZE` (8) непрочитанных
  (`PostDao.getRandomPosts`, `ORDER BY RANDOM()`). Кнопка «Ещё 8» бьёт в
  `GET /api/v1/posts/random-fragment` и **заменяет** список (`hx-swap="innerHTML"`),
  поэтому фрагмент всегда отдаётся с `hasMore=false` — сентинел бесконечной
  прокрутки на этой странице появиться не должен

### Telegram-бот: карточка поста

- `/feed`, `/archive`, `/favorites`, `/random_post` и ответ на присланную ссылку — **одно**
  сообщение-карточка (`PostCardService`). Все кнопки правят его же (`editMessageText` /
  `editMessageReplyMarkup`), новых сообщений на действия с постом нет. Анти-цель — снова
  разрастающийся чат
- Текст — HTML parse mode (`PostCardRenderer`, `escapeHtml`), превью — `link_preview_options`
  с URL поста. Рисует карточку **Feign-клиент** `TelegramBotApiClient` на `telegram.api-url`,
  а не библиотека: в kotlin-telegram-bot 10.0.0 у `editMessageText` нет `link_preview_options`
  (документация библиотеки утверждает обратное). Клавиатура — своя модель `InlineKeyboard`:
  Gson-модели библиотеки Jackson сериализует неверно
- Webhook тоже регистрирует `TelegramBotApi.setWebhook`, а не библиотека: она шлёт
  `allowed_updates` повторяющимися полями формы, и Telegram молча оставляет прежний фильтр
- `TelegramBotApi` ничего не бросает; `400 message is not modified` — успех. В лог идут только
  статус и `description`: в URL запроса и в `FeignException.message` лежит токен бота
- `callback_data` — только `CardRef` (≤ 64 байт): `<действие>|<список>:<offset>:<id>:<таблица>[:extra]`.
  Кнопка несёт и место карточки (список, offset), и пост (id, таблица): поэтому старая карточка
  действует на свой пост, а не на тот, что сейчас на этом offset. Пост, которого уже нет, →
  тост «Пост уже убран» и перерисовка на том же offset. Кнопки карточек старых версий → тост
  «устарела»
- На **каждый** `callback_query` — ровно один `answerCallbackQuery`. Поэтому
  `CallbackQueryHandler` — свой `Handler`, а не DSL `callbackQuery { }` библиотеки: тот отвечает
  сам после обработчика и без текста, и тост стал бы вторым ответом
- В избранном «В архив»/«В непрочитанное» меняют только кнопку: пост остаётся на карточке
  под новым id. Ответ на ссылку (`CardList.SAVED`) без листания; после архива/удаления его
  текст становится итогом

### Telegram-бот: виджеты (Bot API 10.4, под флагом)

- `telegram.widgets.enabled` (`TELEGRAM_WIDGETS_ENABLED`, дефолт `false`) **и** режим webhook
  (`WidgetMode.active`) — тогда команды ленты шлют карточку HTML-виджетом
  (`WidgetCardPresenter`). Любой отказ `sendWidget` → `warn` и та же текстовая карточка
- Нажатия внутри виджета приходят как `widget_query`; библиотека их не знает, поэтому
  `TelegramController` вынимает их из тела webhook **до** `processUpdate` и отдаёт
  `WidgetQueryHandler`. Данные — тот же `CardRef`-формат, что `callback_data` (список
  заглавной буквой = виджет). На каждый запрос — ровно один `answerWidgetQuery` (≤ 15 с)
- Шаблон один: `src/main/resources/telegram/widget/post-card.html` (не Thymeleaf и не
  раздаётся сайтом). Лимиты Telegram: ≤ 32768 байт и ≤ 4096 байт после zlib 9 — держит
  `WidgetTemplateTest`; он же сверяет палитру `cv-*` с `app.css` — менять обе вместе.
  `chat_data` ≤ 1024 байт (`WidgetChatData`); без OG-фото — внешние картинки виджет не грузит
- Перерисовка виджета — три шага: снять старую клавиатуру, сменить `chat_data`, поставить
  новую. У двух частей сообщения нет общего отката, а кнопки называют пост: при любом отказе
  под виджетом не остаётся кнопок чужого поста. Отказ перерисовки отвечает тостом, а ★ при
  отказе откатывается
- PDF, метки и «Открыть в приложении» — обычная inline-клавиатура под виджетом
  (`buildWidgetKeyboard`), плюс кнопка-ссылка для статей, которые `TelegramWidget.openLink`
  не откроет (`WidgetChatData.canOpen`: только https, ≤ 256 символов, без логина в URL и не
  Telegram) или чей URL не уместился в `chat_data`

### PDF generation

Две реализации `PdfGenerator`. `OpenhtmlPdfGenerator` регистрируется всегда и
является дефолтом (`pdf.playwright.enabled: false` в `application.yml`);
`PlaywrightPdfGenerator` добавляется только при `pdf.playwright.enabled=true`.
В Docker-образе Chromium по умолчанию не ставится — нужен
`docker build --build-arg INSTALL_PLAYWRIGHT=true`.

Сгенерированное кэшируется: `PdfCacheService` + таблица `pdf_cache` (миграция 7),
TTL 30 дней. Ключ — **(user_id, sha256(url), engine)**, а не post_id, как набрасывал
план: id у `post` и `archive_post` из разных сиквенсов, при переносе поста id меняется,
и кэш бы терялся на ровном месте. PDF — это рендер URL движком, им и ключуем;
`user_id` в ключе, чтобы чужой рендер не отдавался. Протухшие строки чистятся при
записи, отдельного шедулера нет.

Выбор движка — **рантаймовый, а не конфигурационный**: `PostPdfSender` инжектит
`Map<String, PdfGenerator>` и ищет бин по имени `"${engine}PdfGenerator"`, а движок
выбирает пользователь кнопкой в карточке (когда доступен больше одного). Отсюда
следует, что **имена бинов в `PdfConfiguration` нельзя менять свободно** — они
часть контракта с `PostPdfSender.engines()`/`start()`.

## Code Conventions

- Kotlin 2.4, Spring Boot 4.0.8 (Spring Cloud 2025.1.3 — он и держит Boot на 4.0.x: под 4.1 релиза Cloud пока нет), Jackson 3 (`tools.jackson.*`; аннотации остаются в `com.fasterxml.jackson.annotation`), Java 25
- Boot 4 разнёс автоконфигурацию по модулям, и промахи тут **тихие**: голый `liquibase-core`
  без `spring-boot-starter-liquibase` не накатывает миграции, а переименованные ключи
  (`server.error.*` → `spring.web.error.*`) просто игнорируются. После смены версии Boot
  запускать приложение с `spring-boot-properties-migrator` в `runtimeOnly` и читать его отчёт
  в логе старта; в репозиторий migrator не коммитить
- Стиль: официальный Kotlin style guide
- Нет ORM — только `NamedParameterJdbcTemplate` с ручным SQL
- Интернационализация через `I18nService` (EN/RU); бандлы лежат в
  `src/main/resources/messages/` (подкаталог, не корень resources)
- Для новых HTTP-клиентов использовать Spring Cloud OpenFeign

## Testing

- JUnit 5 + Spring Boot Test + TestContainers (`postgres:16-alpine`)
- Базовый класс: `BaseIntegrationTest` (контейнер + `@DynamicPropertySource`)
- Профиль `test` отключает Telegram-бота (`application-test.yml`)
- WireMock (`wiremock-standalone`) подменяет внешние HTTP: Telegram Bot API
  (`telegram.api-url`) и OAuth-endpoint (`telegram.oauth.base-url`)
- Тесты бота — отдельный профиль `application-telegram-test.yml`
- Тесты запускаются через `./gradlew test`. Если нужен именно повторный прогон,
  использовать `./gradlew cleanTest test` — иначе Gradle отдаёт `Task :test UP-TO-DATE`
  и `BUILD SUCCESSFUL`, ничего не выполнив
- TestContainers ищет docker-сокет по дефолтному пути и **не читает контексты Docker CLI**.
  На Colima/Podman/нестандартном сокете тесты падают сразу (~146 из 164; без
  Docker проходят только юнит-тесты `JwtServiceTest` и `UrlSecurityValidatorTest`) с
  `ExceptionInInitializerError at Unsafe.java` — это маскирует настоящую причину
  (`Could not find a valid Docker environment`), на JDK тут пенять не нужно. Лечится
  явным сокетом **плюс** override для ryuk (иначе он не сможет смонтировать сокет):
  `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock ./gradlew test`

## Key Files

| Файл | Назначение |
|------|-----------|
| `build.gradle.kts` | Зависимости и плагины |
| `src/main/resources/application.yml` | Конфигурация приложения |
| `src/main/resources/liquibase/` | Миграции БД |
| `extension/` | Chrome-расширение (Manifest V3): клик по иконке = попап с автосохранением текущей страницы; см. `extension/README.md` |
| `extension/background.js` | Service worker: cookie `auth_token` → `POST /api/v1/posts` (каналы `Cookie` + `X-Auth-Token`), бейдж-фидбек, вкладка входа |
| `src/main/resources/telegram/` | Шаблоны карточек/виджетов бота |
| `service/telegram/CommandHandler.kt` | Обработчик Telegram-команд |
| `service/telegram/CallbackQueryHandler.kt` | Обработчик inline-кнопок |
| `service/telegram/card/PostCardService.kt` | Карточка поста: показ, листание, действия |
| `service/telegram/card/CardRef.kt` | Формат `callback_data` карточки |
