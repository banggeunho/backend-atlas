import { createPayment } from './payment.mjs';

const [port, replyMs, idleMs] = process.argv.slice(2).map(Number);
createPayment({ replyMs, idleMs }).listen(port, '0.0.0.0', 4_096, () => console.log('ready'));
