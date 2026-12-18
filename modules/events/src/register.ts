import { EventHandler } from "./interfaces";

export class HandlersRegister {

    private handlers = new Map<string, EventHandler>();

    constructor(deactivate: EventHandler) {
        this.register([
            {key: 'budget.deactivateExpired',  handler: deactivate},
        ])
    }
    
    register(events: {key: string, handler: EventHandler}[]) {
        for(const event of events) {
            this.handlers.set(event.key, event.handler);
        }
    }

    get(key: string): EventHandler | undefined {
        return this.handlers.get(key);
    }
}
