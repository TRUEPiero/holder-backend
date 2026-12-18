import {Elysia, t} from 'elysia';
import { schema } from './schemas';
import { deriveUser } from '@plugins/deriveUser';
import { container } from '../../../../containers';

const {userService} = container;

export const UserController = new Elysia({
    prefix: '/user'
})
.post('/password/reset/send', ({ body, request, server }) =>
    userService.sendResetPassword(body.email, server?.requestIP(request)?.address ?? 'unknown'), schema.sendReset)

.post('/password/reset/check', ({ body }) =>
    userService.checkResetPassword(body.email, body.verify_code, body.password), schema.resetPassword)

.derive(deriveUser)

.get('/telegram', ({ user, set }) => {
    set.headers['cache-control'] = 'no-store'
    return { data: userService.telegramStatus(user) }
}, schema.telegramStatus)

.delete('/telegram', async ({ user }) => ({
    data: await userService.unlinkTelegram(user)
}), schema.unlinkTelegram)

.post('/telegram/link', async ({ user, body, set }) => {
    set.headers['cache-control'] = 'no-store'
    return { data: await userService.telegramLink(user, body.confirmReplacement === true) }
}, schema.telegramLink)

.get('/me', async ({user}) => {
    return {data: user.response()}
}, schema.getUser)

.patch('/', async({user, body}) => { 
    const entity = await userService.update(user, body);
    return {data: entity.response()}
}, schema.updateUser)
