// 새 규칙으로 다시 변환하는 동안 새 원문이 오게 하고, 저장하는 방법마다 틀린 상품을 센다.
import { seeded } from '../collect-common/random.mjs';
import { named } from '../dtx-common/databases.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const sql = named(openChapter('data-collection/08-common-model').codeOf('규칙마다 따로 두고, 다 되면 바꾸기'));
const db = await session('admin');
await db.rows(`DROP TABLE IF EXISTS offer, latest, open_rule, single;
  CREATE TABLE offer (vendor text, product_key int, rule_no int, sent_no int NOT NULL, price bigint, PRIMARY KEY (vendor, product_key, rule_no));
  CREATE TABLE latest (vendor text, product_key int, sent_no int NOT NULL, PRIMARY KEY (vendor, product_key));
  CREATE TABLE open_rule (vendor text PRIMARY KEY, rule_no int NOT NULL);
  CREATE TABLE single (product_key int PRIMARY KEY, rule_no int NOT NULL, sent_no int NOT NULL, price int)`);

const [COUNT, CHUNK, NEW] = [1000, 100, 300];
const convert = (raw, rule) => (rule === 1 ? raw.price : raw.price - 3000);
const firstRaw = (key) => ({ key, no: key + 1, price: 20_000 + key });

// 시간의 순서로 늘어놓은 일. 다시 변환은 100개씩 읽고 0.9 뒤에 저장한다. 5보다 먼저 온 원문은 옛 워커가 맡는다.
const timeline = () => {
  const random = seeded(18);
  const keys = Array.from({ length: COUNT }, (_, key) => key).sort(() => random() - 0.5).slice(0, NEW);
  const arrivals = keys.map((key) => ({ at: random() * 10, kind: 'arrive', key })).sort((a, b) => a.at - b.at)
    .map((event, i) => ({ ...event, raw: { key: event.key, no: COUNT + 1 + i, price: 30_000 + event.key } }));
  const jobs = Array.from({ length: COUNT / CHUNK }, (_, chunk) => [{ at: chunk, kind: 'read', chunk }, { at: chunk + 0.9, kind: 'write', chunk }]).flat();
  return [...arrivals, ...jobs].sort((a, b) => a.at - b.at);
};
// store: { put(raw, rules), shown() → [{ rule_no, price }] }
const replay = async ({ put, shown, rulesOf, settle }) => {
  const raws = Array.from({ length: COUNT }, (_, key) => firstRaw(key));
  const held = new Map();
  let mixed = false;
  const steps = {
    arrive: async ({ at, key, raw }) => { raws[key] = raw; await put(raw, rulesOf(at)); },
    read: async ({ chunk }) => { held.set(chunk, raws.slice(chunk * CHUNK, (chunk + 1) * CHUNK)); },
    write: async ({ chunk }) => {
      for (const raw of held.get(chunk)) await put(raw, [2]);
      mixed ||= new Set((await shown()).map((row) => row.rule_no)).size > 1;
    },
  };
  for (const event of timeline()) await steps[event.kind](event);
  const opened = await settle?.(raws);
  const rows = await shown();
  return { wrong: rows.filter((row) => Number(row.price) !== convert(raws[row.product_key], 2)).length, mixed, opened };
};

const inOneRow = async (condition) => {
  await db.rows('TRUNCATE single');
  const put = async (raw, [rule]) => db.rows(`INSERT INTO single AS o VALUES ($1, $2, $3, $4) ON CONFLICT (product_key) DO UPDATE
    SET rule_no = excluded.rule_no, sent_no = excluded.sent_no, price = excluded.price WHERE ${condition}`, [raw.key, rule, raw.no, convert(raw, rule)]);
  for (let key = 0; key < COUNT; key += 1) await put(firstRaw(key), [1]);
  return replay({ put, shown: () => db.rows('SELECT product_key, rule_no, price FROM single'), rulesOf: (at) => (at < 5 ? [1] : [2]) });
};
const byRule = async () => {
  await db.rows(`TRUNCATE offer, latest, open_rule; INSERT INTO open_rule VALUES ('ga', 1)`);
  const put = async (raw, rules) => {
    await db.rows('BEGIN');
    await db.rows(`INSERT INTO latest AS l VALUES ('ga', $1, $2) ON CONFLICT (vendor, product_key) DO UPDATE SET sent_no = excluded.sent_no WHERE l.sent_no < excluded.sent_no`, [raw.key, raw.no]);
    for (const rule of rules) await db.rows(sql.putOffer, ['ga', raw.key, rule, raw.no, convert(raw, rule)]);
    await db.rows('COMMIT');
  };
  for (let key = 0; key < COUNT; key += 1) await put(firstRaw(key), [1]);
  const open = async () => (await db.run(sql.openRule, ['ga', 2])).count;
  const settle = async (raws) => {
    const early = await open();
    for (const raw of raws) await put(raw, [2]);
    return [early, await open(), await open()];
  };
  const shown = () => db.rows(`SELECT product_key, rule_no, price FROM offer JOIN open_rule USING (vendor, rule_no)`);
  return replay({ put, shown, settle, rulesOf: (at) => (at < 5 ? [1] : [1, 2]) });
};

const result = [
  await inOneRow('true'),
  await inOneRow('excluded.rule_no >= o.rule_no'),
  await inOneRow('(excluded.sent_no, excluded.rule_no) > (o.sent_no, o.rule_no)'),
  await byRule(),
];
await db.end();
report(result);
