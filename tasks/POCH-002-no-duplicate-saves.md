---
id: POCH-002
title: Не создавать дубликат при повторном сохранении той же ссылки
kind: feature
status: backlog
priority: 3
component: app
depends_on: []
touches:
  - src/main/kotlin/ru/proshik/pochitushki/service/PostService.kt
  - src/main/kotlin/ru/proshik/pochitushki/controller/PostApiController.kt
  - src/main/kotlin/ru/proshik/pochitushki/service/TelegramService.kt
  - src/main/resources/liquibase/scripts/10_dedupe_and_unique_url.sql
  - src/test/kotlin/ru/proshik/pochitushki/service/PostServiceTest.kt
  - src/test/kotlin/ru/proshik/pochitushki/repository/PostDaoTest.kt
  - extension/background.js
  - extension/popup.js
  - extension/i18n.js
harness: any
reviews: {spec: 1, code: 1}
created: "2026-12-13"
---

## Goal

Повторное сохранение той же ссылки (веб-форма, Chrome-расширение, бот) не
создаёт вторую строку в `post`/`archive_post`: пользователь получает понятный
результат, а не молчаливый дубль в ленте.

Сейчас `PostService.addPost` вставляет всегда: повторный URL = второй пост с
тем же адресом (задокументировано в `extension/README.md`, раздел
«Ограничения»). Это касается всех трёх клиентов — веб, бот, расширение.

## Acceptance

- [x] Повторное сохранение того же URL тем же пользователем не создаёт дубль в
      той же таблице; ответ API/бота однозначно показывает, что ссылка уже была.
- [x] Сравнение URL устойчиво к тривиальным отличиям: ключ = URL без
      фрагмента (`#…`) и без хвостовых слэшей; схема, хост и query не
      нормализуются (`http://x` и `https://x` — разные ссылки по замыслу).
- [x] Гонки двух одновременных сохранений не создают дубль: частичный
      уникальный индекс `(user_id, ключ)` на обеих таблицах (миграция 10;
      дубликаты в живых данных мержатся в старейшую строку — метки и
      `is_favorite`, затем удаляются).
- [x] Тесты `PostServiceTest` повторяют сценарии (повтор в unread, повтор после
      архивации, два пользователя — дубль допустим).

### Spec decisions (выбор реализации, 2026-12-13)

- Дедупликация — в `PostService.addPost`, в одном месте: веб, расширение и бот
  идут через него. Быстрый pre-check бота (`findPost`) остаётся — он экономит
  fetch страницы для «уже сохранено».
- Есть **непрочитанный** пост с тем же ключом → вставки не будет: возвращается
  существующий пост (API: 200 + `X-Already-Saved: 1`, бот: `alreadySaved=true`).
  Страница заново не фетчится.
- Есть только **архивная** копия → создаётся новый непрочитанный пост (архив —
  история, повторное сохранение = «перечитать»).
- Хранение URL не меняется (строка как была); ключ считается на лету и в БД
  выражением индекса — совпадение выражений: `PostService.dedupeKey()` ↔
  миграция 10.

## Checks

- `./gradlew test`
- Ручное: веб-форма + расширение + бот на одном URL.

## Limits

- Миграции допустимы, но минимальные (индекс); поведение переноса
  unread↔archive не менять.
- Хранение и рендер существующих постов не менять.
