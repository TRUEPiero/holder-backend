

export class Event {
    private schedule: string;
    private entity: string;
    private action: string;

    constructor(params: Pick<import('@prisma/client').Events, 'schedule' | 'entity' | 'action'>) {
        this.schedule = params.schedule
        this.entity = params.entity
        this.action = params.action
    }

    getSchedule() {
        return this.schedule;
    }
    
    getKey() {
        return `${this.entity}.${this.action}`
    }
}
