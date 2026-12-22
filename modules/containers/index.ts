import { ConflictRepository } from '../project/src/modules/recurring-budgets/repositories/conflict'
import { ConflictNotices } from '../project/src/modules/recurring-budgets/notices'
import { RecurringRepository } from '../project/src/modules/recurring-budgets/repository'
import { RecurringBudgetService } from '../project/src/modules/recurring-budgets/service'
import { RecurringRunner } from '../project/src/modules/recurring-budgets/runner'
import { BudgetPeriods } from '../project/src/modules/recurring-budgets/periods'
import { jobService } from './jobs'
import { BudgetDeliveryRepository } from '../project/src/modules/budget-notifications/repositories/delivery'
import { BudgetDeliveryService } from '../project/src/modules/budget-notifications/delivery-service'
import { BudgetNotificationRepository } from '../project/src/modules/budget-notifications/repository'
import { BudgetNotificationService } from '../project/src/modules/budget-notifications/service'
import { CategoryBudgetRepository } from '../project/src/modules/category-budgets/repository'
import { CategoryBudgetService } from '../project/src/modules/category-budgets/service'
import { botUsername, telegram } from './telegram'
import { i18n } from '../bot/core/i18n'
import { getRedis } from '@common/redis'
import { AuthTokenService } from '../user/src/common/services/token'
import { AuthCookieService } from '../user/src/common/services/cookie'
import { SessionService } from '../user/src/common/services/session'
import { DailyDeliveryService } from '../bot/daily/delivery-service'
import { dailyQueue } from './daily-queue'
import { DeliveryRepository } from '../bot/daily/repositories/delivery'
import { OperationAlerts } from '../project/src/modules/operation-alerts/service'
import { OperationRepository } from '../project/src/modules/operation-alerts/repository'
import { OperationWorker } from '../project/src/modules/operation-alerts/worker-service'
import { Subscriptions } from '../bot/daily/subscriptions'
import { SubscriptionRepository } from '../bot/daily/repositories/subscription'
import { EntryAccess } from '../bot/quick-entry/access-service'
import { EntryRepository } from '../bot/quick-entry/repository'
import { BalanceService } from '../events/src/balance-service'
import { BalanceRepository } from '../events/src/repositories/balance'
import { HandlersRegister } from '../events/src/register'
import { DeactivateExpiredEvent } from '../events/src/actions/budget/deactivateExpired'
import { AcceptanceRepository } from '../project/src/modules/member/repositories/acceptance'
import { IdentityRepository } from '../user/src/modules/user/repositories/identity'
import { ConfirmationRepository } from '../user/src/common/repositories/confirmation'
import { SnapshotService } from '../bot/daily/snapshot-service'
import { SnapshotRepository } from '../bot/daily/repositories/snapshot'
import { BudgetAccountRepository } from '../project/src/modules/budget/repositories/accounts'
import { HistoryRepository } from '../project/src/modules/transaction/repositories/history'
import { ReportRepository } from '../project/src/modules/transaction/repositories/report'
import * as analyticsQueries from '../project/src/modules/project/analytics/repository'
import * as summaryQueries from '../project/src/modules/project/summary/repository'
import { SummaryAccess } from '../project/src/modules/project/summary/access'
import { SummaryAccessRepository } from '../project/src/modules/project/summary/repositories/access'
import { ClassificationService } from '../project/src/modules/transaction/classification/update'
import { ClassificationRepository } from '../project/src/modules/transaction/repositories/classification'
import { CatalogRepository } from '../project/src/modules/transaction/repositories/catalog'
import { LedgerRepository } from '../project/src/modules/transaction/repositories/ledger'
import { FavoriteRepository } from '../project/src/modules/favorites/repository'
import { observations } from '../assistant/observations'
import { DeliveryService } from '../assistant/delivery-service'
import { DeliveryRepository as AssistantDeliveryRepository } from '../assistant/repositories/delivery'
import { RuleService } from '../assistant/rule-service'
import { RuleRepository } from '../assistant/repositories/rules'
import { AssistantApi } from '../assistant/api'
import { QueryRepository } from '../assistant/repositories/queries'
import { QuestionService } from '../assistant/questions'
import { RecommendationService } from '../assistant/recommendation-service'
import { FeedbackRepository } from '../assistant/repositories/feedback'
import { CommandRepository } from '../assistant/repositories/commands'
import { AnalysisRunner } from '../assistant/runner'
import { RunRepository } from '../assistant/repositories/runs'
import { SignalRepository } from '../assistant/repositories/signals'
import { AnalysisService } from '../assistant/analysis-service'
import { FactsRepository } from '../assistant/repositories/facts'
import { AssistantPreferences } from '../assistant/service'
import { PreferenceRepository } from '../assistant/repository'
import { transactions } from './jobs'
import db from '@common/prisma'
import { FinancialAnalyticsService } from '../project/src/modules/project/analytics/service'
import { ProjectSummaryService } from '../project/src/modules/project/summary/service'
import { Confirmations } from '../user/src/common/services/confirmation'
import { DirectoryService } from "@services/DirectoryService";

import { MailService } from "../user/src/lib/mail";
import { CacheService } from "@services/CacheService";

// auth
import { UserRepository } from "../user/src/modules/user/repository";
import { UserService } from "../user/src/modules/user/services";
import { AuthService } from "../user/src/modules/auth/services";
import { RegisterService } from "../user/src/modules/register/services";
// project
import { ProjectRepository } from "../project/src/modules/project/repositories/project";
import { ProjectService } from "../project/src/modules/project/services";

import { CashboxRepository } from "../project/src/modules/cashbox/repositories/cashbox";
import { CashboxService } from "../project/src/modules/cashbox/services/cashbox";

import { TransactionTagRepository } from "../project/src/modules/transaction/repositories/tag";
import { TransactionTagService } from "../project/src/modules/transaction/services/tag";

import { TransactionRepository } from "../project/src/modules/transaction/repositories/transaction";
import { FavoriteService } from '../project/src/modules/favorites/service'
import { CatalogService } from '../project/src/modules/transaction/classification/catalog'
import { TransactionService } from "../project/src/modules/transaction/services/transaction";
import { TransferService } from "../project/src/modules/transaction/services/transfer";

import { BudgetRepository } from "../project/src/modules/budget/repository";
import { BudgetService } from "../project/src/modules/budget/services";

import { MemberRoleService } from "../project/src/modules/member/services/role";
import { MemberRoleRepository } from "../project/src/modules/member/repositories/role";

import { MembershipRepository } from "../project/src/modules/member/repositories/membership";
import { MembershipService } from "../project/src/modules/member/services/membership";

import { ProjectInviteService } from "../project/src/modules/member/services/invite";

import { ProjectSettingRepository } from "../project/src/modules/setting/repositories/project";
import { ProjectSettingValueService } from "../project/src/modules/setting/services/project";
import { CashboxSettingRepository } from "../project/src/modules/setting/repositories/cashbox";
import { CashboxSettingValuesService } from "../project/src/modules/setting/services/cashbox";
import { UserSettingRepository } from "../project/src/modules/setting/repositories/user";
import { UserSettingValuesService } from "../project/src/modules/setting/services/user";

import { SettingRepository } from "../project/src/modules/setting/repositories/setting";
import { SettingService } from "../project/src/modules/setting/services/setting";
import { SettingGroupService } from "../project/src/modules/setting/services/group";
import { SettingGroupRepository } from "../project/src/modules/setting/repositories/group";
import { MonitoringService } from "../project/src/modules/notification/services/monitoring";
import { NotificationService } from "../project/src/modules/notification/services/notify";
import { EventService } from "../events/src/service";
import { EventRepository } from "../events/src/repository";

const favoriteRepository = new FavoriteRepository(db)
const ledgerRepository = new LedgerRepository()
const catalogRepository = new CatalogRepository(db)
const classificationRepository = new ClassificationRepository()
const summaryAccessRepository = new SummaryAccessRepository()
const summaryAccess = new SummaryAccess(summaryAccessRepository)
const reportRepository = new ReportRepository(db)
const categoryBudgets = new CategoryBudgetRepository()
const alertRepository = new BudgetNotificationRepository()
const budgetNotifications = new BudgetNotificationService(alertRepository, transactions, summaryAccess, reportRepository, categoryBudgets)
const classificationService = new ClassificationService(classificationRepository, transactions, budgetNotifications)
const historyRepository = new HistoryRepository(db)
const budgetAccountRepository = new BudgetAccountRepository(db)
const snapshotRepository = new SnapshotRepository()
const confirmationRepository = new ConfirmationRepository(db)
const identityRepository = new IdentityRepository()
const acceptanceRepository = new AcceptanceRepository()
const balanceRepository = new BalanceRepository(db)
const entryRepository = new EntryRepository(db)
const subscriptionRepository = new SubscriptionRepository(db)
const subscriptions = new Subscriptions(subscriptionRepository, transactions, summaryAccess)
const deliveryRepository = new DeliveryRepository(db)
const codes = new Confirmations(confirmationRepository, transactions);
const mail = new MailService();

// bases
const userBase = new DirectoryService<'user'>('user', [], db);

const projectBase = new DirectoryService<'project'>('project', ['owner'], db);
const memberRoleBase = new DirectoryService<'memberRole'>('memberRole', [], db)
const memberBase = new DirectoryService<'projectMember'>('projectMember', ['user', 'project'], db);
const cashboxBase = new DirectoryService<'cashbox'>('cashbox', ['project'], db);
const budgetBase = new DirectoryService<'cashboxBudget'>('cashboxBudget', ['cashbox'], db)
const settingBase = new DirectoryService<'settingDefinition'>('settingDefinition', [], db);
const settingGroupBase = new DirectoryService<'settingGroup'>('settingGroup', [], db);
const userSettingBase = new DirectoryService<'userSettings'>('userSettings', [], db);
const projectSettingBase = new DirectoryService<'projectSettings'>('projectSettings', [], db);
const cashboxSettingBase = new DirectoryService<'cashboxSettings'>('cashboxSettings', [], db);
const transactionBase = new DirectoryService<'transaction'>('transaction', ['cashbox', 'author', 'tag'], db);
const transactionTagBase = new DirectoryService<'transactionTag'>('transactionTag', [], db);

const eventBase = new DirectoryService<'events'>('events', [], db);

// repos
const userRepo = new UserRepository(userBase);

const projectRepo = new ProjectRepository(projectBase);
const memberRoleRepo = new MemberRoleRepository(memberRoleBase, db)
const memberRepo = new MembershipRepository(memberBase);
const cashboxRepo = new CashboxRepository(cashboxBase);
const budgetRepo = new BudgetRepository(budgetBase);
const recurringRepo = new RecurringRepository()
const periods = new BudgetPeriods(budgetRepo, categoryBudgets, reportRepository)
const projectSettingRepo = new ProjectSettingRepository(projectSettingBase);
const cashboxSettingRepo = new CashboxSettingRepository(cashboxSettingBase);
const userSettingRepo = new UserSettingRepository(userSettingBase);

const settingRepo = new SettingRepository(settingBase);
const settingGroupRepo = new SettingGroupRepository(settingGroupBase)
const transactionRepo = new TransactionRepository(transactionBase);
const transactionTagRepo = new TransactionTagRepository(transactionTagBase);

const eventRepository = new EventRepository(eventBase);

// services
const cacheService = new CacheService(getRedis());
const notificationService = new NotificationService(telegram, i18n);

const userService = new UserService(userRepo, codes, mail, identityRepository, botUsername);
const authService = new AuthService(userService);
const registerService = new RegisterService(codes, userService, mail, identityRepository);

const projectSummaryService = new ProjectSummaryService(transactions, summaryAccess, summaryQueries)
const projectService = new ProjectService(projectRepo, cacheService);

const memberRoleService = new MemberRoleService(memberRoleRepo);
const assistantPreferences = new PreferenceRepository()
const memberService = new MembershipService(memberRepo, projectService, memberRoleService, cacheService, transactions, assistantPreferences)
const inviteService = new ProjectInviteService(codes, userService, memberService, projectService, mail, acceptanceRepository)

const cashboxService = new CashboxService(cashboxRepo, projectService, cacheService);

const budgetService = new BudgetService(budgetRepo, projectService, budgetAccountRepository, reportRepository, transactions, budgetNotifications)

const cashboxSettingValuesService = new CashboxSettingValuesService(cashboxSettingRepo, projectService, cacheService);
const projectSettingValuesService = new ProjectSettingValueService(projectSettingRepo, projectService, cacheService);
const userSettingValuesService = new UserSettingValuesService(userSettingRepo);

const cashboxSettingService = new SettingService(settingRepo, cashboxService, cashboxSettingValuesService);
const projectSettingService = new SettingService(settingRepo, projectService, projectSettingValuesService);
const userSettingService = new SettingService(settingRepo, userService, userSettingValuesService);

const projectSettingGroupService = new SettingGroupService(settingGroupRepo, projectService)
const cashboxSettingGroupService = new SettingGroupService(settingGroupRepo, cashboxService)
const userSettingGroupService = new SettingGroupService(settingGroupRepo, userService)

const monitoringService = new MonitoringService(userService, projectService, cashboxService, cashboxSettingService, projectSettingService, notificationService)

const transactionService = new TransactionService(transactionRepo, projectService, cacheService, reportRepository, historyRepository);
const transactionTagService = new TransactionTagService(transactionTagRepo, projectService);
const favorites = new FavoriteService(projectService, favoriteRepository, transactions)
const operationRepo = new OperationRepository(db)
const operationAlerts = new OperationAlerts(operationRepo, transactions, summaryAccess, subscriptionRepository)
const transferService = new TransferService(projectService, ledgerRepository, favorites, transactions, classificationService, budgetNotifications, operationAlerts)

const eventService = new EventService(eventRepository);

const snapshotService = new SnapshotService(transactions, snapshotRepository, summaryAccess, summaryQueries, userService)

const assistant = new AssistantPreferences(summaryAccess, assistantPreferences)
const ruleRepository = new RuleRepository()
const assistantFacts = new FactsRepository()
const assistantCommands = new CommandRepository()
const assistantFeedback = new FeedbackRepository()
const recommendations = new RecommendationService(assistantFeedback, assistantFacts)
const assistantSignals = new SignalRepository()
const assistantAnalysis = new AnalysisService(transactions, assistant, assistantFacts, observations, assistantSignals, ruleRepository)
const runs = new RunRepository()
const assistantDelivery = new DeliveryService(transactions, new AssistantDeliveryRepository(), assistantAnalysis, i18n, () => new Date())
const assistantRunner = new AnalysisRunner(transactions, jobService, assistant, assistantAnalysis, runs, recommendations, assistantDelivery, () => new Date())
const assistantQueries = new QueryRepository()
const assistantApi = new AssistantApi(
    transactions, assistant, assistantPreferences, assistantQueries, assistantCommands, assistantRunner, runs,
    assistantAnalysis, new QuestionService(assistantFacts, assistantQueries), assistantFeedback,
    recommendations, assistantFacts, () => new Date()
)
export const container = {
    assistantRules: new RuleService(transactions, projectService, summaryAccess, ruleRepository, assistantFacts, assistantCommands, assistantSignals),
    assistantApi, assistantDelivery,
    assistant, assistantAnalysis, assistantRunner, recommendations,
    budgetNotifications,
    conflictNotices: new ConflictNotices(new ConflictRepository(db), transactions, i18n),
    recurring: new RecurringBudgetService(recurringRepo, transactions, projectService, summaryAccess, alertRepository, periods),
    recurringRunner: new RecurringRunner(recurringRepo, transactions, summaryAccess, alertRepository, periods, jobService),
    budgetDelivery: new BudgetDeliveryService(new BudgetDeliveryRepository(db), alertRepository, transactions, summaryAccess, userService, i18n),
    categoryBudgets: new CategoryBudgetService(projectService, summaryAccess, transactions, categoryBudgets, budgetNotifications),
    session: (jwt: ConstructorParameters<typeof AuthTokenService>[0]) =>
        new SessionService(cacheService, new AuthTokenService(jwt)),
    cookies: (cookie: ConstructorParameters<typeof AuthCookieService>[0]) => new AuthCookieService(cookie),
    subscriptions,
    operationAlerts,
    operationWorker: new OperationWorker(operationRepo, transactions, summaryAccess, userService, i18n),
    entryAccess: new EntryAccess(entryRepository, userService, projectService),
    snapshotService,
    dailyDelivery: new DailyDeliveryService(deliveryRepository, dailyQueue, snapshotService, projectService),
    balance: new BalanceService(balanceRepository, userService, cacheService, monitoringService),
    monitoringService,
    cacheService,

    userService,
    authService,
    registerService,
    projectService,
    projectSummaryService,
    financialAnalytics: new FinancialAnalyticsService(transactions, summaryAccess, analyticsQueries),
    cashboxService,
    budgetService,
    transactionService,
    favorites,
    catalog: new CatalogService(projectService, catalogRepository, transactions),
    transactionTagService,
    transferService,
    memberService,
    inviteService,
    projectSettingService,
    cashboxSettingService,
    userSettingService,
    projectSettingGroupService,
    cashboxSettingGroupService,
    userSettingGroupService,
    handlers: new HandlersRegister(new DeactivateExpiredEvent(budgetAccountRepository)),
    eventService
};
