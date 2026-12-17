import { createTransport } from 'nodemailer'

export class MailService {
    async send(email: string, subject: string, code: string) {
        const host = process.env.SMTP_HOST || 'smtp.yandex.ru'
        const port = Number(process.env.SMTP_PORT || 465)
        const secure = (process.env.SMTP_SECURE ?? 'true') === 'true'
        const user = process.env.SMTP_USER
        const pass = process.env.SMTP_PASSWORD
        const from = process.env.SMTP_FROM || user
        const local = ['mailpit', 'localhost', '127.0.0.1'].includes(host) &&
            process.env.ENV !== 'production' && process.env.NODE_ENV !== 'production'
        if (!from || !Number.isInteger(port) || port < 1 || port > 65535 ||
            (!local && (!user || !pass)) || (local && (user || pass))) throw Error('Invalid SMTP configuration')
        const smtp = createTransport({
            host, port, secure, requireTLS: !local && !secure,
            auth: user && pass ? { user, pass } : undefined,
            connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000
        })
        await smtp.sendMail({
            from: { name: 'Holder', address: from }, to: { name: '', address: email },
            subject, text: subject + '\nКод подтверждения: ' + code
        })
    }
}
