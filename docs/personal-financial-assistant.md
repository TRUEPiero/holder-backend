# Персональный помощник Holder

## Быстрая проверка через Telegram

1. В личном чате с привязанным ботом отправьте `/start`, откройте нужный проект и нажмите «Помощник». Для уже выбранного проекта подходит `/assistant`.
2. В «Настройках» включите анализ. Включение действует только для вас в этом проекте. Оба вида рассылки по умолчанию выключены.
3. Откройте «Прошлая неделя» или отправьте `/ask Сколько потратили за прошлый месяц?`. Для категории попробуйте `/ask Сколько потратили на Хлеб за 6 месяцев?`. При совпадении имён укажите путь, например `Провизия / Хлеб`.
4. Попробуйте «На чём можно сэкономить?», «Как откладывать 30000 в месяц?», «Почему расходы выросли в этом месяце?», «Какие бюджеты под риском?», «Есть необычные операции?», «В какие дни тратим больше?», «Как изменились накопления?».
5. После фонового расчёта проверьте «Рекомендации». Открытие, принятие, отсрочка и скрытие не проводят платежи. Если подходящих данных нет, список может быть пустым. Для сравнения недели нужны четыре предыдущие недели, для месяца три предыдущих месяца. Для динамики накоплений нужны шесть завершённых месяцев.
6. Включите скрытие сумм и повторите вопрос. Переключатель действует в Telegram во всех ваших проектах. Проверить ответы с суммами можно через авторизованный HTTP.

Вопросы распознаются по ограниченному словарю RU/EN. В общем чате помощник недоступен. Команда `/start` сбрасывает диалог. При смене проекта откройте меню заново. Поиск подписок и прогноз денег до зарплаты относятся к отдельному изменению `planned-transactions`.

## Проверка HTTP в PowerShell

Войдите в Holder. Подставьте ID доступного проекта. Для локальной проверки используйте действующий access_token своей сессии, без префикса `access_token=`. Не отправляйте его в чат и не сохраняйте в Git. В Swagger на http://localhost:3000/swagger доступны схемы запросов.

```powershell
$base = 'http://localhost:3000'
$projectId = 1
$url = "$base/project/$projectId/assistant"
$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$secret = Read-Host 'access_token' -AsSecureString
$token = [System.Net.NetworkCredential]::new('', $secret).Password
$session.Cookies.Add([uri]$base, [System.Net.Cookie]::new('access_token', $token, '/'))
Remove-Variable token,secret
function Invoke-HolderAssistant($Method, $Path, $Payload, $Key = [guid]::NewGuid().ToString()) {
    $request = @{
        Method = $Method
        Uri = $Path
        WebSession = $session
        Headers = @{ 'Idempotency-Key' = $Key }
    }
    if ($null -ne $Payload) {
        $request.ContentType = 'application/json'
        $request.Body = [Text.Encoding]::UTF8.GetBytes(($Payload | ConvertTo-Json -Depth 15))
    }
    Invoke-RestMethod @request
}

$settings = (Invoke-HolderAssistant GET "$url/preferences").data
if (!$settings.enabled) {
    Invoke-HolderAssistant PATCH "$url/preferences" @{ revision = $settings.revision; enabled = $true }
}
Invoke-HolderAssistant POST "$url/questions" @{ text = 'Сколько потратили за прошлый месяц?' } | ConvertTo-Json -Depth 10
Invoke-HolderAssistant GET "$url/reports/weekly" | ConvertTo-Json -Depth 10
Invoke-HolderAssistant GET "$url/overview" | ConvertTo-Json -Depth 10
```

Ответ на вопрос вычисляется по данным проекта. Снимок для обзора создаётся в фоне. При первом включении дождитесь очередного прохода планировщика, обычно около минуты. Для ручного обновления используйте следующую команду.

```powershell
$run = (Invoke-HolderAssistant POST "$url/analyses").data
Invoke-HolderAssistant GET "$url/analyses/$($run.runId)"
Invoke-HolderAssistant GET "$url/overview" | ConvertTo-Json -Depth 10
Invoke-HolderAssistant GET "$url/insights?limit=20" | ConvertTo-Json -Depth 10
Invoke-HolderAssistant GET "$url/recommendations?limit=20" | ConvertTo-Json -Depth 10
Invoke-HolderAssistant POST "$url/simulations" @{ monthlyTarget = '10000' } | ConvertTo-Json -Depth 10
```

Получение `202` подтверждает постановку в очередь. Статус `ready` означает готовый снимок. При `429` новый расчёт доступен через 15 минут после завершения предыдущего. При `409` перечитайте настройки и передайте актуальную revision. Для повтора одной команды передавайте прежний ключ четвёртым аргументом. Для новой команды используйте новый ключ.

Детали доступны по `GET /recommendations/{id}`, результат по `GET /recommendations/{id}/outcome`. Для `POST /recommendations/{id}/feedback` передайте version и action из view, accept, snooze, hide. Для snooze укажите days из 1, 7, 30. Для accept с вариантами укажите variant, начиная с нуля. Результат измеримого совета сопоставляет по 28 полных местных дней до и после принятия. Изменение расходов не доказывает причину.

## Проверка проектного правила без публикации

Изменять правила может владелец или участник с settings:update. Проверка истории дополнительно требует project:read, cashbox:read и transaction:read. Следующий пример создаёт временный черновик, проверяет его и удаляет. Действующие настройки не меняются.

```powershell
$rules = "$url/rulesets"
Invoke-HolderAssistant GET "$rules/catalog" | ConvertTo-Json -Depth 10
Invoke-HolderAssistant GET "$rules/active" | ConvertTo-Json -Depth 10
$draft = (Invoke-HolderAssistant POST "$rules/drafts").data
$path = "$rules/drafts/$($draft.id)"
$draft = (Invoke-HolderAssistant PATCH $path @{
    revision = $draft.revision
    overrides = @{ A01 = @{ growthPercent = 20; minDelta = 1000 } }
    customRules = @()
}).data
$end = [DateTime]::UtcNow.Date.AddDays(-1)
Invoke-HolderAssistant POST "$path/preview" @{
    revision = $draft.revision
    zone = 'UTC'
    from = $end.AddDays(-29).ToString('yyyy-MM-dd')
    to = $end.ToString('yyyy-MM-dd')
} | ConvertTo-Json -Depth 10
Invoke-HolderAssistant DELETE $path @{ revision = $draft.revision }
```

PATCH заменяет весь набор переопределений и условий черновика. Для публикации другого черновика передайте в POST `/rulesets/drafts/{id}/publish` поля revision, expectedActiveVersion, previewId, reason. Проверка действует 30 минут. При no_data нужно явное acknowledgeNoData. Откат через POST `/rulesets/versions/{version}/rollback` создаёт черновик, который также требует проверки и публикации. Предпросмотр считает сигналы до личных фильтров. Для бюджетов без исторических версий возвращается history_unavailable.

## Настройки и эксплуатация

- GET и PATCH `/user/assistant/preferences` задают zone, locale, quietEnabled, quietStart, quietEnd, hideAmounts, dailyLimit. По умолчанию UTC, тишина с 22 до 08, общий лимит два проактивных сообщения на пользователя за сутки. Ноль отключает отправки.
- GET и PATCH `/project/{pid}/assistant/preferences` задают enabled, strategy, allowedTopics, excludedCategoryIds, weeklyEnabled, weeklyDay, weeklyTime, urgentTypes. Понедельник — 1. Время по умолчанию 09:00. Срочные типы A04, A06 и D01. Выключение анализа отзывает согласия на рассылку.
- Удаление производных данных доступно через DELETE `/user/assistant/data` с confirm=true, revision личных настроек и projectId либо scope=all. Исходные операции сохраняются. Срок доступа к результатам составляет 90 суток.
- Миграции 0013–0016 добавляют настройки, анализ, доставку и версии правил. Схема должна быть применена до запуска обновлённого сервера. Для остановки рассылки установите ASSISTANT_DELIVERY=false, для остановки обоих обработчиков ASSISTANT_WORKER=false и перезапустите процесс с обновлённой конфигурацией.
- При восстановлении отключите обработчики и входящие запросы до сверки удалений и согласий с актуальным реестром. Не запускайте очередь без этой сверки. Удалите просроченные данные, исключите обработанные события и пропущенные сроки. Не повторяйте unknown и незавершённые sending. Автоматическая сверка с внешним реестром восстановления не настроена.
- Проверки выполнялись в основных локальных контейнерах. Пакетный замер в scripts/assistant-benchmark.ts выполняется только при ASSISTANT_BENCHMARK=rollback. На 50 000 операций пять расчётов заняли 1237–1664 мс, 77 SQL-запросов на расчёт, пиковый RSS процесса около 461 МиБ. Пакетная запись 500 заданий заняла 144 мс. Это изолированный замер записи в транзакции с откатом, полный цикл планировщика и доставка 500 отчётов в него не входят.
