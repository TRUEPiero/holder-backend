# Виртуальные конверты

## Why

Владельцам счетов нужно отделить от доступной суммы деньги, отложенные на конкретные цели, без фиктивных расходов.

## What Changes

- I21 Резервирование.
- Критерий приёмки — available=500, баланс 1000 и расход 0.
- Вне первой версии — Жёсткая блокировка платежей и автопополнение.

## Capabilities

### New Capabilities

- `reserved-funds` — виртуальные конверты (I21).

## Impact

Этап 3, сложность M. Сначала принять financial-calendar-forecast.

GET и POST /cashbox/:cid/envelopes, POST /cashbox/:cid/envelopes/:id/adjust с amount, direction reserve или release и version. В I59 заполнять reserved по соответствующим счетам.

Envelope и EnvelopeEntry с составной принадлежностью счёту и историей движений резерва. Архивировать только пустые конверты. Реальный остаток и история оплат не меняются.
