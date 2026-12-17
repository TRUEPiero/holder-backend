import db from '@common/prisma'
import { hashPassword } from '../src/lib/password'

const password = process.env.DEMO_PASSWORD
if (process.env.NODE_ENV !== 'development' || !password || password.length < 16) {
    throw new Error('Demo requires development and DEMO_PASSWORD (16+ characters)')
}
await db.user.create({
    data: {
        email: 'demo@example.test', name: 'Demo', status: 'trial',
        password: await hashPassword(password)
    }
})
await db.$disconnect()
