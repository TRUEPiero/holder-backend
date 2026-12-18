import { AccessDeniedError } from "@common/errors";
import { UserEntity } from "../../../user/src/modules/user/entities/User";

export type ProjectPermission =
  | "project:read"
  | "project:update"
  | "project:delete"
  | "cashbox:read"
  | "cashbox:create"
  | "cashbox:update"
  | "cashbox:delete"
  | "budget:create"
  | "budget:update"
  | "transaction:read"
  | "transaction:create"
  | "transaction:delete"
  | "member:read"
  | "member:invite"
  | "member:update"
  | "member:delete"
  | "settings:read"
  | "settings:update";

type ProjectActorRole = {
  name: string,
  permissions: string[]
};

// Authorization only needs the owner and the requesting member's role.
type ProjectAccess = {
  getOwner(): number
  getMembers(): { userId: number, user?: { id: number }, role: ProjectActorRole }[]
}

type authorizeMode = 'all' | 'any'

export class ProjectPolicy {
  static getMemberRole(
    project: ProjectAccess,
    user: Pick<UserEntity, 'getId'>
  ): ProjectActorRole | null {
    if (project.getOwner() === user.getId()) {
      return {
        name: 'owner',
        permissions: []
      };
    }

    const members = project.getMembers()
    const member = members?.find((m) => {
      const memberUserId = m.userId ?? m.user?.id;
      return memberUserId === user.getId();
    });

    return member?.role ?? null;
  }

  static can(
    project: ProjectAccess,
    user: Pick<UserEntity, 'getId'>,
    permission: ProjectPermission | ProjectPermission[],
    mode: authorizeMode
  ): boolean {
    const role = this.getMemberRole(project, user);
    if (!role) return false;
    if (role.name === 'owner') return true;

    const permissions = Array.isArray(permission) ? permission : [permission];
    
    return mode === 'all' 
      ? permissions.every(permission => role.permissions.includes(permission))
      : permissions.some(permission => role.permissions.includes(permission))
  }

  static authorize(
    project: ProjectAccess,
    user: Pick<UserEntity, 'getId'>,
    permission: ProjectPermission | ProjectPermission[],
    mode: authorizeMode = 'all'
  ): void {
    if (!this.can(project, user, permission, mode)) {
      throw new AccessDeniedError();
    }
  }
}

export type {
  authorizeMode
}
