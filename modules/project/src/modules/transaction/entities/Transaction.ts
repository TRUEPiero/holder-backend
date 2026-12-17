import { Entity } from "../../../interfaces/Entity";
import { Transaction, TransactionTypes } from "../types";

export class TransactionEntity extends Entity {
    private amount: Transaction['amount'];
    private description: string;
    private type: TransactionTypes;
    private tagId: number | null;
    private tag: Exclude<Transaction['tag'], undefined>;
    private authorId: number;
    private cashboxId: number;
    private createdAt: Date;

    constructor(params: Transaction) {
        super(params)
        this.amount = params.amount;
        this.description = params.description || '';
        this.type = params.type;
        this.tagId = params.tagId;
        this.tag = params.tag || null;
        this.authorId = params.authorId;
        this.cashboxId = params.cashboxId;
        this.createdAt = params.createdAt;
    }

    public getType() {
        return this.type
    }

    public getCreatedAt() {
        return this.createdAt
    }

    public getTag() {
        return this.tag
    }

    public getAmount() {
        return this.amount
    }

    public response() {
        return {
            id: this.id,
            amount: this.amount,
            cashboxId: this.cashboxId,
            authorId: this.authorId,
            description: this.description,
            type: this.type,
            tagId: this.tagId,
            tag: this.tag,
            author: {},
            cashbox: {},
            createdAt: this.createdAt,
        }
    }
}
