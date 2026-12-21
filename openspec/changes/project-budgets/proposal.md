# Общий бюджет проекта

## Why

Семье или команде нужен единый лимит расходов нескольких счетов при сохранении отдельных бюджетов категорий.

## What Changes

- I14 Общий расход.
- Критерий приёмки — расход 500, остаток 500 и прогресс 50%.
- Вне первой версии — Пороговые подписки и автопродление нового типа бюджета.

## Capabilities

### New Capabilities

- `project-budgets` — общий бюджет проекта (I14).

## Impact

Этап 3, сложность L. Достаточно текущего backend.

POST /project-budgets с amount, start, end и cashboxIds, GET списка и /:id, PATCH /:id с version, amount либо finish. Ответ содержит spent, remaining, percent и dailyRecommendation.

ProjectBudget и ProjectBudgetAccount с составными ключами проекта. Запретить пересечение периодов общих бюджетов с одинаковым набором через сериализуемую проверку. Суммы агрегировать в БД.
