// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 실행 시간은 서버가 남긴 느린 명령 기록에서만 읽는다.
import net from 'node:net';
import { connect, infoOf, report, sleep, waitUntil } from '../redis-common/client.mjs';
import { OLD, fill, fillWide, range, textOf } from './data.mjs';

const SESSIONS = 5;
const END = 'end-of-reply';

const encode = (args) => `*${args.length}\r\n${args.map((arg) => `$${Buffer.byteLength(arg)}\r\n${arg}\r\n`).join('')}`;
const lazyOf = async (client) => {
  const { lazyfreed_objects: freed, lazyfree_pending_objects: pending, used_memory: used } = await infoOf(client, 'memory');
  return { freed: Number(freed), pending: Number(pending), used: Number(used) };
};
const settled = (client) => waitUntil(async () => (await lazyOf(client)).pending === 0, '뒤에서 비우기가 끝남');

// 응답을 쌓지 않고 바이트만 센다. 뒤에 보낸 ECHO의 응답으로 끝을 안다.
const replyBytes = (args) => new Promise((resolve, reject) => {
  const socket = net.connect(6379, 's1');
  const end = `$${END.length}\r\n${END}\r\n`;
  let [bytes, tail] = [0, ''];
  socket.once('error', reject);
  socket.on('data', (data) => {
    bytes += data.length;
    tail = (tail + data.subarray(-end.length).toString('latin1')).slice(-end.length);
    if (tail !== end) return;
    socket.destroy();
    resolve(bytes - end.length);
  });
  socket.write(encode(args) + encode(['ECHO', END]));
});

const slowlog = async (client) => (await client.sendCommand(['SLOWLOG', 'GET', '-1'])).map(([, , usec, args]) => ({ name: args[0], usec: Number(usec) }));
const timed = async (client, args) => {
  await client.configSet('slowlog-log-slower-than', '0');
  await client.sendCommand(['SLOWLOG', 'RESET']);
  const bytes = await replyBytes(args);
  const { usec } = (await slowlog(client)).find(({ name }) => name === args[0]);
  await client.configSet('slowlog-log-slower-than', '10000');
  return { bytes, usec };
};

const isBusy = async (probe) => (await Promise.race([probe.ping(), sleep(4, 'busy')])) === 'busy';
// 응답을 읽지 않는 연결로 긴 명령을 보내고, 실행 중인 것을 본 뒤 다른 연결의 GET 다섯 개를 보낸다.
const pushBehind = async (client, args) => {
  const probe = await connect();
  const sessions = await Promise.all(range(SESSIONS).map(() => connect()));
  await client.mSet(range(SESSIONS).map((i) => [`session:${i}`, `user${i}`]));
  await client.sendCommand(['SLOWLOG', 'RESET']);
  const before = Number((await infoOf(client, 'memory')).used_memory);
  const socket = net.connect(6379, 's1');
  await new Promise((resolve, reject) => socket.once('connect', resolve).once('error', reject));
  socket.pause();
  const sentAt = performance.now();
  socket.write(encode(args));
  await waitUntil(() => isBusy(probe), `${args[0]}가 실행 중`);
  const answeredAt = await Promise.all(sessions.map((session, i) => session.get(`session:${i}`).then(() => performance.now() - sentAt)));
  const entries = await slowlog(client);
  const usec = entries.find(({ name }) => name === args[0]).usec;
  const { used_memory: after } = await infoOf(client, 'memory');
  const list = await client.sendCommand(['CLIENT', 'LIST']);
  const waiting = Math.max(...[...String(list).matchAll(/ omem=(\d+)/g)].map(([, bytes]) => Number(bytes)));
  socket.destroy();
  return { usec, during: answeredAt.filter((at) => at < usec / 1000).length, slow: entries.map(({ name }) => name), waiting, grown: Number(after) - before };
};

const KINDS = {
  bigHash: (client, key) => fill(client, key, 100_000),
  smallHash: (client, key) => fill(client, key, 50),
  listpack512: (client, key) => fill(client, key, 512),
  wide64: (client, key) => fillWide(client, key, 64),
  wide65: (client, key) => fillWide(client, key, 65),
  bigString: (client, key) => client.set(key, textOf(20_000_000)),
};
const removals = {
  del: (client, key) => client.del(key),
  unlink: (client, key) => client.unlink(key),
  // 아무도 읽지 않아도 주기 작업이 치운다.
  expire: async (client, key) => {
    await client.pExpire(key, 1);
    await waitUntil(async () => await client.dbSize() === 0, '만료된 키가 치워짐');
  },
};

const modes = {
  async load(count) {
    const client = await connect();
    await fill(client, OLD, Number(count));
    return { fields: await client.hLen(OLD), used: (await lazyOf(client)).used, usage: await client.memoryUsage(OLD), encoding: await client.objectEncoding(OLD), value: (await client.hGet(OLD, '42')).length };
  },
  async cost(...args) {
    return timed(await connect(), args);
  },
  async behind(...args) {
    return pushBehind(await connect(), args);
  },
  async lazy() {
    const client = await connect();
    const result = {};
    for (const [kind, make] of Object.entries(KINDS)) {
      result[kind] = {};
      for (const [how, remove] of Object.entries(removals)) {
        await client.flushAll('SYNC');
        await make(client, 'target');
        const before = await lazyOf(client);
        await remove(client, 'target');
        await settled(client);
        result[kind][how] = (await lazyOf(client)).freed - before.freed;
      }
    }
    return result;
  },
  // 두 명령을 한 연결로 함께 보내, 지운 바로 뒤의 메모리를 읽는다.
  async rightAfter(command) {
    const client = await connect();
    const before = await lazyOf(client);
    const [, exists, right] = await Promise.all([client.sendCommand([command, OLD]), client.exists(OLD), lazyOf(client)]);
    await settled(client);
    return { before, exists, right, later: await lazyOf(client) };
  },
};

const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
