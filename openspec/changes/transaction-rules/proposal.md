# Правила автоматической классификации

## Why

Повторяющиеся покупки требуют одних и тех же меток. Владельцам нужен проверяемый способ задать условия и видеть, почему они сработали.

## What Changes

- I19 Приоритет правила.
- Критерий приёмки — применён первый набор согласно приоритету, preview и факт одинаковы при неизменной версии.
- Вне первой версии — Автосписания, переводы в накопления и внешние оповещения в первой версии.

## Capabilities

### New Capabilities

- `transaction-rules` — правила автоматической классификации (I19).

## Impact

Этап 4, сложность L. Сначала принять project-activity-log.

POST и GET /transaction-rules, PATCH /transaction-rules/:id с version, POST /transaction-rules/preview. Поля priority, enabled, type, minAmount, maxAmount, categoryId, containsText, addTagIds. Ответ preview содержит matchedRuleIds и proposedTagIds.

TransactionRule и RuleApplication с уникальностью версии правила и проводки. Синхронно в tx платежа. Пропустить удалённую метку с безопасной причиной в аудите, не блокировать платёж. Внешней доставки нет.
