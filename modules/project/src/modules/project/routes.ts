import { dailyGet, dailyPut, operationGet, operationPut } from './personal-contract'
import { analyticsSchema, parseAnalytics } from './analytics/contract'
import { parseExpenses, expenseSchema, parseSummary, summarySchema } from './summary/contract'
import {Elysia} from 'elysia';
import { deriveUser } from '@plugins/deriveUser';
import { schema } from './schemas';
import { container } from '../../../../containers';

const {projectService} = container;

export const ProjectController = new Elysia({
    prefix: '/project'
})
.derive(deriveUser)

.get('/', async({user, query: {page, limit}}) => {
    const projects = await projectService.getByUser(user, page, limit);
    return {data: projects}
}, schema.getAll)

.get('/:pid', async({params: {pid}, user}) => {
    const project = await projectService.authorize(pid, user, 'project:read');
    return {data: project.response()}
}, schema.detail)

.get('/:pid/analytics', async ({ params, query, user, set }) => {
    set.headers['cache-control'] = 'private, no-store'
    const filter = parseAnalytics(params.pid, query)
    return { data: await container.financialAnalytics.get(user, filter) }
}, analyticsSchema)

.get('/:pid/operation-notifications', ({ user, params, set }) => {
    set.headers['cache-control'] = 'private, no-store'
    return container.operationAlerts.settings(user.getId(), params.pid)
}, operationGet)
.put('/:pid/operation-notifications', ({ user, params, body }) =>
    container.operationAlerts.settings(user.getId(), params.pid, {
        version: body.version, enabled: body.subscriptions.length === 1
    }), operationPut)

.get('/:pid/daily-summary', ({ user, params, set }) => {
    set.headers['cache-control'] = 'private, no-store'
    return container.subscriptions.settings(user.getId(), params.pid)
}, dailyGet)
.put('/:pid/daily-summary', ({ user, params, body }) =>
    container.subscriptions.settings(user.getId(), params.pid, body), dailyPut)

.get('/:pid/summary/expenses', ({ params, query, user, set }) => {
    set.headers['cache-control'] = 'private, no-store'
    return container.projectSummaryService.expenses(user, parseExpenses(params.pid, query))
}, expenseSchema)

.get('/:pid/summary', async ({ params, query, user, set }) => {
    set.headers['cache-control'] = 'private, no-store'
    const filter = parseSummary(params.pid, query)
    const data = await container.projectSummaryService.get(user, filter)
    return { data }
}, summarySchema)

.post('/', async({user, body}) => {
    const project =  await projectService.create(user, body)
    return {data: project.response()}
}, schema.create)

.patch('/:pid', async({params: {pid}, user, body}) => {
    const project =  await projectService.update(pid, user,body);
    return {data: project.response()}
}, schema.update)

.delete('/:pid', async({params: {pid}, user}) => {
    const project =  await projectService.delete(pid, user)
    return {data: project.response()}
}, schema.delete)
