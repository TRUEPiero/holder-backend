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

const codes = new Confirmations();
const mail = new MailService();

// bases
const userBase = new DirectoryService<'user'>('user', []);

const projectBase = new DirectoryService<'project'>('project', ['owner']);
const memberRoleBase = new DirectoryService<'memberRole'>('memberRole', [])
const memberBase = new DirectoryService<'projectMember'>('projectMember', ['user', 'project']);
const cashboxBase = new DirectoryService<'cashbox'>('cashbox', ['project']);
const budgetBase = new DirectoryService<'cashboxBudget'>('cashboxBudget', ['cashbox'])
const settingBase = new DirectoryService<'settingDefinition'>('settingDefinition', []);
const settingGroupBase = new DirectoryService<'settingGroup'>('settingGroup', []);
const userSettingBase = new DirectoryService<'userSettings'>('userSettings', []);
const projectSettingBase = new DirectoryService<'projectSettings'>('projectSettings', []);
const cashboxSettingBase = new DirectoryService<'cashboxSettings'>('cashboxSettings', []);
const transactionBase = new DirectoryService<'transaction'>('transaction', ['cashbox', 'author', 'tag']);
const transactionTagBase = new DirectoryService<'transactionTag'>('transactionTag', []);

const eventBase = new DirectoryService<'events'>('events', []);

// repos
const userRepo = new UserRepository(userBase);

const projectRepo = new ProjectRepository(projectBase);
const memberRoleRepo = new MemberRoleRepository(memberRoleBase)
const memberRepo = new MembershipRepository(memberBase);
const cashboxRepo = new CashboxRepository(cashboxBase);
const budgetRepo = new BudgetRepository(budgetBase);
const projectSettingRepo = new ProjectSettingRepository(projectSettingBase);
const cashboxSettingRepo = new CashboxSettingRepository(cashboxSettingBase);
const userSettingRepo = new UserSettingRepository(userSettingBase);

const settingRepo = new SettingRepository(settingBase);
const settingGroupRepo = new SettingGroupRepository(settingGroupBase)
const transactionRepo = new TransactionRepository(transactionBase);
const transactionTagRepo = new TransactionTagRepository(transactionTagBase);

const eventRepository = new EventRepository(eventBase);

// services
const cacheService = new CacheService();
const notificationService = new NotificationService();

const userService = new UserService(userRepo, codes, mail);
const authService = new AuthService(userService);
const registerService = new RegisterService(codes, userService, mail);

const projectSummaryService = new ProjectSummaryService(db)
const projectService = new ProjectService(projectRepo, cacheService);

const memberRoleService = new MemberRoleService(memberRoleRepo);
const memberService = new MembershipService(memberRepo, projectService, memberRoleService,cacheService);
const inviteService = new ProjectInviteService(codes, userService, memberService, projectService, mail)

const cashboxService = new CashboxService(cashboxRepo, projectService, cacheService);

const budgetService = new BudgetService(budgetRepo, projectService);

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

const transactionService = new TransactionService(transactionRepo, projectService, cacheService);
const transactionTagService = new TransactionTagService(transactionTagRepo, projectService);
const transferService = new TransferService(projectService);

const eventService = new EventService(eventRepository);

export const container = {
    monitoringService,
    cacheService,

    userService,
    authService,
    registerService,
    projectService,
    projectSummaryService,
    financialAnalytics: new FinancialAnalyticsService(db),
    cashboxService,
    budgetService,
    transactionService,
    favorites: new FavoriteService(projectService),
    catalog: new CatalogService(projectService),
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
    eventService
};
