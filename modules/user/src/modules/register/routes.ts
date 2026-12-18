import { Elysia } from 'elysia';
import { jwtPlugin } from '@plugins/jwt';
import { schema } from './schemas';
import { container } from '../../../../containers';

const { registerService } = container;

export const RegisterController = new Elysia({
    prefix: '/register'
})
.use(jwtPlugin)

.post('/', async({body, jwt, cookie, set}) => {
    set.headers['content-type'] = 'application/json';
    
    const user = await registerService.registerNewUser(body)

    const sessionService = container.session(jwt);
    const { access, refresh } = await sessionService.create(user);
    
    const cookieService = container.cookies(cookie);
    cookieService.setAccess(access);
    cookieService.setRefresh(refresh);

    return {data: user.response()}
}, schema.register)

.post('/send', async({body: {email}, server, request}) => {
    return await registerService.sendVerify(email, server?.requestIP(request)?.address ?? "unknown");
}, schema.sendVerify)

.post('/check', async({body: {email, verify_code}}) => {
    const verify = await registerService.checkVerify(email, verify_code)

    return {data: verify}
}, schema.checkVerify)


