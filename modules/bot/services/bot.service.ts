import { AbortController } from 'abort-controller'
import {Bot, InputFile} from 'grammy';
import { BotContext } from '../core/context';

export class BotService {
    constructor(private readonly bot: Bot<BotContext>) {}

    username() {
        return this.bot.isInited() ? this.bot.botInfo.username : null
    }

    async sendMessage(chat_id: number | string, text: string, options?: any) {
        await this.bot.api.sendMessage(chat_id, text, options);
    }

    async sendDaily(recipient: string, text: string) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 15000)
        try {
            await this.bot.api.sendMessage(recipient, text, {
                link_preview_options: { is_disabled: true }
            }, controller.signal)
        } finally {
            clearTimeout(timer)
        }
    }

    async editMessage(chat_id: number | string, message_id: number, text: string, options?: any) {
        await this.bot.api.editMessageText(chat_id, message_id, text, options);
    }

    async deleteMessage(chat_id: number | string, message_id: number) {
        await this.bot.api.deleteMessage(chat_id, message_id);
    }

    async sendPhoto(chat_id: number | string, photo: string | InputFile, options?: any) {
        await this.bot.api.sendPhoto(chat_id, photo, options);
    }

    async sendVideo(chat_id: number | string, video: string | InputFile, options?: any) {
        await this.bot.api.sendVideo(chat_id, video, options);
    }

    async getChat(chat_id: number | string) {
        const chat = await this.bot.api.getChat(chat_id);
        return chat;
    }
}
