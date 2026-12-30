// PostgreSQL에서 두 표를 얻는다. 컨테이너 안에서 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';
import { FILL, follow, handover, LAG, SETUP, twice } from './scenes.mjs';

const book = openChapter('service-evolution/11-move-ownership');
const APPLY = book.codeOf('새 주인이 되기 전에 따라 적기');
const [close, , open] = book.codeOf('옛 쓰기를 닫고 새 쓰기를 열기').split(/^-- .*\n/m).slice(1);
const main = await session('main');
await main.rows(SETUP);
const differ = async () => (await main.one('SELECT count(*)::int AS n FROM ordering.shops o JOIN settlement.shops s USING (id) WHERE o.rate <> s.rate')).n;
const set = (schema, { value, shop }) => main.one(`UPDATE ${schema}.shops SET rate = $1, ver = ver + 1 WHERE id = $2 RETURNING id, rate, ver`, [value, shop]);
// 따라 적기는 정산 앱과 다른 계정으로 한다
const apply = async ({ id, rate, ver }) => {
  await main.rows('SET ROLE settlement_sync');
  await main.rows(APPLY, [id, rate, ver]);
  await main.rows('RESET ROLE');
};

const both = async (setting) => {
  await main.rows(FILL);
  for (const step of twice(setting)) await set(step.to, step);
  return differ();
};
const single = async (setting) => {
  await main.rows(FILL);
  const wrote = new Map();
  for (const step of follow(setting)) {
    if (step.kind === 'write') wrote.set(step.value, await set('ordering', step));
    else await apply(wrote.get(step.value));
  }
  return differ();
};
const shops = (n) => (n ? `${n}곳` : '없음');
const T1 = [
  ['두 DB에 차례로 씀', shops(await both({}))],
  ['위와 같고, 100번에 한 번 사이에 꺼짐', shops(await both({ crash: 0.01 }))],
  ['주인 하나에 쓰고 이벤트로 따라 적음', shops(await single({}))],
  ['위와 같고, 이벤트가 뒤바뀌고 두 번 옴', shops(await single({ shuffled: true }))],
];

// 저마다의 권한으로 쓴다. 권한이 없으면 거절로 센다
const as = async (role, step) => {
  await main.rows('BEGIN');
  await main.rows(`SET LOCAL ROLE ${role}`);
  const got = await main.run(`UPDATE ${role}.shops SET rate = $1, ver = ver + 1 WHERE id = $2 RETURNING id, rate, ver`, [step.value, step.shop]);
  await main.rows(got.ok ? 'COMMIT' : 'ROLLBACK');
  if (!got.ok && got.code !== '42501') throw new Error(got.message);
  return got.ok ? got.rows[0] : undefined;
};
// closeAt에 옛 쓰기를 닫고 openAt에 새 쓰기를 연다
const hand = async ({ closeAt = Infinity, openAt }) => {
  await main.rows(FILL);
  const queue = [];
  let refused = 0;
  let lost = 0;
  const gates = [[closeAt, close], [openAt, open]].filter(([at]) => at < Infinity);
  // 값은 저장한 차례다. 옛것이 새것을 덮거나, 새것이 버려지면 나중 저장이 사라진 것이다
  const rateOf = async (id) => (await main.one('SELECT rate FROM settlement.shops WHERE id = $1', [id])).rate;
  const drain = async (now) => {
    while (queue.length && queue[0].at + LAG <= now) {
      const { row } = queue.shift();
      const before = await rateOf(row.id);
      await apply(row);
      if (await rateOf(row.id) !== Math.max(before, row.rate)) lost += 1;
    }
  };
  for (const step of handover()) {
    while (gates.length && gates[0][0] <= step.at) { const [at, sql] = gates.shift(); await drain(at); await main.rows(sql); }
    await drain(step.at);
    const row = await as(step.side, step);
    if (!row) { refused += 1; continue; }
    if (step.side === 'ordering') queue.push({ at: step.at, row });
  }
  await drain(Infinity);
  return [lost ? `${lost}번` : '없음', refused ? `${refused}번` : '없음'];
};
const T2 = [
  ['설정만 바꿈', ...await hand({ openAt: 0 })],
  ['옛 쓰기를 닫자마자 새 쓰기를 엶', ...await hand({ closeAt: 60, openAt: 60 })],
  ['닫고, 남은 이벤트를 비우고, 엶', ...await hand({ closeAt: 60, openAt: 60 + LAG })],
];

// 쓰던 중인 트랜잭션이 끝나야 닫히고, 그 뒤의 쓰기는 거절된다
await main.rows(FILL);
const [writer, closer] = [await session('writer'), await session('closer')];
await writer.rows('SET ROLE ordering');
await writer.rows('BEGIN');
await writer.rows('UPDATE ordering.shops SET rate = 7 WHERE id = 1');
const closing = closer.rows(close);
const waited = Boolean(await waitBlocked(main, closer.pid));
await writer.rows('COMMIT');
await closing;
const after = (await writer.run('UPDATE ordering.shops SET rate = 8 WHERE id = 1')).code;
// 넘기기 전의 정산 앱은 쓰지 못한다
await main.rows(FILL);
const early = (await writer.run('RESET ROLE; SET ROLE settlement; UPDATE settlement.shops SET rate = 8 WHERE id = 1')).code;
await writer.run('RESET ROLE');
// 가게 줄에 주인을 적으면, 주인이 바뀌기를 기다린 쓰기는 한 줄도 바꾸지 못한다
await closer.rows('BEGIN');
await closer.rows("UPDATE ordering.owned SET owner = 'settlement' WHERE id = 1");
const late = writer.rows("UPDATE ordering.owned SET rate = 9 WHERE id = 1 AND owner = 'ordering' RETURNING id");
const heldBack = Boolean(await waitBlocked(main, writer.pid));
await closer.rows('COMMIT');
const changed = (await late).length;
report({ T1, T2, waited, after, early, heldBack, changed });
await Promise.all([writer.end(), closer.end(), main.end()]);
