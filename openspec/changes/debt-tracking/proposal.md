# Долги и частичные погашения

## Why

Участникам проекта нужно видеть обязательства перед другими людьми, срок возврата и историю погашений без двойного отражения платежа.

## What Changes

- I23 Погашение долга.
- Критерий приёмки — к выплате осталось 60, проводка не продублирована.
- Вне первой версии — Проценты, кредитные графики и выдача денег из API.

## Capabilities

### New Capabilities

- `debt-tracking` — долги и частичные погашения (I23).

## Impact

Этап 3, сложность M. Сначала принять project-activity-log.

POST /debts с direction payable или receivable, counterpartyLabel, principal, dueDate. GET /debts по статусу, POST /debts/:id/repayments с amount, version и необязательным transactionId.

Debt и DebtRepayment, уникальная связь платежа с погашением, версия долга и аудит I36. Не хранить банковские реквизиты контрагента.
