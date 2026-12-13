---
id: POCH-001
title: Опубликовать Chrome-расширение в Chrome Web Store
kind: chore
status: backlog
priority: 2
component: extension
depends_on: []
touches:
  - extension/manifest.json
  - extension/STORE.md
  - extension/PRIVACY.md
  - extension/README.md
  - docs/plan.md
harness: any
reviews: {spec: 0, code: 0}
created: "2026-12-13"
needs_person: true
---

## Goal

Расширение доступно всем пользователям из Chrome Web Store — публично или
по ссылке (unlisted), с автообновлениями вместо «Загрузить распакованное».

Подготовка уже сделана: широкие `host_permissions` заменены на
`optional_host_permissions` (доступ к домену — по явному клику), privacy
policy и тексты листинга готовы (`extension/STORE.md`, `extension/PRIVACY.md`),
ZIP собирается CI и прикладывается к релизам.

## Acceptance

- [ ] Зарегистрирован аккаунт разработчика CWS ($5, разово) — владелец.
- [ ] Privacy policy опубликована по постоянному URL (текст из
      `extension/PRIVACY.md`), ссылка вписана в «Privacy practices».
- [ ] ZIP из последнего релиза загружен в Dashboard, листинг заполнен по
      `extension/STORE.md` (RU+EN, скриншоты 1280×800, иконка 128).
- [ ] Ревью пройдено, публикация в выбранном visibility (Public/Unlisted).
- [ ] На чистом профиле Chrome: установка из Store, грант доступа к домену
      при первом сохранении, сохранение страницы работает.
- [ ] `docs/plan.md` — ссылка на карточку расширения в Store.

## Checks

- Ручная установка из Store на чистом профиле (без developer mode).
- Повторное сохранение после установки — без повторного гранта.

## Limits

- Сервер и API не меняются; ZIP собирается существующей джобой
  `extension-zip`.
- Не менять модель разрешений обратно на `host_permissions`.
