---
id: POCH-003
title: Включить и проверить Telegram-виджеты ленты на проде
kind: chore
status: backlog
priority: 4
component: app
depends_on: []
touches:
  - src/main/resources/application.yml
  - src/main/resources/telegram/widget/post-card.html
  - docs/plan.md
harness: any
reviews: {spec: 0, code: 0}
created: "2026-12-13"
needs_person: true
---

## Goal

Механизм HTML-виджетов ленты (Bot API 10.4, фаза «под флагом») реализован, но
на проде выключен: `TELEGRAM_WIDGETS_ENABLED=false`. В webhook-режиме (прод
уже webhook с 0.4.0) включить виджеты, проверить их вживую и решить — оставляем
включёнными или откатываем флаг.

## Acceptance

- [ ] `TELEGRAM_WIDGETS_ENABLED=true` задана через env в Krill (не в
      application.yml), деплой без изменения кода.
- [ ] `/feed` приходит HTML-виджетом (не текстовой карточкой), кнопки внутри
      работают: листание, действия, PDF, «Открыть в приложении».
- [ ] Любой отказ sendWidget даёт текстовую карточку (fallback), ошибок в
      логе нет; метрики/логи чистые.
- [ ] Виджет проходит лимиты Telegram: `WidgetTemplateTest` зелёный до и после.
- [ ] Владелец посмотрел виджет в Telegram и решил: оставляем или
      `TELEGRAM_WIDGETS_ENABLED=false` (откат — снятие переменной + деплой).

## Checks

- Ручная проверка в Telegram владельцем (виджет + все кнопки карточки).
- Лог контейнера: без ERROR за окно проверки.

## Limits

- Код виджетов не менять в этой задаче (это только включение и приёмка).
- В polling виджеты не включать — механизм требует webhook (прод уже webhook).
