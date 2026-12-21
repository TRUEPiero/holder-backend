# Учёт платных подписок

## Why

Участникам проекта нужно оценить регулярные расходы на сервисы и увидеть ближайшие продления отдельно от фактических платежей.

## What Changes

- I18 Эквиваленты.
- Критерий приёмки — показано 200 в месяц и 2400 в год, баланс прежний.
- Вне первой версии — Связь с провайдером и автоматическое распознавание подписок.

## Capabilities

### New Capabilities

- `subscription-tracking` — учёт платных подписок (I18).

## Impact

Этап 2, сложность M. Сначала принять planned-transactions.

POST /subscriptions с planId и serviceName, PATCH /subscriptions/:id с version и archived, GET /subscriptions с asOf. Ответ содержит nextDueAt, monthlyEquivalent, yearlyEquivalent и общие итоги.

Subscription с уникальностью projectId и planId. Расписание и исполнение остаются в I15, второй очереди нет.
