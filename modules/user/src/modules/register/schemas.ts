import { errorSchema } from "@schemas/error";
import { ResponseObject } from "../../common/types/user";
import { t } from "elysia";

export const schema = {
    register: {
        body: t.Object({
            name: t.String(),
            email: t.String({ format: 'email', maxLength: 254 }),
            password: t.String(),
            verify_code: t.String()
        }),
        detail: {
            description: 'Регистрация',
            tags: ['Регистрация']
        },
        response: {
            200: ResponseObject,
            ...errorSchema
        }
    },
    sendVerify: {
        body: t.Object({
            email: t.String({ format: 'email', maxLength: 254 }),
        }),
        detail: {
            description: 'Регистрация',
            tags: ['Регистрация']
        },
        response: {
            200: t.Boolean(),
            ...errorSchema
        }
    },
    checkVerify: {
        body: t.Object({
            email: t.String({ format: 'email', maxLength: 254 }),
            verify_code: t.String()
        }),
        detail: {
            description: 'Регистрация',
            tags: ['Регистрация']
        },
        response: {
            200: t.Object({
                data: t.Object({
                    email: t.String({ format: 'email', maxLength: 254 }),
                    verifyToken: t.String()
                })
            }),
            ...errorSchema
        }
    }
}
