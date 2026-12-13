---
id: POCH-005
title: Настроить алерты по продуктовым метрикам pochitushki в Grafana Cloud
kind: chore
status: backlog
priority: 2
component: docs
depends_on: []
touches:
  - README.md
harness: any
reviews: {spec: 0, code: 0}
created: "2026-12-13"
needs_person: true
---

## Goal

Метрики приложения собираются в Grafana Cloud с 2026-11-17 ( Krill, коллектор
`krill-alloy-apps`), но **алертов по ним нет** — «живое, но сломанное»
приложение (healthy-контейнер при неработающем боте) Krill и алерты молча
пропускают. Настроить правила алертов по продуктовым метрикам из
README, раздел «Эксплуатация», по утверждённой спеке
`docs/superpowers/specs/2026-11-18-app-product-alerts-design.md` в deploy-репо.

## Acceptance

- [ ] От владельца: contact point `telegram-owner` (тот же бот, что у Krill) и
      сервисный токен Grafana (`~/.config/deploy-prod/grafana-alerts-token`) —
      уже запрошено в deploy-репо (backlog, пункт «Продуктовые алерты»).
- [ ] Правила для метрик `pochitushki_*` созданы в Grafana Cloud как код
      (по спеке): «живое, но сломанное» — бот не в webhook-режиме
      (`pochitushki_telegram_webhook_mode == 0`), Telegram доставляет не туда
      (`…_ours == 0`), свежая ошибка доставки
      (`…_last_error_timestamp_seconds` близко к now), растут
      `…_check_failures_total`, `pochitushki_operation_errors_total`,
      `pochitushki_telegram_errors_total`, приложение `up == 0`.
- [ ] Агрегация — по спеке (с 2026-11-26 in-action в двух репликах: `max` для
      gauge из общей базы и webhook, `min` для dispatcher-метрик,
      `sum(increase)` для счётчиков ошибок — применить те же принципы).
- [ ] Тестовое срабатывание правила подтверждено в Telegram (без вреда для
      прода — например, временное правило с коротким окном).
- [ ] README, раздел «Эксплуатация», дополнен: какие алерты настроены, куда
      приходят, как тестировать.

## Checks

- Ручное: тестовое срабатывание доставлено в Telegram-контакт point.
- Правила видны в Grafana Cloud (Alerting), запросы совпадают со спекой.

## Limits

- Только метрики pochitushki; общая платформа алертов (contact point, токен,
  правила других сервисов) — задача deploy-репо («Продуктовые алерты в Grafana
  Cloud»).
- Алерты — только по метрикам, не по логам (правило проекта).
- Код приложения не меняется.
