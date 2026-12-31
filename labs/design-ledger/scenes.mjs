// 포인트를 잔액 칸 하나로 둘 때와 움직임을 적는 표로 둘 때, 같은 고장이 무엇을 남기는지 PostgreSQL에서 견준다.
import { withSource } from '../flow-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/03-ledger');
const SCHEMA = `CREATE TABLE wallet (customer_id bigint PRIMARY KEY, balance bigint NOT NULL);
${book.codeOf('포인트의 움직임을 적는 표')}
INSERT INTO wallet VALUES (7, 1000);
INSERT INTO entry VALUES ('open-7', 7, 1000);`;
const add = (db, key, amount) => db.run(book.codeOf('움직임 하나 적기').replace('$1', `'${key}'`).replace('$2', 7).replace('$3', amount));
const change = (db, amount) => db.run(`UPDATE wallet SET balance = balance + ${amount} WHERE customer_id = 7`);
const FAULTS = {
  '300점을 씀': { answer: 700, wallet: (db) => change(db, -300), entry: (db) => add(db, 'order-1', -300) },
  '같은 적립이 두 번 옴': { answer: 1_200, wallet: (db) => { change(db, 200); change(db, 200); }, entry: (db) => { add(db, 'review-9', 200); add(db, 'review-9', 200); } },
  '운영자가 500점을 잘못 뺐다가 되돌림': { answer: 1_000, wallet: (db) => { change(db, -500); change(db, 500); }, entry: (db) => { add(db, 'admin-3', -500); add(db, 'admin-3-undo', 500); } },
};
export const T1 = () => withSource(async (db) => Object.entries(FAULTS).map(([name, { answer, wallet, entry }]) => {
  db.run(`DROP TABLE IF EXISTS wallet, entry; ${SCHEMA}`);
  wallet(db);
  entry(db);
  const [balance] = db.one('SELECT balance FROM wallet WHERE customer_id = 7');
  const [sum, lines] = db.one(`SELECT sum(amount), count(*) - 1 FROM entry WHERE customer_id = 7`);
  return [name, `${answer.toLocaleString('en-US')}점`, `${Number(balance).toLocaleString('en-US')}점`, `${Number(sum).toLocaleString('en-US')}점, ${lines}줄`];
}));
/** 손님 한 명의 포인트를 여러 요청이 함께 쓴다. 쓸 수 있는 만큼만 나가야 한다 */
export const spendTogether = () => withSource(async (db) => {
  db.run(SCHEMA);
  const sql = book.codeOf('남은 만큼만 쓰기').replaceAll('$2', '7').replaceAll('$3', '400');
  await Promise.all(Array.from({ length: 6 }, (_, index) => db.later(sql.replaceAll('$1', `'order-${index}'`).split(';').map((one) => one.trim()).filter(Boolean)).catch(() => {})));
  const [sum] = db.one('SELECT sum(amount) FROM entry WHERE customer_id = 7');
  const [balance] = db.one('SELECT balance FROM wallet WHERE customer_id = 7');
  return { sum: Number(sum), balance: Number(balance) };
});
