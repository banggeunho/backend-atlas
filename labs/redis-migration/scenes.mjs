// node scenes.mjs <장면> [인자]. 마지막 줄에 결과를 JSON으로 적는다. 서버의 제품과 버전은 lab.test.mjs가 정한다.
import { connect, infoOf, outcome, report, urlOf, waitUntil } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const at = (index) => connect({ url: urlOf(index) });
const replicationOf = (client) => infoOf(client, 'replication');
const linkOf = async (client) => (await replicationOf(client)).master_link_status;
const linked = (client, limit = 15_000) => waitUntil(async () => await linkOf(client) === 'up', '이어짐', limit);
const follow = (client, host) => client.sendCommand(['REPLICAOF', host, '6379']);
const promote = (client) => client.sendCommand(['REPLICAOF', 'NO', 'ONE']);
const setting = async (client, name) => (await client.configGet(name))[name];
const caughtUp = async (from, to) => {
  const goal = Number((await replicationOf(from)).master_repl_offset);
  await waitUntil(async () => Number((await replicationOf(to)).slave_repl_offset) >= goal, '따라잡음');
};

// 네 버전이 모두 아는 자료형만 쓴다.
const write = async (client) => {
  await client.set('session:7', 'user7', { EX: 1800 });
  await client.hSet('cart:7', { 42: '2' });
  await client.zAdd('rank', [{ score: 3, value: 'p42' }, { score: 1, value: 'p7' }]);
  await client.sAdd('coupon:got', ['user7', 'user8']);
  await client.rPush('recent:7', ['42', '7']);
};
const saveNewCart = (client) => client.sendCommand(['HSETEX', 'cart:9', 'EX', '600', 'FIELDS', '1', '42', '1']);
const read = async (client) => ({
  session: await client.get('session:7'), ttl: await client.ttl('session:7') > 1700, cart: { ...await client.hGetAll('cart:7') },
  rank: await client.zRange('rank', 0, -1), coupon: (await client.sMembers('coupon:got')).sort(), recent: await client.lRange('recent:7', 0, -1),
});
const oddReplies = async (client) => Number((await infoOf(client, 'stats')).unexpected_error_replies);

const TRIED = {
  DELEX: ['DELEX', 'x', 'IFEQ', 'v'], 'SET … IFEQ': ['SET', 'x', '1', 'IFEQ', 'v'], INCREX: ['INCREX', 'n', 'BYINT', '1'],
  COMMANDLOG: ['COMMANDLOG', 'LEN', 'slow'], HEXPIRE: ['HEXPIRE', 'h', '10', 'FIELDS', '1', 'f'], HOTKEYS: ['HOTKEYS', 'GET'],
};
const NAMES = ['lazyfree-lazy-user-del', 'repl-backlog-size', 'maxmemory-policy', 'aof-use-rdb-preamble', 'repl-diskless-sync'];

const scenes = {
  async write(kind) {
    const client = await at(1);
    await write(client);
    if (kind === 'new') await saveNewCart(client);
    return read(client);
  },
  read: async () => read(await at(1)),
  async defaults() {
    const client = await at(1);
    const { redis_version: redis, valkey_version: valkey = null, server_name: name = null } = await infoOf(client, 'server');
    const settings = {};
    for (const one of NAMES) settings[one] = await setting(client, one);
    const known = {};
    for (const [key, args] of Object.entries(TRIED)) known[key] = (await outcome(client.sendCommand(args))).ok;
    return { redis, valkey, name, settings, known };
  },
  // 1번의 데이터를 2번이 이어받는다.
  async attach(kind) {
    const [from, to] = [await at(1), await at(2)];
    await write(from);
    if (kind === 'new') await saveNewCart(from);
    await follow(to, 's1');
    if (!(await outcome(linked(to))).ok) return { linked: false };
    await from.set('late', 'yes');
    await caughtUp(from, to);
    return { linked: true, same: JSON.stringify(await read(to)) === JSON.stringify(await read(from)), late: await to.get('late') };
  },
  // 원고의 순서대로 넘기고, 옛 서버를 거꾸로 붙였다가 되돌아온다.
  async handOver() {
    const [old, next, app] = [await at(1), await at(2), await at(1)];
    await write(old);
    await follow(next, 's1');
    await linked(next);
    await old.sendCommand(['CLIENT', 'PAUSE', '3000', 'WRITE']);
    const waiting = outcome(app.set('stray', 'yes'));
    await caughtUp(old, next);
    await promote(next);
    await follow(old, 's2');
    const stray = await waiting;
    await linked(old);
    await next.set('after', 'yes');
    await caughtUp(next, old);
    const before = await oddReplies(old);
    await saveNewCart(next);
    await next.set('end', 'yes');
    await caughtUp(next, old);
    const lost = { link: await linkOf(old), odd: await oddReplies(old) - before, cart: await old.exists('cart:9'), onNew: await next.exists('cart:9') };
    await promote(old);
    return { stray: stray.message, strayOnNew: await next.get('stray'), lost, back: { ...await read(old), after: await old.get('after'), end: await old.get('end') } };
  },
  async unknown() {
    const [old, next] = [await at(1), await at(2)];
    const { unknownTo } = await openChapter('redis/18-migration').evaluate('새 서버가 모르는 명령 찾기', {}, ['unknownTo']);
    await write(old);
    const none = await unknownTo(next, old);
    await saveNewCart(old);
    await old.sendCommand(['SET', 'x', '1', 'IFEQ', 'v']);
    return { none, found: await unknownTo(next, old) };
  },
};

const [mode, ...args] = process.argv.slice(2);
report(await scenes[mode](...args));
process.exit(0);
