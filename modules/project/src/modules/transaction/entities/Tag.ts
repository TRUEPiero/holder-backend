import type { TransactionTag, Transaction } from '@prisma/client'
import { Entity } from "../../../interfaces/Entity";

export class TransactionTagEntity extends Entity {
    private title: string;
    private transactions: Transaction[];

    constructor(params: TransactionTag & { transactions?: Transaction[] }) {
        super(params);
        this.title = params.title;
        this.transactions = params.transactions ?? [];
    }

    public response() {
        return {
            id: this.id,
            title:this.title,
            transactions: this.transactions
        }
    }
}
