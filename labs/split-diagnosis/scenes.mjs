// 고장마다 두 테이블을 만들고, 원고의 조회로 견준다. 컨테이너 안에서 돌린다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';
import { END, FAULTS, makeEvents } from './events.mjs';

const book = openChapter('data-split/12-diagnosis');
const db = await session('compare');
const DAY = '2026-12-01T00:00:00+09:00';

const apply = {
  place: (rows, { no, at, amount }) => rows.set(no, { id: no, placed: at, amount, status: 'NEW', version: 1 }),
  pay: (rows, { no }) => rows.has(no) && rows.set(no, { ...rows.get(no), status: 'PAID', version: rows.get(no).version + 1 }),
  erase: (rows, { no }) => rows.delete(no),
};
const play = (events, fault, side) => {
  const rows = new Map();
  events.filter((event) => event.at < (fault.until ?? END) && event.reached[side]).forEach((event) => apply[event.kind](rows, event));
  return [...rows.values()];
};
const load = async (table, rows, shift = 0) => {
  await db.rows(`DROP TABLE IF EXISTS ${table}; CREATE TABLE ${table} (id bigint PRIMARY KEY, placed_at timestamptz NOT NULL, amount int NOT NULL, status text NOT NULL, version int NOT NULL)`);
  await db.rows(`INSERT INTO ${table} SELECT id, $1::timestamptz + (placed + $3) * interval '1 second', amount, status, version
    FROM jsonb_to_recordset($2::jsonb) AS r(id bigint, placed int, amount int, status text, version int)`, [DAY, JSON.stringify(rows), shift]);
};
const setUp = async (name, changed = {}) => {
  const fault = { ...FAULTS[name], ...changed };
  const events = makeEvents().map((event) => ({ ...event, reached: fault.route(event) }));
  await load('old_orders', play(events, fault, 'old'));
  await load('new_orders', play(events, fault, 'fresh'), fault.shift);
};
const compare = async () => db.one(book.codeOf('세 가지로 세기'));
const spread = async () => db.rows(book.codeOf('언제 생긴 차이인지 보기'));
const counts = async () => db.one('SELECT (SELECT count(*)::int FROM old_orders) old, (SELECT count(*)::int FROM new_orders) fresh');

const differing = async () => (await db.rows(`SELECT id FROM old_orders o FULL JOIN new_orders n USING (id)
  WHERE (o.placed_at, o.amount, o.status) IS DISTINCT FROM (n.placed_at, n.amount, n.status)`)).map(({ id }) => id);
const repair = (ids) => db.rows(book.codeOf('어긋난 행만 다시 가져오기'), [ids]);

const scenes = {
  shapes: async () => {
    const seen = {};
    for (const name of Object.keys(FAULTS)) {
      await setUp(name);
      const hours = await spread();
      seen[name] = { ...(await counts()), ...(await compare()), hours: hours.length, first: hours[0]?.hour };
    }
    return seen;
  },
  // 잠시 뒤 다시 견준다. 늦은 것뿐이었다면 차이가 사라진다.
  again: async () => {
    await setUp('late', { route: () => ({ old: true, fresh: true }) });
    return compare();
  },
  shift: async () => {
    await setUp('convert');
    const seen = await db.one('SELECT count(DISTINCT n.placed_at - o.placed_at)::int AS kinds, extract(hour FROM min(n.placed_at - o.placed_at))::int AS hours FROM old_orders o JOIN new_orders n USING (id)');
    await repair(await differing());
    return { ...seen, left: (await compare()).changed };
  },
  // 어긋난 행을 옛 DB에서 다시 가져온다. 그사이 새 DB에서 더 고친 행은 덮지 않는다.
  repair: async () => {
    await setUp('dual');
    const before = await compare();
    const ahead = await db.one(`UPDATE new_orders SET amount = 77, version = 9 WHERE id = (SELECT min(o.id) FROM old_orders o JOIN new_orders n USING (id) WHERE o.status <> n.status) RETURNING id`);
    await repair(await differing());
    const kept = await db.one('SELECT amount, version FROM new_orders WHERE id = $1', [ahead.id]);
    return { before, after: await compare(), kept };
  },
};
report(await scenes[process.argv[2]]());
await db.end();
