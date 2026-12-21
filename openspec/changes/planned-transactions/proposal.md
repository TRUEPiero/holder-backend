# Разовые и повторяющиеся платежи

## Why

Владельцам и редакторам нужен общий план поступлений и счетов к оплате без преждевременного изменения остатков.

## What Changes

- I16 Подтверждение платежа.
- I15 Серия.
- Критерий приёмки — до подтверждения баланс 500, после него 380 и одна запись.
- Вне первой версии — Автоматические переводы между счетами и оплата через банк.

## Capabilities

### New Capabilities

- `planned-transactions` — разовые и повторяющиеся платежи (I16 I15).

## Impact

Этап 2, сложность L. Сначала принять project-activity-log.

GET и POST /payment-plans, PATCH /payment-plans/:id с version, GET /payment-occurrences по датам, POST /payment-occurrences/:id/confirm или /skip. Поля cashboxId, type, amount, description, dueAt, zone, frequency, autoPost. Возвращать статус и transactionId.

PaymentPlan с версией и исполнителем, PaymentOccurrence с уникальным planId и локальным слотом, уникальный transactionId. В одном tx проверять статус и создавать внешнюю проводку через общий сервис. В очереди материализовать только ограниченное окно, для чтения дальних дат использовать тот же расчёт.
