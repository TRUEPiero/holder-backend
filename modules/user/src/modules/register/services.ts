import type { IdentityRepository } from '../user/repositories/identity'
import { MailService } from "../../lib/mail"
import { UserService } from "../user/services"
import { Confirmations } from "../../common/services/confirmation"
import { hashPassword } from "../../lib/password"
import type { RegisterData } from "./types"

export class RegisterService {
    constructor(private codes: Confirmations, private users: UserService, private mail: MailService,
        private readonly identity: IdentityRepository) {}

    async sendVerify(email: string, source: string) {
        await this.users.exist(email)
        return this.codes.issue({ purpose: 'register', address: email }, source,
            code => this.mail.send(email, 'Регистрация в Holder', code))
    }

    checkVerify(email: string, code: string) {
        return this.codes.verifyRegistration(email, code)
    }

    async registerNewUser({ email, name, password, verify_code }: RegisterData) {
        const hash = await hashPassword(password)
        const user = await this.codes.consume({ purpose: 'signup', address: email }, verify_code,
            tx => this.identity.register(tx, email, name, hash))
        return this.users.getById(user.id)
    }
}
