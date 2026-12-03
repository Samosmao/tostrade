import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

const beforeSignals = await prisma.aiSignal.count();
const beforeOrders = await prisma.autoTradeOrder.count();
const openSignals = await prisma.aiSignal.findMany({ where: { closedAt: null }, select: { id: true, symbol: true, timeframe: true, direction: true, status: true, createdAt: true } });
const activeOrders = await prisma.autoTradeOrder.findMany({ where: { status: { in: ['QUEUED', 'SENT', 'OPEN'] } }, select: { id: true, accountId: true, symbol: true, side: true, status: true, createdAt: true } });

console.log('--- before ---');
console.log('AiSignal total:', beforeSignals, '| still open (kept):', openSignals.length);
console.log('AutoTradeOrder total:', beforeOrders, '| still active (kept):', activeOrders.length);
if (openSignals.length) console.log('open signals kept:', JSON.stringify(openSignals, null, 2));
if (activeOrders.length) console.log('active orders kept:', JSON.stringify(activeOrders, null, 2));

const delSignals = await prisma.aiSignal.deleteMany({ where: { closedAt: { not: null } } });
const delOrders = await prisma.autoTradeOrder.deleteMany({ where: { status: { notIn: ['QUEUED', 'SENT', 'OPEN'] } } });

console.log('--- deleted ---');
console.log('AiSignal rows deleted:', delSignals.count);
console.log('AutoTradeOrder rows deleted:', delOrders.count);

console.log('--- after ---');
console.log('AiSignal remaining:', await prisma.aiSignal.count());
console.log('AutoTradeOrder remaining:', await prisma.autoTradeOrder.count());

await prisma.$disconnect();
