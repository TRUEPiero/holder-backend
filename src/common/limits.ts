export function positiveInt(name: string, fallback: number, max = 86400) {
    const value = Number(process.env[name] ?? fallback)
    if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Invalid ' + name)
    return value
}
