import { AppError, AccessDeniedError } from '@common/errors'
import db from '@common/prisma'
import { Confirmations } from '../../common/services/confirmation'
import { MailService } from '../../lib/mail'
import { AlreadyExistError, NotCreatedError, NotFoundError, NotUpdatedError } from "@common/errors";
import { UserRepository } from "./repository";
import { UserEntity } from "./entities/User";
import { hashPassword } from "../../lib/password";
import { CreateData, UpdateData } from "./types";
import { SettingsOwner } from "../../../../project/src/interfaces/SettingsOwner";
import { SettingTargets } from "@shared-types/index";

type TelegramFilter = {
    telegramId?: number | string,
    telegram?: string
}

export class UserService implements SettingsOwner {
    
    constructor(private repo: UserRepository, private codes: Confirmations, private mail: MailService) {}

    public async getById(id: number, actor?: UserEntity) {
        if (actor && id !== actor.getId()) throw new AccessDeniedError()
        const user = await this.repo.findDetailed(id);
        if(!user) throw new NotFoundError('USER')
        return user;
    }

    public async getUserByEmail(email: string) {
        const filter = {
            email
        }

        const user = await this.repo.findByFilter(filter);
        if(!user) throw new NotFoundError('USER')
        return user;
    }

    public async getTelegramUser(params: TelegramFilter) {
        const {telegramId, telegram} = params;

        const filter = {
            OR: [
                {telegramId},
                {telegram}
            ],
            
        }

        const user = await this.repo.findByFilter(filter);
        return user
    }

    public async exist(email: string) {
        const filter = {
            email
        }

        const user = await this.repo.findByFilter(filter);
        if(user) throw new AlreadyExistError('USER');
        return user;
    }

    public async create(data: CreateData) {
        const createData = {
            ...data,
            password: await hashPassword(data.password)
        }

        const created = await this.repo.create(createData);
        if(!created) throw new NotCreatedError('USER');

        return created;
    }

    public async update(user: UserEntity, data: UpdateData) {
        const updateData = await user.update(data)

        const updated = await this.repo.update(user.getId(), updateData);
        if(!updated) throw new NotUpdatedError('USER');

        return updated;
    }

    async telegramLink(user: UserEntity, replace: boolean) {
        if (user.getTelegramId() && !replace) throw new AppError('CONFIRM_REPLACEMENT', 409)
        const id = user.getId()
        let token = ''
        await this.codes.issue({ purpose: 'telegram', address: 'tg:' + id }, 'user:' + id,
            async code => { token = id + '_' + code }, user.sessionVersion)
        return { token }
    }

    async bindTelegram(token: string, telegramId: string, username?: string) {
        const match = /^([1-9]\d{0,9})_([A-Za-z0-9_-]{43})$/.exec(token)
        if (!match || !telegramId) throw new AppError('INVALID_CONFIRMATION', 422)
        const id = Number(match[1])
        await this.codes.consume({ purpose: 'telegram', address: 'tg:' + id }, match[2], async (tx, sessionVersion) => {
            const changed = await tx.user.updateMany({
                where: { id, sessionVersion },
                data: { telegramId, telegram: username ?? null }
            })
            if (!changed.count) throw new AppError('INVALID_CONFIRMATION', 422)
            await tx.dailySubscription.updateMany({
                where: { userId: id, recipient: { not: telegramId }, enabled: true },
                data: { enabled: false, nextRunAt: null, revision: { increment: 1 } }
            })
        })
        return this.getById(id)
    }

    async sendResetPassword(email: string, source: string) {
        const user = await this.repo.findByFilter({ email })
        return this.codes.issue({ purpose: 'reset', address: email }, source, async code => {
            if (user) await this.mail.send(email, 'Восстановление пароля Holder', code)
        }, user?.sessionVersion ?? -1)
    }

    async checkResetPassword(email: string, code: string, password: string) {
        return this.codes.consume({ purpose: 'reset', address: email }, code, async (tx, sessionVersion) => {
            const hash = await hashPassword(password)
            const changed = await tx.user.updateMany({
                where: { email, sessionVersion },
                data: { password: hash, sessionVersion: { increment: 1 }, telegramId: null, telegram: null }
            })
            if (!changed.count) throw new NotFoundError('VERIFY')
            await tx.dailySubscription.updateMany({
                where: { user: { email }, enabled: true },
                data: { enabled: false, nextRunAt: null, revision: { increment: 1 } }
            })
            return true
        })
    }

    public getSettingTarget(): SettingTargets {
        return 'user';
    }
}
