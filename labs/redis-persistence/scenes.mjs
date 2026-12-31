// node scenes.mjs <장면> [인자]. 마지막 줄에 결과를 JSON으로 적는다. 서버의 설정은 lab.test.mjs가 정한다.
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { connect, host, infoOf, outcome, report, sleep, urlOf, waitUntil } from '../redis-common/client.mjs';

const CART = 'cart:{user42}';
const PRODUCTS = 60_000;
const CHANGES = 5_000;
const open = (index) => connect({ url: urlOf(index) });
const text = (bytes) => randomBytes(Math.ceil(bytes * 0.75)).toString('base64').slice(0, bytes);
const persistence = (client) => infoOf(client, 'persistence');
const setting = async (client, name) => (await client.configGet(name))[name];

const saveNow = async (client) => {
  await client.bgSave();
  const done = await waitUntil(async () => { const now = await persistence(client); return now.rdb_bgsave_in_progress === '0' && now; }, '저장이 끝남', 50_000);
  return done.rdb_last_bgsave_status;
};
// AOF는 디스크에 내리는 일이 도는 동안 쓰기를 미루고 답부터 한다. 미룬 것까지 커널에 넘길 때를 기다린다.
const written = (client) => waitUntil(async () => { const now = await persistence(client); return now.aof_enabled === '0' || (now.aof_buffer_length === '0' && now.aof_pending_bio_fsync === '0'); }, '미룬 AOF 쓰기');
const back = async (client, index) => { await host('start', index); await waitUntil(() => client.isReady, '다시 붙음'); };
const restart = async (client, index, action) => {
  await host(action, index);
  await waitUntil(() => !client.isReady, '끊김');
  await back(client, index);
};
const fill = async (client) => {
  for (let from = 0; from < PRODUCTS; from += 1000)
    await Promise.all(Array.from({ length: 1000 }, (_, i) => client.hSet(`product:${from + i}`, { detail: text(900), stock: 100 })));
};
const inBatches = async (count, send) => {
  for (let from = 0; from < count; from += 1000) await Promise.all(Array.from({ length: Math.min(1000, count - from) }, (_, i) => send(from + i)));
};
// 저장하는 도중에 할 일. 상품 번호를 띄엄띄엄 골라 메모리 전체에 흩어지게 한다.
const spread = (i) => `product:${(i * 7919) % PRODUCTS}`;
const DURING = {
  read: (client) => inBatches(CHANGES, (i) => client.hGet(spread(i), 'stock')),
  few: (client) => inBatches(CHANGES, (i) => client.hIncrBy(spread(i % 500), 'stock', -1)),
  one: (client) => inBatches(CHANGES, () => client.hIncrBy('product:42', 'stock', -1)),
  many: (client) => inBatches(CHANGES, (i) => client.hIncrBy(spread(i), 'stock', -1)),
  detail: (client) => inBatches(CHANGES, (i) => client.hSet(spread(i), 'detail', text(900))),
  all: (client) => inBatches(PRODUCTS, (i) => client.hIncrBy(`product:${i}`, 'stock', -1)),
  rewrite: (client) => inBatches(PRODUCTS, (i) => client.hSet(`product:${i}`, 'detail', text(900))),
};
// 연결을 새로 맺으며 GET을 되풀이하고, 받은 첫 줄을 차례로 모은다.
const askRaw = (index) => new Promise((resolve) => {
  const socket = net.connect(6379, `s${index}`, () => socket.write('HGET product:42 stock\r\n'));
  const end = (value) => { socket.destroy(); resolve(value); };
  socket.setTimeout(1000, () => end(null));
  socket.once('data', (data) => end(String(data).split('\r\n')[0])).once('error', () => end(null));
});

const scenes = {
  // 7번을 담고 (저장 조건이 있으면) 저장한 뒤 9번을 담는다. 그리고 끝냈다가 다시 켠다.
  async restart(action, count, when = 'written') {
    const result = [];
    for (let index = 1; index <= Number(count); index += 1) {
      const client = await open(index);
      const [save, aof] = [await setting(client, 'save'), await setting(client, 'appendonly')];
      await client.hIncrBy(CART, '7', 1);
      if (save) await saveNow(client);
      if (when === 'written') await written(client);
      await client.hIncrBy(CART, '9', 1);
      const { aof_buffer_length: waiting = '0' } = await persistence(client);
      if (when === 'written') await written(client);
      await restart(client, index, action);
      result.push({ save, aof, waiting: Number(waiting), left: Object.keys(await client.hGetAll(CART)) });
    }
    return result;
  },
  // 저장을 껐는데 예전 파일이 있다.
  async oldFile() {
    const client = await open(1);
    await client.set('product:42', '10000');
    await client.sendCommand(['SAVE']);
    await client.set('product:42', '8000');
    await client.set('product:43', '5000');
    await restart(client, 1, 'shutdown');
    return { save: await setting(client, 'save'), 42: await client.get('product:42'), 43: await client.get('product:43') };
  },
  // 기본 설정이지만 아직 한 번도 저장하지 않았거나, 저장하지 말고 끝내라고 했다.
  async neverSaved() {
    const client = await open(4);
    await client.hIncrBy(CART, '7', 1);
    await restart(client, 4, 'kill');
    const killed = await client.exists(CART);
    await client.hIncrBy(CART, '7', 1);
    await outcome(client.sendCommand(['SHUTDOWN', 'NOSAVE']));
    await waitUntil(() => !client.isReady, '끊김');
    await sleep(500);
    await back(client, 4);
    return { killed, nosave: await client.exists(CART) };
  },
  // 저장할 자리가 모자란 서버. 앞은 RDB, 뒤는 AOF.
  async diskFull() {
    const client = await open(2);
    for (let i = 0; i < 24; i += 1) await client.set(`product:${i}`, text(500_000));
    const status = await saveNow(client);
    const [write, read, remove, ping] = [await outcome(client.set('product:42', '1')), await outcome(client.strLen('product:1')), await outcome(client.del('product:1')), await outcome(client.ping())];
    await client.configSet('stop-writes-on-bgsave-error', 'no');
    await client.del(Array.from({ length: 20 }, (_, i) => `product:${i}`));
    await client.configSet('stop-writes-on-bgsave-error', 'yes');
    const still = await outcome(client.set('product:42', '1'));
    return { status, write, read, remove, ping, still: still.ok, saved: await saveNow(client), after: (await outcome(client.set('product:42', '1'))).ok };
  },
  async aofFull() {
    const client = await open(3);
    let failed;
    for (let i = 0; i < 40 && !failed; i += 1) {
      const sent = await outcome(client.set(`product:${i}`, text(500_000)));
      if (!sent.ok) failed = sent;
    }
    return { failed, read: (await outcome(client.strLen('product:1'))).ok, status: (await persistence(client)).aof_last_write_status };
  },
  // 답을 받은 쓰기가 강제 종료 뒤에도 있는지, 파일을 다시 쓰면 얼마나 줄어드는지 본다.
  async aof() {
    const client = await open(5);
    await inBatches(100_000, () => client.decr('stock:42'));
    const before = Number((await persistence(client)).aof_current_size);
    await client.bgRewriteAof();
    await waitUntil(async () => { const now = await persistence(client); return now.aof_rewrite_in_progress === '0' && now.aof_rewrite_scheduled === '0'; }, '다시 쓰기');
    await waitUntil(async () => Number((await persistence(client)).aof_current_size) < before, '작아진 파일');
    const { aof_current_size: size, aof_last_bgrewrite_status: status } = await persistence(client);
    let answered = 0;
    let stopped = false;
    const writing = (async () => { while (!stopped) { const sent = await outcome(client.incr('count')); if (!sent.ok) return; answered = sent.value; } })();
    await waitUntil(() => answered > 200, '쓰는 중');
    await host('kill', 5);
    stopped = true;
    await Promise.race([writing, sleep(1000)]);
    const seen = answered;
    await back(client, 5);
    return { before, size: Number(size), status, value: await client.get('stock:42'), answered: seen, left: Number(await client.get('count')), fsync: await setting(client, 'appendfsync') };
  },

  async fill() {
    const client = await open(1);
    await fill(client);
    const { used_memory: used } = await infoOf(client, 'memory');
    return { used: Number(used), status: await saveNow(client), keys: await client.dbSize() };
  },
  // 저장이 끝나기 전에 바꾸도록 키마다 저장을 늦춘다.
  async copied(kind) {
    const client = await open(1);
    await client.configSet('rdb-key-save-delay', '-10'); // 열 키에 한 번꼴로 쉰다
    await client.bgSave();
    await waitUntil(async () => (await persistence(client)).rdb_bgsave_in_progress === '1', '저장 시작');
    await DURING[kind](client);
    const during = (await persistence(client)).rdb_bgsave_in_progress === '1';
    const done = await waitUntil(async () => { const now = await persistence(client); return now.rdb_bgsave_in_progress === '0' && now; }, '저장이 끝남', 50_000);
    return { during, status: done.rdb_last_bgsave_status, copied: Number(done.rdb_last_cow_size) };
  },
  async loading() {
    const client = await open(1);
    await host('kill', 1);
    const replies = [];
    let done = false;
    const asking = (async () => { while (!done) { const reply = await askRaw(1); if (reply && replies.at(-1) !== reply) replies.push(reply); done = reply?.startsWith('$'); await sleep(2); } })();
    await host('start', 1);
    await asking;
    await waitUntil(() => client.isReady, '다시 붙음');
    return { replies, keys: await client.dbSize() };
  },

  // 저장이 오래 걸리게 해 두고, 저장한 뒤에 9번을 더 담는다. 끄고 켜는 일은 바깥에서 한다.
  async slowSave() {
    const client = await open(1);
    await client.hIncrBy(CART, '7', 1);
    await saveNow(client);
    await client.hIncrBy(CART, '9', 1);
    await client.configSet('rdb-key-save-delay', '5000000');
    return { save: await setting(client, 'save') };
  },
  async write() {
    const client = await open(1);
    await client.hIncrBy(CART, '7', 1);
    return { save: await setting(client, 'save') };
  },
  async turnOn() {
    const client = await open(1);
    await client.hIncrBy(CART, '7', 1);
    await client.configSet('appendonly', 'yes');
    await waitUntil(async () => { const now = await persistence(client); return now.aof_rewrite_in_progress === '0' && now.aof_rewrite_scheduled === '0' && now.aof_last_bgrewrite_status === 'ok'; }, 'AOF 만들기');
    return { aof: await setting(client, 'appendonly') };
  },
  async read() {
    const client = await open(1);
    return { aof: await setting(client, 'appendonly'), left: await client.hGetAll(CART) };
  },
};

const [name, ...args] = process.argv.slice(2);
report(await scenes[name](...args));
process.exit(0);
