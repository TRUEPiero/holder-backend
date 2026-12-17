import db from "@common/prisma";
import type { Prisma } from '@prisma/client'
import fs from 'fs';

type SettingType = 'enum' |'string' |'number' |'boolean' |'float'

type Setting = {
    code: string
    type: SettingType
    values: Prisma.InputJsonValue[]
    value: Prisma.InputJsonValue
    title: string
    description: String
    isDisable: boolean
    isRequired: boolean
    telegram: boolean
    groupId: number
}

type Group = {
    code: string
    title: string
    description: string,
    target: 'project' | 'cashbox' | 'user',
    settings: Setting[]
}

function getJsonObject() {
    const filePath = `./modules/project/migrations/json/project_setting.json`;
    const content = JSON.parse(fs.readFileSync(filePath, 'utf-8'));

    return content
}

export async function initializeSettings() {
    const conflicts: string[] = []
    await db.$transaction(async db => {
        await db.$executeRaw`LOCK TABLE setting_group IN SHARE ROW EXCLUSIVE MODE`
        const groups: Group[] = getJsonObject();

        for(const group of groups) {
            const createdGroup = await db.settingGroup.findFirst({where: {code: group.code, target: group.target}}) ?? await db.settingGroup.create({
                data: {
                    code: group.code,
                    title: group.title,
                    description: group.description,
                    target: group.target
                }
            })

            for(const setting of group.settings) {
                const key = { code: setting.code, target: group.target }
                const existing = await db.settingDefinition.findUnique({where: {code_target: key}})
                if (group.target === 'project' && ['number', 'string'].includes(setting.code)) {
                    if (existing) conflicts.push(setting.code)
                    continue
                }
                if (existing) continue
                await db.settingDefinition.create({
                    data: {
                        code: setting.code,
                        title: setting.title,
                        type: setting.type,
                        target: group.target,
                        group: {
                            connect: {
                                id: createdGroup.id
                            }
                        },
                        isDisabled: setting.isDisable,
                        isRequired: setting.isRequired,
                        isTelegram: setting.telegram,
                        value: setting.value,
                        values: setting.values,
                    }
                })
            }
        }
    })
    return conflicts
}

if (import.meta.main) {
    for (const code of await initializeSettings()) console.warn('Preserved existing project setting', code)
    await db.$disconnect()
}
