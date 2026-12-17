import { CacheService } from "@services/CacheService";
import { AuthTokenService } from "./token";
import { UserEntity } from "../../modules/user/entities/User";
import { UnautorizedError } from "@common/errors";

export class SessionService {
    constructor(
        private cache: CacheService,
        private tokenService: AuthTokenService,
    ) {}

    public async create(user: UserEntity) {
        const jti = crypto.randomUUID();

        const access = await this.tokenService!.generateAccess(user);
        const refresh = await this.tokenService!.generateRefresh(user, jti);

        await this.setCache(jti, user);

        return {access, refresh};
    } 

    public async refresh(oldJti: string, user: UserEntity) {
        const userId = await this.cache.getDel(`refresh:${oldJti}`);

        if (userId !== user.getId()) {
            throw new UnautorizedError();
        }
        
        const newJti = crypto.randomUUID();
        const access = await this.tokenService.generateAccess(user);
        const refresh = await this.tokenService.generateRefresh(user, newJti);

        await this.setCache(newJti, user);
        return { access, refresh, jti: newJti };
    }

    public async revoke(jti: string) {
        await this.cache.del(`refresh:${jti}`);
    }

    private async setCache(jti: string, user: UserEntity) {
        await this.cache.set(
            `refresh:${jti}`,
            user.getId(),
            60 * 60 * 24 * 30
        );
    }
}
