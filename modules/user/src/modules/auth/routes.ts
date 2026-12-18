import { Elysia } from 'elysia'
import { schema } from './schemas';
import { container } from '../../../../containers';
import { jwtPlugin } from '@plugins/jwt';
import { UnautorizedError } from '@common/errors';

const { authService, userService } = container;

export const AuthController = new Elysia({
    prefix: '/auth'
})
.use(jwtPlugin)

.post('/login', async ({ body: { email, password }, jwt, cookie, set }) => {
    set.headers['content-type'] = 'application/json';

    const user = await authService.login(email, password);

    const sessionService = container.session(jwt);
    const { access, refresh } = await sessionService.create(user);

    const cookieService = container.cookies(cookie);
    cookieService.setAccess(access)
    cookieService.setRefresh(refresh)

    return { data: user.response() }
}, schema.login)

.post('/refresh', async ({ jwt, cookie, set }) => {
    set.headers['content-type'] = 'application/json';

    const refreshToken: any = cookie['refresh_token']?.value;
    if (!refreshToken) throw new UnautorizedError();

    let payload = null;
    try {
        payload = await jwt.verify(refreshToken);
    } catch (error) {

        throw new UnautorizedError();
    }

    if (!payload || !payload.sub || !payload.jti) throw new UnautorizedError();

    const user = await userService.getById(Number(payload.sub));
    if ((payload.version ?? 0) !== user.sessionVersion) throw new UnautorizedError();
    const sessionService = container.session(jwt);

    const { access, refresh } = await sessionService.refresh(payload.jti, user);

    const cookieService = container.cookies(cookie);
    cookieService.setAccess(access);
    cookieService.setRefresh(refresh);

    return true;
}, schema.refresh)

.post('/logout', async ({ jwt, cookie, set }) => {
    set.headers['content-type'] = 'application/json';

    const refreshToken: any = cookie['refresh_token']?.value;

    if (refreshToken) {
        let payload = null;
        try {
            payload = await jwt.verify(refreshToken);
        } catch (error) {

            throw new UnautorizedError();
        }

        if (payload && payload?.jti) {
            const sessionService = container.session(jwt);
            await sessionService.revoke(payload.jti);
        }
    }

    const cookieService = container.cookies(cookie);
    cookieService.clear();

    return true;
}, schema.logout)

