// 큰 해시를 화면 단위의 키로 옮기는 동안 앱이 값을 바꾸고 지우는 장면. 코드는 원고에서 읽는다.
import { connect, infoOf, report, waitUntil } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';
import { OLD, fill, productOf, randomOf, range } from './data.mjs';

const book = openChapter('redis/07-big-keys');
const TITLES = { read: '화면에 보일 50개만 읽기', write: '옛 키와 새 키에 함께 쓰기', move: '조금씩 읽어 새 키로 옮기기', trim: '이미 커진 목록을 조금씩 줄이기' };
const NEW_KEYS = `${OLD}:*`;

const appOf = (client) => book.evaluate(TITLES.write, { client }, ['bucketOf', 'save', 'remove']);
const moverOf = (client, bucketOf) => book.evaluate(TITLES.move, { client, OLD, bucketOf }, ['MOVE']);
const memoryOf = async (client) => Number((await infoOf(client, 'memory')).used_memory);
const slowOf = async (client) => (await client.sendCommand(['SLOWLOG', 'GET', '-1'])).map(([, , , [name]]) => name);

const newKeys = async (client) => {
  const found = new Set();
  for await (const keys of client.scanIterator({ MATCH: NEW_KEYS, COUNT: 1_000 })) keys.forEach((key) => found.add(key));
  return [...found];
};
// 새 키를 모두 모아 옛 키의 상품과 하나씩 견준다. 100개 조각씩 읽는다.
const compare = async (client, bucketOf) => {
  const keys = await newKeys(client);
  const tally = { keys: keys.length, products: 0, wrong: 0, misplaced: 0, longest: 0 };
  const check = async (key) => {
    const moved = Object.entries(await client.hGetAll(key));
    const old = await client.hmGet(OLD, moved.map(([no]) => no));
    tally.products += moved.length;
    tally.longest = Math.max(tally.longest, moved.length);
    tally.wrong += moved.filter(([, value], i) => value !== old[i]).length;
    tally.misplaced += moved.filter(([no]) => bucketOf(Number(no)) !== key).length;
  };
  for (const at of range(Math.ceil(keys.length / 100))) await Promise.all(keys.slice(at * 100, at * 100 + 100).map(check));
  return { ...tally, old: await client.hLen(OLD) };
};

// 쪽을 읽은 뒤에 앱이 열 개를 바꾸고 열 개를 지운다. 그다음에 옮긴다.
const copies = {
  '읽어 둔 값을 HSET': (client, bucketOf, { field, value }) => client.hSet(bucketOf(field), field, value),
  '읽어 둔 값을 HSETNX': (client, bucketOf, { field, value }) => client.hSetNX(bucketOf(field), field, value),
};

const modes = {
  async race() {
    const client = await connect();
    const { bucketOf, save, remove } = await appOf(client);
    const fresh = '{"price":1}';
    const attempt = async (copy) => {
      await client.flushAll();
      await fill(client, OLD, 1_000);
      const { entries } = await client.hScan(OLD, '0', { COUNT: 100 });
      const [changed, removed] = [entries.slice(0, 10), entries.slice(10, 20)].map((part) => part.map(({ field }) => field));
      await Promise.all([...changed.map((no) => save(no, fresh)), ...removed.map((no) => remove(no))]);
      await copy(entries);
      const after = (fields) => Promise.all(fields.map((no) => client.hGet(bucketOf(no), no)));
      return { stale: (await after(changed)).filter((value) => value !== fresh).length, revived: (await after(removed)).filter((value) => value !== null).length, copied: entries.length };
    };
    const result = {};
    for (const [name, copyOne] of Object.entries(copies)) result[name] = await attempt((entries) => Promise.all(entries.map((entry) => copyOne(client, bucketOf, entry))));
    const { MOVE } = await moverOf(client, bucketOf);
    result['스크립트로 다시 읽어 옮김'] = await attempt((entries) => Promise.all(entries.map(({ field }) => client.eval(MOVE, { keys: [OLD, bucketOf(field)], arguments: [field] }))));
    return result;
  },
  // 옮기는 내내 다른 연결의 앱이 무작위로 바꾸고 지우고 새로 넣는다.
  async whole(count, seed) {
    const [client, app, screen] = [await connect(), await connect(), await connect()];
    await fill(client, OLD, Number(count));
    const before = await memoryOf(client);
    await client.sendCommand(['SLOWLOG', 'RESET']);
    const { bucketOf, save, remove } = await appOf(app);
    const random = randomOf(Number(seed));
    let [moving, writes] = [true, 0];
    const write = () => {
      const no = Math.floor(random() * Number(count) * 1.01);
      return random() < 0.3 ? remove(no) : save(no, productOf(random));
    };
    const writing = (async () => {
      while (moving) {
        await Promise.all(range(5).map(write));
        writes += 5;
      }
    })();
    await moverOf(client, bucketOf);
    moving = false;
    await writing;
    const both = await memoryOf(client);
    const slow = await slowOf(client);
    const same = await compare(client, bucketOf);
    const key = bucketOf(137);
    const page = await screen.hGetAll(key);
    const { used_memory: withOld } = await infoOf(client, 'memory');
    await client.unlink(OLD);
    await waitUntil(async () => (await infoOf(client, 'memory')).lazyfree_pending_objects === '0', '뒤에서 비우기가 끝남');
    return { before, both, withOld: Number(withOld), after: await memoryOf(client), slow, writes, same, page: Object.keys(page), key, encoding: await client.objectEncoding(key) };
  },
  async page() {
    const client = await connect();
    await fill(client, OLD, 1_000);
    const { found } = await book.evaluate(TITLES.read, { client, page: 2 }, ['found']);
    const expected = await Promise.all(range(50, 100).map((no) => client.hGet(OLD, String(no))));
    return { found: found.length, same: found.every((value, i) => value === expected[i]) };
  },
  async order() {
    const client = await connect();
    await fill(client, OLD, 1_000);
    const { bucketOf, save } = await appOf(client);
    await client.unlink(OLD);
    await save(3, '{"price":1}');
    return { fields: await client.hLen(OLD), moved: await client.hLen(bucketOf(3)) };
  },
  // 배포 도중: 새 코드가 두 키에 쓴 상품을 옛 코드가 옛 키에서만 지운다.
  async deploy() {
    const client = await connect();
    const { bucketOf, save } = await appOf(client);
    const revived = async (clear) => {
      await client.flushAll();
      await fill(client, OLD, 100);
      await save(5, '{"price":1}');
      await client.hDel(OLD, '5');
      if (clear) await client.unlink(await newKeys(client));
      await moverOf(client, bucketOf);
      return client.hExists(bucketOf(5), '5');
    };
    return { kept: await revived(false), cleared: await revived(true) };
  },
  // 이미 커진 순위를 한 번에 줄일 때와 조금씩 줄일 때
  async trim(count) {
    const client = await connect();
    const make = async () => {
      await client.del('rank:all');
      for (const chunk of range(Number(count) / 1_000)) await client.zAdd('rank:all', range(1_000, chunk * 1_000).map((no) => ({ score: no, value: `product:${no}` })));
      await client.sendCommand(['SLOWLOG', 'RESET']);
      await client.sendCommand(['CONFIG', 'RESETSTAT']);
    };
    const seen = async () => ({ left: await client.zCard('rank:all'), slow: await slowOf(client), freed: Number((await infoOf(client, 'memory')).lazyfreed_objects), top: (await client.zRange('rank:all', 0, 0, { REV: true }))[0] });
    await make();
    await client.zRemRangeByRank('rank:all', 0, -101);
    const once = await seen();
    await make();
    await book.evaluate(TITLES.trim, { client });
    const steps = await seen();
    // 처음 자른 뒤에 다른 요청이 500개를 지운다.
    await make();
    let calls = 0;
    const busy = { eval: async (...args) => { const cut = await client.eval(...args); calls += 1; if (calls === 1) await client.zRemRangeByRank('rank:all', 0, 499); return cut; } };
    await book.evaluate(TITLES.trim, { client: busy });
    return { once, steps, together: await client.zCard('rank:all') };
  },
  // 필드가 많은 해시와, 필드는 적지만 값이 긴 해시
  async mixture() {
    const client = await connect();
    await fill(client, 'products:seller3', 5_000);
    const random = randomOf(17);
    const long = () => range(300_000).map(() => Math.floor(random() * 36).toString(36)).join('');
    await client.hSet('product:42', { name: 'desk', price: '10000', detail: long(), review: long() });
    await client.set('product:43', long().slice(0, 20_000));
    for (const no of range(200)) await client.set(`product:${100 + no}`, productOf(random));
    const usage = (key) => client.memoryUsage(key);
    return { seller3: await usage('products:seller3'), product42: await usage('product:42') };
  },
};

const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
