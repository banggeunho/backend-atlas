// 늦게 도착한 답과 기한을 PostgreSQL에서 확인한다.
import { named } from '../dtx-common/databases.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const sql = named(openChapter('data-collection/11-missing-or-gone').codeOf('본 때와 판매 기한을 함께 적기'));
const [db, other, watch] = await Promise.all(['db', 'other', 'watch'].map((name) => session(name)));
await db.rows(`DROP TABLE IF EXISTS offer; CREATE TABLE offer (vendor text, product_key text, state text NOT NULL, price int, sent_no bigint NOT NULL,
  seen_at timestamptz NOT NULL, sell_until timestamptz NOT NULL, PRIMARY KEY (vendor, product_key))`);
const reset = () => db.rows(`TRUNCATE offer; INSERT INTO offer VALUES ('ga', '7031', 'selling', 21000, 1, now() - interval '3 days', now() - interval '2 days')`);
const seen = (client, state, price, no, ago = '0 min') => client.run(sql.seen.replaceAll('$6', `(now() - interval '${ago}')`), ['ga', '7031', state, price, no]);
const stored = async () => (await db.one('SELECT price FROM offer')).price;

// answers: 도착한 순서로 늘어놓은 답
const arrive = async (answers, save) => { await reset(); for (const answer of answers) await save(answer); return stored(); };
const byArrival = ({ price }) => db.rows('UPDATE offer SET price = $1', [price]);
const bySent = ({ price, no }) => seen(db, 'selling', price, no);
const orders = [
  await arrive([{ no: 3, price: 22000 }, { no: 2, price: 21000 }], byArrival),
  await arrive([{ no: 3, price: 22000 }, { no: 2, price: 21000 }], bySent),
  await arrive([{ no: 3, price: 21000 }, { no: 2, price: 22000 }], bySent),
];

const canSell = async () => (await db.run(sql.canSell, ['ga', '7031'])).count;
await reset();
const lateButSelling = await canSell(); // 상태는 판매 중이지만 기한이 지났다
const expired = (await db.run(sql.expire)).count;
const twice = (await db.run(sql.expire)).count;
await seen(db, 'selling', 22000, 5);
const back = await canSell();
await seen(db, 'soldOut', null, 6);
const kept = await stored(); // 품절에 가격이 없어도 아는 가격을 지우지 않는다
// 새로 본 것이 커밋되기 전에 기한 작업이 오면, 기다렸다가 새 기한을 보고 건너뛴다.
await reset();
await db.rows('BEGIN');
await seen(db, 'selling', 22000, 7);
const expiring = other.run(sql.expire);
await waitBlocked(watch, other.pid);
await db.rows('COMMIT');
const raced = (await expiring).count;
// 하루 넘게 늦은 “판매 중”은 확인 중으로 적는다.
await seen(db, 'selling', 22000, 8, '25 hours');
const tooLate = (await db.one('SELECT state FROM offer')).state;
await Promise.all([db, other, watch].map((client) => client.end()));
report({ orders, lateButSelling, expired, twice, back, kept, raced, tooLate });
