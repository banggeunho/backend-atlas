import { call, open, settled, sleep } from './lib.mjs';

const CLIENTS = 40;
const MESSAGES = 10;
const TRANSPORTS = { '기본': {}, 'websocket만': { transports: ['websocket'] } };

const unknownSid = async () => {
  const counts = await Promise.all(['s1', 's2'].map((s) => call(`http://${s}:3000/errors`)));
  return counts.reduce((sum, c) => sum + (c['Session ID unknown'] ?? 0), 0);
};

for (const [label, options] of Object.entries(TRANSPORTS)) {
  const sockets = [];
  const before = await unknownSid();
  for (let i = 0; i < CLIENTS; i += 1) {
    const socket = open('http://lb', { reconnection: false, ...options });
    await settled(socket);
    sockets.push(socket);
  }
  await sleep(1500);
  const alive = sockets.filter((s) => s.connected);
  await call(`http://s1:3000/emit?count=${MESSAGES}`);
  await sleep(1000);
  const received = sockets.reduce((sum, s) => sum + s.seen.length, 0);
  const sidErrors = (await unknownSid()) - before;
  console.log([process.env.LB_LABEL, label, process.env.ADAPTER, `${alive.length}/${CLIENTS}`, `${sidErrors}`, `${received}/${alive.length * MESSAGES}`].join('\t'));
  sockets.forEach((s) => s.close());
  await sleep(300);
}
