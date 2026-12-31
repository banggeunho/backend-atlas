// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 쓰기와 장애의 순서는 복제 연결을 막아서 정한다.
import net from 'node:net';
import { hostname } from 'node:os';
import { createCluster } from 'redis';
import { connect, createClient, host, infoOf, outcome, report, sleep, urlOf, waitUntil } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/15-failover');
const range = (n) => Array.from({ length: n }, (_, i) => i);
const at = (index, options) => connect({ url: urlOf(index), ...options });
const errorOf = ({ ok, message }) => (ok ? null : message);

// 레플리카와 프라이머리 사이의 복제 연결. mute는 끊지 않고 오가는 것만 버리고, cut은 끊고 다시 받지 않는다.
// 버린 뒤에는 복제 위치가 어긋나므로 반드시 끊었다가 다시 잇는다.
const openLink = async (index = 1, port = 7001) => {
  const sockets = new Set();
  const link = { muted: false };
  const server = net.createServer((replica) => {
    const primary = net.connect(6379, `s${index}`);
    const pair = [replica, primary];
    const pass = (from, to) => from.on('data', (data) => { if (!link.muted) to.write(data); });
    pass(replica, primary);
    pass(primary, replica);
    const close = () => pair.forEach((socket) => { socket.destroy(); sockets.delete(socket); });
    pair.forEach((socket) => { sockets.add(socket); socket.on('error', () => {}).on('close', close); });
  });
  const listen = () => new Promise((resolve) => { server.listen(port, '0.0.0.0', resolve); });
  await listen();
  return Object.assign(link, {
    port,
    mute: () => { link.muted = true; },
    cut: () => { server.close(); sockets.forEach((socket) => socket.destroy()); link.muted = false; },
    restore: listen,
  });
};

const follow = (client, address, port = 6379) => client.sendCommand(['REPLICAOF', address, String(port)]);
const promote = (client) => client.sendCommand(['REPLICAOF', 'NO', 'ONE']);
const linked = (client) => waitUntil(async () => (await infoOf(client, 'replication')).master_link_status === 'up', '복제가 이어짐', 30_000);
const syncsOf = async (client) => {
  const stats = await infoOf(client, 'stats');
  return { full: Number(stats.sync_full), partial: Number(stats.sync_partial_ok) };
};
const syncsDuring = async (client, work) => {
  const before = await syncsOf(client);
  await work();
  const after = await syncsOf(client);
  return { full: after.full - before.full, partial: after.partial - before.partial };
};
// 전체 복사를 5초 모아서 시작하는 기본값은 기다리는 시간만 늘리므로 끈다.
const noDelay = (clients) => Promise.all(clients.map((client) => client.configSet('repl-diskless-sync-delay', '0')));

// s1이 프라이머리, s2가 레플리카. 복제 연결은 link를 지난다.
const openPair = async () => {
  const [primary, replica, link] = [await at(1), await at(2), await openLink()];
  await noDelay([primary, replica]);
  await follow(replica, hostname(), link.port);
  await linked(replica);
  return { primary, replica, link };
};
const copied = (client, count = 1) => client.wait(count, 5_000);
// 프라이머리가 죽고 레플리카가 이어받는다.
const failOver = async ({ replica, link }) => {
  await host('kill', 1);
  link.cut();
  await promote(replica);
};

// 이름은 그대로이고 가리키는 서버만 바뀌는 주소. DNS처럼 이미 맺은 연결은 건드리지 않는다.
const openName = async () => {
  const name = { target: 1, opened: 0 };
  const server = net.createServer((client) => {
    name.opened += 1;
    const cache = net.connect(6379, `s${name.target}`);
    client.pipe(cache).pipe(client);
    [client, cache].forEach((socket) => socket.on('error', () => {}).on('close', () => { client.destroy(); cache.destroy(); }));
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return Object.assign(name, { open: () => connect({ url: `redis://127.0.0.1:${server.address().port}` }) });
};
const swapRoles = async (primary, replica) => {
  await promote(replica);
  await follow(primary, 's2');
  await linked(primary);
};

const RESYNCS = {
  // 같은 프라이머리에 다시 붙는다. 끊긴 동안 size바이트를 쓴다.
  async gap(size) {
    const { primary, replica, link } = await openPair();
    return syncsDuring(primary, async () => {
      link.cut();
      await waitUntil(async () => (await infoOf(replica, 'replication')).master_link_status === 'down', '끊긴 것을 앎');
      for (const i of range(Number(size) / 65_536)) await primary.set(`gap:${i % 8}`, 'x'.repeat(65_536));
      await link.restore();
      await linked(replica);
    });
  },
  // 형제 레플리카가 승격한 서버에 붙는다.
  async sibling() {
    const [primary, next, other] = [await at(1), await at(2), await at(3)];
    await noDelay([primary, next, other]);
    for (const replica of [next, other]) { await follow(replica, 's1'); await linked(replica); }
    await primary.set('session:7', 'user7');
    await copied(primary, 2);
    await promote(next);
    return syncsDuring(next, async () => { await follow(other, 's2'); await linked(other); });
  },
  // 옛 프라이머리가 레플리카로 돌아온다. extra면 혼자만 가진 쓰기가 있다.
  async returned(extra) {
    const { primary, replica, link } = await openPair();
    await primary.set('session:7', 'user7');
    await copied(primary);
    link.mute();
    if (extra) await primary.set('session:42', 'user42');
    link.cut();
    await promote(replica);
    const syncs = await syncsDuring(replica, async () => { await follow(primary, 's2'); await linked(primary); });
    return { ...syncs, kept: await primary.get('session:7'), extra: await primary.get('session:42') };
  },
};

const modes = {
  async defaults() {
    const client = await at(1);
    const names = ['repl-backlog-size', 'min-replicas-to-write', 'min-replicas-max-lag', 'cluster-node-timeout', 'replica-read-only', 'repl-diskless-sync-delay', 'repl-backlog-ttl'];
    return Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await client.configGet(name))[name]])));
  },
  // 복제된 쓰기와 복제되기 전의 쓰기가 장애 조치 뒤에 남는지.
  async lost() {
    const pair = await openPair();
    const { primary, replica, link } = pair;
    const first = [await primary.set('session:7', 'user7'), await copied(primary)];
    link.mute();
    const second = [await primary.set('session:42', 'user42'), await primary.wait(1, 100)];
    const before = { primary: await primary.get('session:42'), replica: await replica.get('session:42') };
    await failOver(pair);
    return { first, second, before, after: { 7: await replica.get('session:7'), 42: await replica.get('session:42') } };
  },
  // 레플리카에 닿지 못한 락과 번호. A와 B는 서로 다른 앱 서버다.
  async lock() {
    const pair = await openPair();
    const { primary, replica, link } = pair;
    const take = async (client, owner) => ({ lock: await client.set('lock:settle', owner, { NX: true, PX: 30_000 }), number: await client.incr('fence:settle') });
    await primary.set('fence:settle', '4');
    await primary.incr('fence:settle');
    await copied(primary);
    link.mute();
    const a = await take(primary, 'A');
    await failOver(pair);
    const seen = { lock: await replica.get('lock:settle'), number: await replica.get('fence:settle') };
    return { a, seen, b: await take(replica, 'B') };
  },
  // 원고의 WAIT 코드를 복제가 이어질 때와 막힌 때에 실행한다.
  async confirm() {
    const { primary, link } = await openPair();
    const save = async (sessionId, userId) => {
      const warnings = [];
      await book.evaluate('세션을 저장하고 레플리카가 받았는지 확인하기', { client: primary, sessionId, userId, log: { warn: (text) => warnings.push(text) } });
      return warnings;
    };
    const healthy = await save('7', 'user7');
    link.mute();
    const startedAt = performance.now();
    const cutOff = await save('42', 'user42');
    return { healthy, cutOff, waited: performance.now() - startedAt, stored: await primary.get('session:42') };
  },
  // count번 쓰는 동안 cutAfter번째 뒤에 복제를 막는다.
  async anyMoment(cutAfter, count) {
    const pair = await openPair();
    const { primary, replica, link } = pair;
    let acked = 0;
    for (const i of range(Number(count))) {
      if (i === Number(cutAfter)) { await copied(primary); link.mute(); }
      if (await primary.set(`write:${i}`, 'x') === 'OK') acked += 1;
    }
    await failOver(pair);
    return { acked, left: (await replica.keys('write:*')).sort() };
  },
  async healthy() {
    const { primary, replica } = await openPair();
    await primary.set('session:7', 'user7');
    await copied(primary);
    await sleep(1_500);
    const { slave0, master_repl_offset: sent } = await infoOf(primary, 'replication');
    const { state, lag, offset } = Object.fromEntries(slave0.split(',').map((pair) => pair.split('=')));
    const roleOf = async (client) => (await client.sendCommand(['ROLE']))[0];
    return { state, lag: Number(lag), offset: Number(offset), sent: Number(sent), primaryRole: await roleOf(primary), replicaRole: await roleOf(replica), full: 'sync_full' in await infoOf(primary, 'stats') };
  },
  // 역할이 바뀐 뒤, 옛 연결과 새 연결.
  async oldConnection() {
    const { primary, replica } = await openPair();
    const name = await openName();
    const old = await name.open();
    await old.set('product:1', '10000');
    await copied(primary);
    await swapRoles(primary, replica);
    name.target = 2;
    const write = errorOf(await outcome(old.set('product:1', '9000')));
    const read = await old.get('product:1');
    const fresh = await name.open();
    return { write, read, ready: old.isReady, fresh: await fresh.set('product:1', '9000'), role: (await old.sendCommand(['ROLE']))[0] };
  },
  // 원고의 코드: 쓰기 스무 개가 함께 거절돼도 연결은 한 번만 다시 맺고, 모두 한 번씩 실행된다.
  async renew() {
    const { primary, replica } = await openPair();
    const name = await openName();
    const waits = [];
    const pause = (ms) => { waits.push(ms); return sleep(ms / 10); };
    const { write } = await book.evaluate('READONLY를 받으면 연결을 새로 맺기', { open: name.open, sleep: pause }, ['write']);
    const hit = () => write((client) => client.incr('views'));
    await hit();
    await copied(primary);
    await swapRoles(primary, replica);
    // 이름이 아직 옛 서버를 가리킬 때
    const early = errorOf(await outcome(hit()));
    const openedEarly = name.opened;
    name.target = 2;
    const later = await Promise.all(range(20).map(() => outcome(hit())));
    return { early, failed: later.filter(({ ok }) => !ok).length, views: await replica.get('views'), opened: name.opened - openedEarly, waits };
  },
  // 옛 연결에 끝나지 않는 명령을 하나 남긴다. 쓰기는 바로 끝나고, 남은 명령은 정한 시간 뒤 끊긴다.
  async renewStuck() {
    const { primary, replica } = await openPair();
    const name = await openName();
    const soon = (work, ms) => setTimeout(work, ms / 5);
    const { write } = await book.evaluate('READONLY를 받으면 연결을 새로 맺기', { open: name.open, sleep: () => sleep(10), setTimeout: soon }, ['write']);
    let old;
    await write((client) => { old = client; return client.incr('views'); });
    await copied(primary);
    await swapRoles(primary, replica);
    name.target = 2;
    const write2 = write((client) => client.incr('views'));
    let settled = false;
    const stuck = outcome(old.sendCommand(['XREAD', 'BLOCK', '0', 'STREAMS', 'orders', '$'])).finally(() => { settled = true; });
    const written = await write2;
    const waiting = !settled;
    return { written, waiting, ended: (await stuck).ok };
  },
  resync: (kind, value) => RESYNCS[kind](value),
  // 따라잡은 레플리카가 없으면 쓰기를 막는 설정. 막히기 전까지의 쓰기는 받아들이고 잃는다.
  async minReplicas(command) {
    const pair = await openPair();
    const { primary, replica, link } = pair;
    await primary.sendCommand(command.split(' '));
    const healthy = await primary.set('session:7', 'user7');
    await copied(primary);
    link.mute();
    const mutedAt = Date.now();
    const early = await primary.set('session:42', 'user42');
    const refused = await waitUntil(async () => errorOf(await outcome(primary.set('session:43', 'user43'))), '쓰기가 막힘', 20_000);
    const seconds = (Date.now() - mutedAt) / 1000;
    await failOver(pair);
    return { healthy, early, refused, seconds, after: await replica.get('session:42') };
  },
  // 만료된 키를 프라이머리가 아직 지우지 않았을 때의 레플리카.
  async expired() {
    const { primary, replica } = await openPair();
    await primary.sendCommand(['DEBUG', 'SET-ACTIVE-EXPIRE', '0']);
    await primary.set('session:7', 'user7', { PX: 300 });
    await copied(primary);
    const alive = await replica.get('session:7');
    await sleep(400);
    const gone = { value: await replica.get('session:7'), keys: await replica.dbSize() };
    await primary.get('session:7');
    await copied(primary);
    return { alive, gone, after: await replica.dbSize() };
  },
  async staleRead() {
    const { primary, replica, link } = await openPair();
    await primary.set('product:1', '10000');
    await copied(primary);
    link.mute();
    await primary.set('product:1', '9000');
    return { primary: await primary.get('product:1'), replica: await replica.get('product:1') };
  },
  // 계획된 교체. 쓰기를 이어 보내는 동안 역할을 바꿔도 성공한 쓰기가 모두 남는다.
  async planned() {
    const [primary, replica, writer] = [await at(1), await at(2), await at(1)];
    await noDelay([primary, replica]);
    await follow(replica, 's1');
    await linked(replica);
    const counted = { ok: 0, failed: [] };
    let running = true;
    const writing = (async () => {
      while (running) {
        const result = await outcome(writer.incr('views'));
        if (result.ok) counted.ok += 1; else { counted.failed.push(result.message); running = false; }
      }
    })();
    await waitUntil(() => counted.ok > 50, '쓰는 중');
    const accepted = await primary.sendCommand(['FAILOVER']);
    await writing;
    await waitUntil(async () => (await infoOf(replica, 'replication')).role === 'master', '승격');
    return { accepted, ok: counted.ok, failed: counted.failed, views: Number(await replica.get('views')) };
  },
  // 클러스터의 레플리카가 승격할 때 로컬 캐시. how: kill(연결이 끊김), pause(응답만 없음), hand(역할만 바꿈)
  async cluster(how) {
    const [first, second] = [await at(1), await at(2)];
    const direct = (client, ...args) => client.sendCommand(['CLUSTER', ...args.map(String)]);
    await noDelay([first, second]);
    await direct(first, 'ADDSLOTSRANGE', 0, 16_383);
    const ip = (await infoOf(first, 'server'), (await import('node:dns/promises')).lookup('s1'));
    await direct(second, 'MEET', (await ip).address, 6379);
    const id = await direct(first, 'MYID');
    await waitUntil(async () => (await outcome(direct(second, 'REPLICATE', id))).ok, '레플리카가 됨');
    await linked(second);
    await waitUntil(async () => (await infoOf(first, 'cluster'), String(await direct(first, 'INFO')).includes('cluster_state:ok')) && String(await direct(second, 'INFO')).includes('cluster_state:ok'), '클러스터가 준비됨', 20_000);
    const cluster = createCluster({ rootNodes: [{ url: urlOf(1) }, { url: urlOf(2) }], RESP: 3, clientSideCache: { ttl: 0, maxEntries: 100 } });
    cluster.on('error', () => {});
    await cluster.connect();
    await cluster.set('product:1', '10000');
    await copied(first);
    const cached = [await cluster.get('product:1'), await cluster.get('product:1')];
    if (how !== 'hand') await host(how, 1);
    await direct(second, 'FAILOVER', ...(how === 'hand' ? [] : ['TAKEOVER']));
    await waitUntil(async () => (await infoOf(second, 'replication')).role === 'master', '승격');
    await waitUntil(async () => (await outcome(second.set('product:1', '9000'))).ok, '새 프라이머리에 씀');
    const seen = [];
    for (const _ of range(6)) {
      seen.push(await Promise.race([outcome(cluster.get('product:1')).then(({ value, message }) => value ?? message), sleep(400, '기다림')]));
      await sleep(500);
    }
    if (how === 'pause') await host('resume', 1);
    const last = await outcome(waitUntil(async () => (await Promise.race([outcome(cluster.get('product:1')), sleep(400, {})])).value === '9000', '새 값을 읽음', 15_000));
    return { cached, seen, recovered: last.ok };
  },
};
const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
