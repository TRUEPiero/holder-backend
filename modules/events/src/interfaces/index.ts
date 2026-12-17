interface EventHandler {
    execute(tx: import('@prisma/client').Prisma.TransactionClient): Promise<void>
} 

export {
    EventHandler
}
