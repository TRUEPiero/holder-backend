import {Context, SessionFlavor} from 'grammy';
import type { ScenesFlavor, ScenesSessionData } from 'grammy-scenes';
import { EntityData, Step } from '../types';
import { I18nFlavor } from '@grammyjs/i18n';

export type SessionData = {
    assistant?: import('../assistant').AssistantMenu
    recurring?: import('../recurring/menu').Menu
    alerts?: import('../budget-notifications/menu').AlertMenu
    favorites?: import('../favorites/state').Menu
    daily?: { projectId: number, revision: number, nonce: string, time: string, zone: string, editing: boolean, preview?: boolean }
    user_id: number
    project_id: number
    cashbox_id: number
    transaction_id: number
    member_id: number
    history: Step[]
    entityData: EntityData
} & ScenesSessionData

export type BotContext = Context & SessionFlavor<SessionData> & ScenesFlavor & I18nFlavor;
