// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 설계 문제의 데이터 1%를 넣고 메모리를 재거나, 세션과 상품을 한 서버에 두고 가득 채운다.
import { connect, infoOf, outcome, report, urlOf, waitUntil } from '../redis-common/client.mjs';

const CHUNK = 500;
const range = (n) => Array.from({ length: n }, (_, i) => i);
const inChunks = async (count, send) => { for (let at = 0; at < count; at += CHUNK) await Promise.all(range(Math.min(CHUNK, count - at)).map((i) => send(at + i))); };
const client = await connect();
const used = async () => Number((await infoOf(client, 'memory')).used_memory);
const emptied = async () => { await client.flushAll(); await waitUntil(async () => (await infoOf(client, 'memory')).lazyfree_pending_objects === '0', '뒤에서 비우기가 끝남'); };
const idOf = (i) => String(1_000_000 + i * 37);
const sum = (values) => values.reduce((a, b) => a + b, 0);

// 원고의 표에 적은 수의 1%. raw는 값의 글자만 더한 어림이다.
const DATA = {
  상품: { count: 1_000, raw: 2_000, put: (i) => client.set(`product:${idOf(i)}`, 'x'.repeat(2_000), { EX: 300 + (i % 60) }) },
  세션: { count: 10_000, raw: 200, put: (i) => client.set(`session:${idOf(i)}${idOf(i)}${idOf(i)}`, 'x'.repeat(200), { EX: 1_800 }) },
  장바구니: { count: 5_000, raw: 5 * 8, put: (i) => client.multi().hSet(`cart:${idOf(i)}`, Object.fromEntries(range(5).map((n) => [idOf(i + n), '1']))).expire(`cart:${idOf(i)}`, 1_209_600).exec() },
  재고: { count: 1_000, raw: 4, put: (i) => client.set(`stock:${idOf(i)}`, String(1_000 + i), { EX: 5 + 600 }) },
  순위: { count: 1_000, raw: 15, put: (i) => client.zAdd('rank:2026-12-29', { score: i * 7, value: idOf(i) }) },
  '요청 제한': { count: 3_000, raw: 1, put: (i) => client.set(`limit:coupon:${idOf(i)}`, '1', { EX: 60 + 600 }) },
};
const measure = async () => {
  const found = {};
  for (const [name, { count, raw, put }] of Object.entries(DATA)) {
    // 연결의 버퍼가 자란 뒤, 뒤에서 비우기까지 끝난 값을 바탕으로 삼는다.
    await inChunks(count, put);
    await emptied();
    const before = await used();
    await inChunks(count, put);
    found[name] = { raw: raw * count * 100, real: (await used() - before) * 100, count: count * 100 };
  }
  return { found, raw: sum(Object.values(found).map((one) => one.raw)), real: sum(Object.values(found).map((one) => one.real)) };
};

// 세션을 먼저 넣고, 상품을 한도보다 많이 넣는다. sessionsAt이 2면 세션은 다른 서버에 있다.
const SESSIONS = 5_000;
const fill = async (policy, sessionsAt) => {
  const home = await connect({ url: urlOf(Number(sessionsAt)) });
  await client.configSet('maxmemory-policy', policy);
  await inChunks(SESSIONS, (i) => home.set(`session:${i}`, 'x'.repeat(200), { EX: 1_800 }));
  const errors = new Set();
  let refused = 0;
  await inChunks(40_000, async (i) => {
    try { await client.set(`product:${i}`, 'x'.repeat(2_000), { EX: 300 }); } catch (error) { refused += 1; errors.add(error.message.split(' ')[0]); }
  });
  const left = await home.exists(range(SESSIONS).map((i) => `session:${i}`));
  const login = await outcome(home.set('session:new', 'x'.repeat(200), { EX: 1_800 }));
  return { sessions: SESSIONS, left, refused, errors: [...errors], login, evicted: Number((await infoOf(client, 'stats')).evicted_keys) };
};

report(await ({ measure, fill })[process.argv[2]](...process.argv.slice(3)));
process.exit(0);
