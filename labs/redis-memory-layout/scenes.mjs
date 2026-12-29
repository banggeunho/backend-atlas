// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 크기는 서버가 세는 used_memory의 차이와 MEMORY USAGE로 잰다.
import { gzipSync } from 'node:zlib';
import { RESP_TYPES } from 'redis';
import { openChapter } from '../redis-common/manuscript.mjs';
import { connect, infoOf, report, sleep, waitUntil } from '../redis-common/client.mjs';

const CHUNK = 1_000;
const client = await connect();
const range = (n) => Array.from({ length: n }, (_, i) => i);
// 키 이름의 길이가 섞이지 않게 번호를 여덟 자리로 채운다.
const idOf = (i) => String(i).padStart(8, '0');
const valueOf = (i, size) => `${idOf(i)}${'x'.repeat(size)}`.slice(0, size);

const memory = async () => {
  const info = await infoOf(client, 'memory');
  return Object.fromEntries(['used_memory', 'used_memory_rss', 'allocator_allocated', 'allocator_active', 'allocator_resident', 'mem_fragmentation_ratio'].map((name) => [name, Number(info[name])]));
};
const settled = () => waitUntil(async () => (await infoOf(client, 'memory')).lazyfree_pending_objects === '0', '뒤에서 비우기가 끝남');
// INFO의 할당자 값과 RSS는 주기 작업이 100ms마다 모은 표본이다. PURGE 뒤의 표본이 모일 때까지 기다린다.
const purged = async () => { await settled(); await client.sendCommand(['MEMORY', 'PURGE']); await sleep(500); return memory(); };
const reset = async () => { await client.flushAll(); await settled(); };
const inChunks = async (count, send) => {
  for (let at = 0; at < count; at += CHUNK) await Promise.all(range(Math.min(CHUNK, count - at)).map((i) => send(at + i)));
};
const usageOf = (key) => client.sendCommand(['MEMORY', 'USAGE', key, 'SAMPLES', '0']).then(Number);
const encodingOf = (key) => client.sendCommand(['OBJECT', 'ENCODING', key]);

const WRITERS = {
  string: (size) => (i) => client.set(`product:${idOf(i)}`, valueOf(i, size)),
  stringTtl: (size) => (i) => client.set(`product:${idOf(i)}`, valueOf(i, size), { EX: 3600 }),
  shortName: (size) => (i) => client.set(`p:${idOf(i)}`, valueOf(i, size)),
  // 상품 100개를 해시 하나에 묶는다. 만료는 묶음에 하나 두거나(hash), 필드마다 다르게 둔다(hashFieldTtl).
  hash: (size) => (i) => {
    const key = `products:${idOf(Math.floor(i / 100))}`;
    const written = client.hSet(key, idOf(i), valueOf(i, size));
    return i % 100 === 0 ? Promise.all([written, client.expire(key, 3600)]) : written;
  },
  hashFieldTtl: (size) => (i) => client.hSetEx(`products:${idOf(Math.floor(i / 100))}`, { [idOf(i)]: valueOf(i, size) }, { expiration: { type: 'EX', value: 3600 + (i % 600) } }),
};
const modes = {
  // 값 하나마다 드는 바이트. 묶은 해시의 인코딩도 본다.
  async bulk(kind, size, count, listpackValue = 64) {
    await client.configSet('hash-max-listpack-value', String(listpackValue));
    await reset();
    const before = (await memory()).used_memory;
    await inChunks(Number(count), WRITERS[kind](Number(size)));
    const after = (await memory()).used_memory;
    const key = await client.randomKey();
    return { each: (after - before) / Number(count), total: after - before, encoding: await encodingOf(key), usage: await usageOf(key) };
  },
  async one(size, ttl, key = 'product:00000042') {
    await reset();
    await client.set(key, valueOf(42, Number(size)), ttl ? { EX: 3600 } : {});
    return { usage: await usageOf(key), encoding: await encodingOf(key) };
  },
  // 값이 한 덩어리로 남는 가장 긴 바이트 수. 키의 길이에 따라 달라지는지 본다.
  async embedded(key, ttl) {
    const encodings = [];
    for (const size of range(130)) encodings.push((await modes.one(size + 8, ttl, key)).encoding);
    return { longest: encodings.lastIndexOf('embstr') + 8 };
  },
  // 작은 모양의 한도와 한도를 하나 넘긴 때의 인코딩과 크기.
  async limits() {
    await reset();
    const look = async (key) => ({ encoding: await encodingOf(key), usage: await usageOf(key) });
    const hash = async (key, count, nameSize, valueSize) => { for (const i of range(count)) await client.hSet(key, valueOf(i, nameSize), valueOf(i, valueSize)); return look(key); };
    const set = async (key, members) => { for (const member of members) await client.sAdd(key, member); return look(key); };
    const zset = async (key, count, size) => { for (const i of range(count)) await client.zAdd(key, { score: i, value: valueOf(i, size) }); return look(key); };
    return {
      hash512: await hash('h512', 512, 8, 20), hash513: await hash('h513', 513, 8, 20),
      hashValue64: await hash('v64', 5, 8, 64), hashValue65: await hash('v65', 5, 8, 65),
      hashName64: await hash('n64', 5, 64, 8), hashName65: await hash('n65', 5, 65, 8),
      setInt512: await set('i512', range(512).map(String)), setInt513: await set('i513', range(513).map(String)),
      set128: await set('s128', range(128).map((i) => `u${i}`)), set129: await set('s129', range(129).map((i) => `u${i}`)),
      setValue65: await set('s65', ['x'.repeat(65)]),
      zset128: await zset('z128', 128, 8), zset129: await zset('z129', 129, 8), zsetValue65: await zset('z65', 1, 65),
    };
  },
  // 512개짜리 해시가 넘었다가 다시 줄면.
  async shrink() {
    await reset();
    for (const i of range(513)) await client.hSet('h', idOf(i), 'x');
    await client.hDel('h', range(500).map(idOf));
    const [fields, encoding, dumped] = [await client.hLen('h'), await encodingOf('h'), await client.withTypeMapping({ [RESP_TYPES.BLOB_STRING]: Buffer }).dump('h')];
    await client.restore('again', 0, dumped);
    return { fields, encoding, restored: await encodingOf('again') };
  },
  // 한도를 올려도 이미 있는 해시는 그대로다.
  async raise() {
    await reset();
    await client.hSet('old', 'a', 'x'.repeat(100));
    await client.configSet('hash-max-listpack-value', '128');
    await client.hSet('old', 'b', 'x');
    await client.hSet('new', 'a', 'x'.repeat(100));
    return { old: await encodingOf('old'), new: await encodingOf('new') };
  },
  // 필드 1,000개 가운데 10개만 큰 해시를 기본값과 SAMPLES 0으로 잰다.
  async samples() {
    await reset();
    for (const i of range(1_000)) await client.hSet('h', idOf(i), 'x'.repeat(i % 100 === 50 ? 10_000 : 20));
    return { all: await usageOf('h'), byDefault: Number(await client.sendCommand(['MEMORY', 'USAGE', 'h'])) };
  },
  // 먼저 넣은 절반을 지운 직후와, 아무것도 하지 않고 seconds초를 기다린 뒤.
  async wait(count, seconds) {
    await inChunks(Number(count), WRITERS.string(100));
    const full = await memory();
    await inChunks(Number(count) / 2, (i) => client.unlink(`product:${idOf(i)}`));
    await settled();
    await sleep(500);
    const soon = await memory();
    await sleep(Number(seconds) * 1_000);
    return { full, soon, later: await memory() };
  },
  // 절반을 지운 뒤의 두 메모리. 흩어서 지울 때와 먼저 넣은 쪽을 몰아서 지울 때를 견준다.
  // 할당자가 돌려주려고 미뤄 둔 페이지가 섞이지 않게, 잴 때마다 MEMORY PURGE를 먼저 부른다.
  async release(pattern, count) {
    const total = Number(count);
    const isGone = pattern === 'scattered' ? (i) => i % 2 === 1 : (i) => i < total / 2;
    const gone = range(total).filter(isGone);
    const each = async (send) => { for (let at = 0; at < gone.length; at += CHUNK) await Promise.all(gone.slice(at, at + CHUNK).map(send)); };
    const empty = await purged();
    await inChunks(total, WRITERS.string(100));
    const full = await purged();
    await each((i) => client.unlink(`product:${idOf(i)}`));
    const half = await purged();
    await each(WRITERS.string(100));
    return { empty, full, half, refilled: await purged() };
  },
  // 100바이트 값을 하나 걸러 지운 뒤 다른 크기의 값을 넣는다. rewrite면 남은 값도 그 크기로 다시 쓴다.
  async reslot(size, count, rewrite) {
    const total = Number(count);
    await inChunks(total, WRITERS.stringTtl(100));
    const full = await purged();
    await inChunks(total / 2, (i) => client.unlink(`product:${idOf(i * 2 + 1)}`));
    const half = await purged();
    await inChunks(total / 2, (i) => WRITERS.stringTtl(Number(size))(i * 2 + 1));
    const added = await purged();
    if (rewrite) await inChunks(total / 2, (i) => WRITERS.stringTtl(Number(size))(i * 2));
    return { full, half, added, ...(rewrite && { rewritten: await purged() }) };
  },
  // 하나 걸러 지운 서버에서 조각 모으기를 켠다. 켜기 전에 같은 시간을 그냥 두어도 줄지 않는지 먼저 본다.
  async defrag(count) {
    await inChunks(Number(count), WRITERS.string(100));
    await inChunks(Number(count) / 2, (i) => client.unlink(`product:${idOf(i * 2 + 1)}`));
    const before = await purged();
    await sleep(3_000);
    const idle = await purged();
    await client.configSet({ 'active-defrag-ignore-bytes': '1mb', activedefrag: 'yes' });
    await waitUntil(async () => (await memory()).allocator_active < before.allocator_active * 0.8, '조각 모으기를 시작함', 30_000);
    // 옮길 것이 남지 않아도 훑기는 이어지므로, 1초 동안 더 줄지 않으면 마친 것으로 본다.
    let last = Infinity;
    await waitUntil(async () => {
      const before1s = last;
      await sleep(1_000);
      last = (await memory()).allocator_active;
      return last > before1s * 0.99;
    }, '조각 모으기를 마침', 40_000);
    const after = await purged();
    await client.configSet('activedefrag', 'no');
    return { before, idle, after, keys: await client.dbSize() };
  },
  // 원고의 묶는 코드로 넣고 읽는다.
  async group() {
    await reset();
    const book = openChapter('redis/05-memory-layout');
    const { found } = await book.evaluate('상품 100개씩 해시에 묶기', { client, id: 4_242, summary: valueOf(42, 100) }, ['found']);
    const hash = 'products:42';
    const [left] = await client.hTTL(hash, '4242');
    // HSET만 부른 묶음은 만료가 없고, 넣을 때마다 EXPIRE를 부르면 묶음 전체의 만료가 밀린다.
    await client.hSet('plain', 'a', 'x');
    const plain = await client.ttl('plain');
    await client.expire('plain', 100);
    await client.hSet('plain', 'b', 'x');
    const kept = await client.ttl('plain');
    await client.expire('plain', 600);
    return { found: found.length, keys: (await client.keys('p*')).sort(), left, plain, kept, pushed: await client.ttl('plain') };
  },
  gzip() {
    const text = JSON.stringify({ id: 42, name: '운동화', price: 10_000, stock: 3, shipping: 'free', seller: 'A' }).slice(0, 100);
    return { json: Buffer.byteLength(text), zipped: gzipSync(text).length };
  },
};
const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
