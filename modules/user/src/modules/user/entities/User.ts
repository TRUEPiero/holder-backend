import { Entity, SettingTarget } from "../../../../../project/src/interfaces/Entity";
import { hashPassword } from "../../../lib/password";
import { EntityParams, UpdateData, UpdateDataRepo } from "../types";

export class UserEntity extends SettingTarget {
    readonly sessionVersion: number
    private name: string;   
    private password: string;
    private status: string;   
    private email: string; 
    private telegram: string;
    private telegramId: string;

    constructor(params: EntityParams) {
        super(params)
        this.sessionVersion = params.sessionVersion
        this.name = params.name
        this.password = params.password
        this.status = params.status
        this.email = params.email
        this.telegram = params.telegram
        this.telegramId = params.telegramId
        this.settings = params.settings || []
    }

    public getName() {
        return this.name
    }

    public getEmail() {
        return this.email
    }

    public getTelegram() {
        return this.telegram
    }

    public getTelegramId() {
        return this.telegramId
    }

    public getPassword() {
        return this.password;
    }

    public getLocale(): string {
        const localeSetting = this.getSettingByCode('locale');
        return localeSetting ? localeSetting.value as string : 'ru';
    }

    public async update(data: UpdateData): Promise<UpdateDataRepo> {
        const changes: UpdateDataRepo = {}
        if (data.name) changes.name = data.name
        if (data.password) {
            changes.password = await hashPassword(data.password)
            changes.sessionVersion = { increment: 1 }
        }
        return changes
    }

    public response() {
        return {
            id: this.id,
            name: this.name,
            status: this.status,
            email: this.email,
            telegram: this.telegram,
            telegramId: this.telegramId,
            settings: this.formatSettings()
        }
    }
}
