# Экспорт истории в CSV

## Why

Участникам, которые сверяют выписку в таблице, нужна выгрузка всего отфильтрованного периода одним действием.

## What Changes

- I07 Состав файла.
- I07 Пустая выборка.
- Критерий приёмки — CSV-парсер читает заголовок и 201 уникальную строку, формула остаётся текстом, суммы совпадают с выдачей.
- Вне первой версии — XLSX, PDF и фоновая почтовая доставка.

## Capabilities

### New Capabilities

- `report-export` — экспорт истории в csv (I07).

## Impact

Этап 1, сложность M. Сначала принять transaction-explorer.

GET /transactions/export.csv с фильтрами I52 без cursor и limit. 200 text/csv UTF-8, Content-Disposition attachment, Cache-Control no-store. Поля id, createdAt UTC, accountId, type, amount, description, status, originalId, compensationId.

Без таблиц и внешних хранилищ. При ошибке оборвать поток, клиенту повторить запрос целиком. Старый JSON без изменений.
