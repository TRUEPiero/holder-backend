import { NotFoundError } from "@common/errors";
import { MemberRoleRepository } from "../repositories/role";

export class MemberRoleService {
    constructor(
        private repo: MemberRoleRepository,
    ) {}

    assignable() {
        return this.repo.assignable()
    }

    async requireAssignable(id: number) {
        if (!id || !(await this.repo.assignable(id)).length) throw new NotFoundError('ROLE')
    }

    public async getDefault() {
        const filter = {
            isDefault: true
        };

        const role = await this.repo.findByFilter(filter);
        if(!role) throw new NotFoundError("MEMBER");
        return role;
    }

    public async getDetail() {
        const filter = {};
        const include = {
            permissions: true
        }

        const role = await this.repo.findByFilter(filter, include);

        if(!role) throw new NotFoundError("MEMBER");
        return role;
    }
}
