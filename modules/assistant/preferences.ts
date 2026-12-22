export type ProfileKey = { userId: number, projectId: number }

export const personalDefaults = {
    zone: 'UTC', locale: 'ru', quietEnabled: true, quietStart: '22:00', quietEnd: '08:00',
    dailyLimit: 2, hideAmounts: false, revision: 0
}

export const projectDefaults = {
    enabled: false, strategy: 'control', weeklyEnabled: false,
    weeklyDay: 1, weeklyTime: '09:00', revision: 0,
    allowedTopics: ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10', 'D01'],
    urgentTypes: [] as string[],
    excludedCategoryIds: [] as number[]
}

// Revision zero denotes an implicit profile. Workers must check both generations.
export type PreferenceVersion = { personalRevision: number, projectRevision: number }

export function validZone(zone: string) {
    if (!/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(zone)) return false
    try {
        new Intl.DateTimeFormat('en', { timeZone: zone })
        return true
    } catch (error) {
        if (error instanceof RangeError) return false
        throw error
    }
}