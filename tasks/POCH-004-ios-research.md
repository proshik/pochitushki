---
id: POCH-004
title: Исследование — iOS-приложение для Pochitushki (фаза 8)
kind: research
status: backlog
priority: 4
component: docs
depends_on: []
touches:
  - docs/plan.md
  - docs/ios-research.md
harness: any
reviews: {spec: 1, code: 0}
created: "2026-12-13"
---

## Goal

Фаза 8 «iOS App» помечена «Будущее» без проработки. Получить документ,
по которому можно принять решение: строить ли нативное приложение, и если да —
что для этого нужно от сервиса и от владельца.

## Acceptance

- `docs/ios-research.md` с разделами:
  - подходы: нативный SwiftUI-клиент / Universal Link + PWA / TestFlight-обёртка
    веб-интерфейса — плюсы, минусы, оценки трудозатрат;
  - что уже готово на сервере: cookie-сессия + `X-Auth-Token` (0.5.2+),
    `GET /api/v1/profile/settings`, Telegram OIDC вход (WebView) — чего не
    хватает (например, refresh-токены, push, отдельный API-токен для мобильных
    клиентов);
  - требования Apple (аккаунт $99/год, ревью, приватность) и риски;
  - рекомендация и минимальный скоуп MVP.
- Вывод владельца зафиксирован в `docs/plan.md` (фаза 8: решение/статус).

## Checks

- Документ прочитан владельцем, решение записано в `docs/plan.md`.

## Limits

- Только исследование и документ; код приложения и серверные изменения —
  отдельные задачи после решения.
