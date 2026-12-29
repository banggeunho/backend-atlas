// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 슬롯의 주인은 서버에 물어 확인한다.
import { connectCluster, openCluster } from '../redis-common/cluster.mjs';
import { connect, host, infoOf, outcome, report, sleep, urlOf, waitUntil } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/16-sharding');
const range = (n) => Array.from({ length: n }, (_, i) => i);
const codeOfError = ({ ok, message }) => (ok ? '성공' : message.split(' ')[0]);
const errorCounts = async (clients) => {
  const all = await Promise.all(clients.map((client) => infoOf(client, 'errorstats')));
  const count = (name) => all.reduce((sum, stats) => sum + Number(stats[`errorstat_${name}`]?.match(/count=(\d+)/)?.[1] ?? 0), 0);
  return { ASK: count('ASK'), MOVED: count('MOVED'), TRYAGAIN: count('TRYAGAIN'), CROSSSLOT: count('CROSSSLOT') };
};
const added = (before, after) => Object.fromEntries(Object.entries(after).map(([name, count]) => [name, count - before[name]]));
const fill = async (client, count, send) => { for (let i = 0; i < count; i += 1_000) await Promise.all(range(Math.min(1_000, count - i)).map((n) => send(i + n))); };

const modes = {
  async defaults() {
    const client = await connect();
    return client.configGet('cluster-require-full-coverage');
  },
  // 키마다의 슬롯과 주인.
  async places(...keys) {
    const { slotOf, ownerOf } = await openCluster(3);
    return Promise.all(keys.map(async (key) => { const slot = await slotOf(key); return { key, slot, server: await ownerOf(slot) }; }));
  },
  // 두 키를 함께 읽는다. 클라이언트는 MGET을 슬롯마다 나눠 보내므로 서버에 직접 보낸 답도 함께 본다.
  async pairs(...keys) {
    const { slotOf, ownerOf, on } = await openCluster(3);
    const cluster = await connectCluster();
    await Promise.all(keys.map((key) => cluster.set(key, 'x')));
    return Promise.all(range(keys.length / 2).map(async (i) => {
      const pair = keys.slice(i * 2, i * 2 + 2);
      const slots = await Promise.all(pair.map(slotOf));
      const servers = await Promise.all(slots.map((slot) => ownerOf(slot)));
      return { pair, slots, servers, script: codeOfError(await outcome(cluster.eval("return redis.call('MGET', KEYS[1], KEYS[2])", { keys: pair }))), client: codeOfError(await outcome(cluster.mGet(pair))), direct: codeOfError(await outcome(on(servers[0], 'MGET', ...pair))) };
    }));
  },
  // 맡지 않은 서버에 물으면 MOVED. 옮긴 뒤 클라이언트는 한 번만 되돌아온다.
  async moved(key) {
    const { slotOf, ownerOf, on, addresses, clients, handOver } = await openCluster(3);
    const slot = await slotOf(key);
    const owner = await ownerOf(slot);
    const [other] = [1, 2, 3].filter((index) => index !== owner);
    const cluster = await connectCluster();
    await cluster.set(key, 'x');
    const { message } = await outcome(on(other, 'GET', key));
    await handOver(slot, owner, other);
    const counts = [await errorCounts(clients)];
    for (const _ of range(2)) { await cluster.get(key); counts.push(await errorCounts(clients)); }
    return { slot, message, expected: `MOVED ${slot} ${addresses[owner - 1]}:6379`, first: added(counts[0], counts[1]).MOVED, second: added(counts[1], counts[2]).MOVED };
  },
  async fanOut() {
    const { clients } = await openCluster(3);
    const cluster = await connectCluster();
    for (const id of [1, 2, 3]) await cluster.set(`product:${id}`, `상품 ${id}`);
    const { found } = await book.evaluate('함께 볼 까닭이 없는 키는 나눠 보내기', { cluster }, ['found']);
    return { found, spread: await Promise.all(clients.map((client) => client.dbSize())), errors: await errorCounts(clients) };
  },
  // 원고의 합치는 코드를 태그가 없는 이름과 있는 이름으로 부른다.
  async merge() {
    const { clients } = await openCluster(3);
    const cluster = await connectCluster();
    const { merge } = await book.evaluate('나중에 살 상품을 장바구니에 합치기', { cluster }, ['merge']);
    const run = async (cart, later) => {
      await cluster.hSet(cart, { 1: '1', 7: '1' });
      await cluster.hSet(later, { 7: '2', 9: '1' });
      const result = await outcome(merge(cart, later));
      return { result: codeOfError(result), cart: await cluster.hGetAll(cart), later: await cluster.hGetAll(later) };
    };
    return { plain: await run('cart:user42', 'later:user42'), tagged: await run('cart:{user42}', 'later:{user42}'), errors: await errorCounts(clients) };
  },
  // 클라이언트가 나눠 보내는 명령과 그러지 않는 명령.
  async split() {
    await openCluster(3);
    const cluster = await connectCluster();
    const [a, b] = ['cart:user42', 'later:user42'];
    const tries = { MSET: () => cluster.mSet({ [a]: 'x', [b]: 'y' }), MGET: () => cluster.mGet([a, b]), RENAME: () => cluster.rename(a, b), DEL: () => cluster.del([a, b]) };
    const seen = {};
    for (const [name, send] of Object.entries(tries)) { const result = await outcome(send()); seen[name] = result.ok ? result.value : codeOfError(result); }
    return seen;
  },
  // 상품 count개를 태그 없이, 그리고 모두 같은 태그로 넣는다.
  async spread(count) {
    const { clients } = await openCluster(3);
    const cluster = await connectCluster();
    const put = async (nameOf) => {
      await Promise.all(clients.map((client) => client.flushAll()));
      await fill(cluster, Number(count), (i) => cluster.set(nameOf(i + 1), 'x'));
      return Promise.all(clients.map((client) => client.dbSize()));
    };
    return { plain: await put((i) => `product:${i}`), wide: await put((i) => `{shop}:product:${i}`) };
  },
  // 키를 하나씩 옮기는 도중. 두 키 가운데 하나만 옮긴 상태에서 멈춘다.
  async oneByOne() {
    const { slotOf, ownerOf, on, clients, legacy } = await openCluster(3);
    const cluster = await connectCluster();
    const keys = ['cart:{user42}', 'later:{user42}'];
    for (const key of keys) await cluster.set(key, 'x');
    const slot = await slotOf(keys[0]);
    const from = await ownerOf(slot);
    const to = from === 3 ? 1 : from + 1;
    const both = async () => codeOfError(await outcome(cluster.mGet(keys)));
    await legacy.begin(slot, from, to);
    const before = await both();
    await legacy.move(from, to, keys[1]);
    const counts = await errorCounts(clients);
    const during = { stay: codeOfError(await outcome(cluster.get(keys[0]))), gone: codeOfError(await outcome(cluster.get(keys[1]))), both: await both() };
    const seen = added(counts, await errorCounts(clients));
    const direct = await outcome(on(from, 'GET', keys[1]));
    await legacy.move(from, to, keys[0]);
    const all = await both();
    await legacy.end(slot, from, to);
    return { before, during, seen, direct: direct.message, all, after: await both() };
  },
  // 키가 많은 슬롯이나 빅키가 있는 슬롯을 옮기는 동안, 그 슬롯에 읽기·쓰기를 이어 보낸다.
  async busy(how, kind) {
    const { slotOf, ownerOf, clients, legacy, handOver } = await openCluster(3);
    const cluster = await connectCluster();
    const keys = ['cart:{user42}', 'later:{user42}'];
    for (const key of keys) await cluster.set(key, 'x');
    const slot = await slotOf(keys[0]);
    const from = await ownerOf(slot);
    const to = from === 3 ? 1 : from + 1;
    const names = kind === 'many' ? range(20_000).map((i) => `item:${i}:{user42}`) : ['big:{user42}'];
    if (kind === 'many') await fill(cluster, names.length, (i) => cluster.set(names[i], 'x'.repeat(100)));
    else await fill(cluster, 200_000, (i) => cluster.hSet(names[0], `field:${i}`, 'x'.repeat(20)));
    const neighbor = await connect({ url: urlOf(from) });
    const seen = { reads: {}, writes: {}, ok: 0, neighbor: 0 };
    const count = (group, result) => { const name = codeOfError(result); seen[group][name] = (seen[group][name] ?? 0) + 1; };
    const before = await errorCounts(clients);
    let running = true;
    const loop = async (work) => { while (running) await work(); };
    const loops = [
      loop(async () => count('reads', await outcome(cluster.mGet(keys)))),
      loop(async () => { const result = await outcome(cluster.incr('views:{user42}')); count('writes', result); if (result.ok) seen.ok += 1; }),
    ];
    await waitUntil(() => seen.ok > 20, '읽고 쓰는 중');
    const pinging = { on: true };
    const pings = (async () => { while (pinging.on) { const sent = performance.now(); await neighbor.ping(); seen.slowest = Math.max(seen.slowest ?? 0, performance.now() - sent); seen.neighbor += 1; } })();
    const startedAt = performance.now();
    if (how === 'handOver') await handOver(slot, from, to);
    else {
      await legacy.begin(slot, from, to);
      for (let i = 0; i < names.length; i += 100) await legacy.move(from, to, ...names.slice(i, i + 100));
      await legacy.move(from, to, keys[1]);
      await sleep(100);
      await legacy.move(from, to, keys[0]);
      await legacy.move(from, to, 'views:{user42}');
      await legacy.end(slot, from, to);
    }
    const took = performance.now() - startedAt;
    pinging.on = false;
    await pings;
    await sleep(300);
    running = false;
    await Promise.all(loops);
    return { ...seen, took, share: seen.slowest / took, errors: added(before, await errorCounts(clients)), views: Number(await cluster.get('views:{user42}')), moved: await cluster.exists(names[0]), owner: await ownerOf(slot), to };
  },
  // 서버를 끈 뒤 서버 1이 자기 슬롯과 남의 슬롯에 답하는지.
  async coverage(down) {
    const { on, infoOf: clusterInfo } = await openCluster(3);
    await on(1, 'SET', 'product:1', 'x');
    for (const index of down.split(',').map(Number)) await host('kill', index);
    const known = await waitUntil(async () => {
      const info = await clusterInfo(1);
      const failed = Number(info.match(/cluster_slots_pfail:(\d+)/)[1]) + Number(info.match(/cluster_slots_fail:(\d+)/)[1]);
      return failed > 0 && info;
    }, '꺼진 것을 앎', 30_000);
    await sleep(3_000);
    return { state: (await clusterInfo(1)).match(/cluster_state:(\w+)/)[1], known: known.match(/cluster_slots_fail:(\d+)/)[1], mine: codeOfError(await outcome(on(1, 'GET', 'product:1'))), other: codeOfError(await outcome(on(1, 'GET', 'product:2'))) };
  },
  async healthy(key) {
    const { infoOf: clusterInfo, slotOf, ownerOf, on } = await openCluster(3);
    const cluster = await connectCluster();
    await cluster.set(key, 'x');
    const slot = await slotOf(key);
    const info = await clusterInfo(1);
    const valueOf = (name) => info.match(new RegExp(`${name}:(\\w+)`))[1];
    return { state: valueOf('cluster_state'), assigned: valueOf('cluster_slots_assigned'), ok: valueOf('cluster_slots_ok'), pfail: valueOf('cluster_slots_pfail'), fail: valueOf('cluster_slots_fail'), slot, keys: await on(await ownerOf(slot), 'CLUSTER', 'COUNTKEYSINSLOT', slot) };
  },
};
const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
