// 핫키를 찾는 명령. 서버 1은 Valkey, 서버 2는 Redis다.
import { connect, outcome, report, sleep, urlOf } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';
import { fill, HOT, inTurns, pick, products, randomOf, valueOf } from './load.mjs';

const book = openChapter('redis/17-hot-keys');
const random = randomOf(17);
const [valkey, redis] = [await connect(), await connect({ url: urlOf(2) })];
const HOME = 'page:home';
for (const client of [valkey, redis]) {
  await fill(client, products, () => valueOf(random, 100));
  await client.set(HOME, valueOf(random, 50_000));
}
const send = (client, line) => client.sendCommand(line.split(' '));
const linesOf = (title) => book.codeOf(title).split('\n').filter((line) => line && !line.startsWith('#'));
const mixes = {
  half: () => (random() < 0.5 ? HOT : pick(random)),
  even: () => pick(random),
  big: () => { const r = random(); if (r < 0.01) return HOME; return r < 0.4 ? HOT : pick(random); },
};
// 멈추라고 할 때까지 계속 읽는다. gap은 한 번 보내고 쉬는 시간이다.
const keepReading = (client, mix, { size = 200, gap = 0 } = {}) => {
  const state = { on: true, sent: 0 };
  state.done = (async () => {
    while (state.on) {
      await Promise.all(Array.from({ length: size }, () => client.get(mixes[mix]())));
      state.sent += size;
      if (gap) await sleep(gap);
    }
  })();
  return state;
};
const setting = async (key, value) => valkey.configSet(key, String(value));
const keysIn = (rows) => rows.map((row) => row.key ?? row[1]);

const scenes = {
  // 기본 표본 1%로, 겹치지 않는 구간을 여러 번 읽는다.
  async valkey(mix, size = 200, gap = 0, times = 5) {
    const [on, get] = linesOf('Valkey에서 핫키 보기');
    const defaults = await valkey.configGet('hotkeys-*');
    const off = await send(valkey, get);
    await send(valkey, on);
    const load = keepReading(valkey, mix, { size: Number(size), gap: Number(gap) });
    const startedAt = Date.now();
    const lists = [];
    await sleep(1200);
    for (let i = 0; i < Number(times); i += 1) { await sleep(1200); lists.push(await send(valkey, get)); }
    load.on = false;
    await load.done;
    const perSecond = Math.round((load.sent * 1000) / (Date.now() - startedAt));
    await setting('hotkeys-top-k', 0);
    return { defaults, off, perSecond, raw: lists[0].slice(0, 2), lists: lists.map(keysIn) };
  },
  async redis(mix) {
    const [begin, stop, get] = linesOf('Redis에서 핫키 보기');
    await send(redis, begin);
    const load = keepReading(redis, mix);
    await sleep(2000);
    load.on = false;
    await load.done;
    await send(redis, stop);
    const [found] = await send(redis, get);
    const map = Array.isArray(found) ? Object.fromEntries(Array.from({ length: found.length / 2 }, (_, i) => [found[2 * i], found[2 * i + 1]])) : found;
    return { cpu: map['by-cpu-time-us'].slice(0, 6), net: map['by-net-bytes'].slice(0, 6), keys: Object.keys(map), sent: load.sent };
  },
  // 정책을 바꾼 뒤 읽기를 보낸다. 명령줄 도구는 시험이 부른다.
  async lfu(mix) {
    for (const client of [valkey, redis]) {
      await client.flushAll();
      await client.configSet('maxmemory-policy', 'allkeys-lfu');
      await fill(client, products, () => valueOf(random, 100));
      await inTurns(Array.from({ length: 20_000 }), () => client.get(mixes[mix]()));
    }
    return { policy: await valkey.configGet('maxmemory-policy') };
  },
  async wrongCommand() {
    return { onValkey: await outcome(send(valkey, linesOf('Redis에서 핫키 보기')[0])) };
  },
};
report(await scenes[process.argv[2]](...process.argv.slice(3)));
process.exit(0);
