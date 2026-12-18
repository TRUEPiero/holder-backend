import { parseMoney } from '../cashbox/entities/Money'
import { Elysia, t } from 'elysia'
import { schema } from './schemas';
import { deriveUser } from '@plugins/deriveUser';
import { container } from '../../../../containers';

const {transactionService, transferService } = container

export const TransactionController = new Elysia({
    prefix: 'project/:pid/cashbox/:cid/transaction'
})
.onParse(parseMoney)
.derive(deriveUser)

.get('/', async({params: {pid, cid}, query, user}) => {
    return transactionService.getByFilter(pid, cid, query, user)
}, schema.getByCashbox)

.get('/tags', async({params: {pid, cid}, query, user}) => {
    const transactionTags = await transactionService.getGroupedByTags(pid, cid, query, user);
    return {data: transactionTags}
},schema.getTags)

.post('/transfer', async({headers, params: {pid, cid}, body, user}) => {
    const transaction = await transferService.transferMoneyBetweenCashbox(pid, cid, body, user, headers['idempotency-key']);
    return {data: transaction}
}, schema.transfer)

.post('/external', async({headers, params: {pid, cid}, body, user}) => {
    const transaction = await transferService.transferWithExternal(pid, cid, body, user, headers['idempotency-key'])
    return {data: transaction}
}, schema.external)

.patch('/:tid/classification', async ({ params, user, body }) => ({
    data: await transferService.classify(params.pid, params.cid, params.tid, user, body)
}), schema.classify)

.post('/:tid/cancel', async({headers, params: {pid, cid, tid}, user}) => {
    const transaction = await transferService.cancelTransaction(tid, user, cid, pid, headers['idempotency-key'])
    return {data: transaction}
}, schema.cancel)
