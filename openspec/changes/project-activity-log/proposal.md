# Журнал действий проекта

## Why

Владельцу совместного проекта нужно видеть, кто и из какого канала изменил деньги, доступ или бюджет.

## What Changes

- I36 Авторство.
- I36 Смена роли.
- Критерий приёмки — есть одно событие с реальным исполнителем и telegram, баланс изменён один раз.
- Вне первой версии — Публичные вебхуки, восстановление и аудит чтений.

## Capabilities

### New Capabilities

- `project-activity-log` — журнал действий проекта (I36).

## Impact

Этап 1, сложность M. Достаточно текущего backend.

GET /activity с from, to, actorId, action, cursor. В data доступны id, at, actorId, channel, action, resourceType, resourceId, changes, correlationId.

Новая ProjectActivity с уникальностью проекта, ключа эффекта и действия, индексом projectId/at/id. Только добавление. Старое авторство сохранить без выдуманной ретроспективы.
