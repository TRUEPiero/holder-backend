import { container } from '../modules/containers'
import { telegram } from '../modules/containers/telegram'
import { startOperationWorker } from '../modules/bot/operation-worker'
import { startDailyWorker } from '../modules/bot/daily/delivery'
import { health } from './plugins/health'
import { startBalanceWorker } from '../modules/events/src/balance'
import { Elysia } from "elysia";
import { corsPlugin } from "@plugins/cors";
import { swaggerPlugin } from "@plugins/swagger";

import { BotController } from "../modules/bot";
import { app as authApp } from "../modules/user/src/app";
import { app as projectApp } from "../modules/project/src/app";

import { initRedis } from "@common/redis";
import { initCron } from '../modules/events/src/cron';

import { errorHandler } from "@plugins/errorHandler";

const PORT = process.env.SERVER_PORT;

if(!PORT) throw new Error("SERVER_PORT is not defined");

await initRedis();
await initCron();
await BotController.start();
startBalanceWorker()
if (process.env.ASSISTANT_WORKER !== 'false') {
    container.assistantRunner.start()
    if (process.env.BOT_TOKEN && process.env.ASSISTANT_DELIVERY !== 'false') {
        container.assistantDelivery.start((recipient, text) => telegram().sendDaily(recipient, text))
    }
}
if (process.env.RECURRING_BUDGETS_WORKER !== 'false') {
    container.recurringRunner.start()
    if (process.env.BOT_TOKEN) container.conflictNotices.start((recipient, text) => telegram().sendDaily(recipient, text))
}
if (process.env.BOT_TOKEN) container.budgetDelivery.start((recipient, text) => telegram().sendDaily(recipient, text))
if (process.env.BOT_TOKEN && process.env.OPERATION_ALERT_WORKER !== 'false') startOperationWorker()
if (process.env.BOT_TOKEN && process.env.DAILY_SUMMARY_WORKER !== 'false') startDailyWorker()

const app = new Elysia()
  .onError(errorHandler)
  .use(swaggerPlugin)
  .use(corsPlugin)
  .use(health())
  .use(authApp)
  .use(projectApp)
  .get("/", () => "Hello Elysia")

  .listen(PORT);

export type App = typeof app

console.log(`[App] started ${app.server?.hostname}:${app.server?.port}`);
