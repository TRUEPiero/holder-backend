import { RecurringController } from '../modules/recurring-budgets/routes'
import {Elysia} from 'elysia';
import { ProjectController } from '../modules/project/routes';
import { CashboxController } from '../modules/cashbox/routes';
import { TransactionController } from '../modules/transaction/routes';
import { BudgetNotificationController } from '../modules/budget-notifications/routes'
import { CategoryBudgetController } from '../modules/category-budgets/routes'
import { FavoriteController } from '../modules/favorites/routes'
import { CatalogController } from '../modules/transaction/classification/routes'
import { MembershipController } from '../modules/member/routes';
import { SettingController } from '../modules/setting/routes';
import { BudgetController } from '../modules/budget/routes';

import { AssistantRulesController } from '../../../assistant/rule-routes'
import { AssistantController } from '../../../assistant/routes'

export const app = new Elysia()
.use(AssistantController)
.use(AssistantRulesController)
.use(ProjectController)
.use(RecurringController)
.use(CashboxController)
.use(TransactionController)
.use(CatalogController)
.use(FavoriteController)
.use(CategoryBudgetController)
.use(BudgetNotificationController)
.use(MembershipController)
.use(SettingController)
.use(BudgetController)
