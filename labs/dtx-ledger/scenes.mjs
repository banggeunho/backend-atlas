// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { inTransaction, named, openDatabases } from '../dtx-common/databases.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('distributed-transactions/10-ledger');
const sql = { ...named(book.codeOf('거래 하나 적기')), ...named(book.codeOf('원장을 검사하는 조회')) };
const isMember = (account) => account.startsWith('member:');

const open = async () => {
  const { point_db: db } = await openDatabases({
    point_db: `CREATE TABLE orders (order_id bigint PRIMARY KEY, account text NOT NULL, points int NOT NULL, state text NOT NULL); ${book.codeOf('거래 원장과 잔액')}`,
  });
  return db;
};
class Refused extends Error {}
// SQL 오류를 0줄로 여기지 않고 그대로 던져 롤백한다.
const changed = async (db, name, params) => {
  const { ok, count, message } = await db.run(sql[name], params);
  if (!ok) throw new Error(message);
  return count;
};
const same = (entry, { order, from, to, amount, closes }) => String(entry.order_id) === String(order) && entry.from_account === from && entry.to_account === to && entry.amount === amount && entry.closes === closes;
const closesRight = (hold, { order, to, amount }) => hold?.to_account === 'hold' && String(hold.order_id) === String(order) && hold.amount === amount && (!isMember(to) || hold.from_account === to);
const post = async (db, { source, order = null, from, to, amount, closes = null }) => {
  try {
    return await inTransaction(db, async () => {
      if (closes && !closesRight(await db.one(sql.findEntry, [closes]), { order, to, amount })) throw new Refused('wrongHold');
      const saved = await changed(db, 'saveEntry', [source, order, from, to, amount, new Date(Date.now() - 2 * 86_400_000), closes]);
      if (saved === 0) {
        const [entry] = await db.rows(sql.findEntry, [source]);
        return entry && same(entry, { order, from, to, amount, closes }) ? 'exists' : 'mismatch';
      }
      const [account, change] = isMember(from) ? [from, -amount] : [to, amount];
      if (!isMember(account) || await changed(db, 'moveBalance', [account, change])) return 'saved';
      throw new Refused(await db.one('SELECT FROM wallet WHERE account = $1', [account]) ? 'short' : 'noWallet');
    });
  } catch (error) { if (error instanceof Refused) return error.message; throw error; }
};
const move = (id, member, returnNo = `${7000 + id}`) => ({
  hold: { source: `order-${id}/hold`, order: id, from: member, to: 'hold', amount: 3000 },
  spend: { source: `order-${id}/spend`, order: id, from: 'hold', to: 'spent', amount: 3000, closes: `order-${id}/hold` },
  cancel: { source: `order-${id}/cancel`, order: id, from: 'hold', to: member, amount: 3000, closes: `order-${id}/hold` },
  back: { source: `return-${returnNo}/point`, order: id, from: 'spent', to: member, amount: 3000 },
});
const join = async (db, member, amount = 100000) => {
  await db.rows('INSERT INTO wallet VALUES ($1, 0)', [member]);
  if (amount) await post(db, { source: `grant/${member}`, from: 'issued', to: member, amount });
};

// 스무 건을 바르게 적는다. 짝수는 완료, 홀수는 반품까지 끝난 주문이다. skip에 든 거래는 적지 않는다.
const fill = async (db, skip) => {
  await join(db, 'member:1');
  await join(db, 'member:2');
  for (let id = 1; id <= 20; id += 1) {
    const steps = id % 2 ? ['hold', 'spend', 'back'] : ['hold', 'spend'];
    await db.rows('INSERT INTO orders VALUES ($1, $2, 3000, $3)', [id, 'member:1', id % 2 ? 'returned' : 'completed']);
    for (const name of steps) if (skip !== `${id}/${name}`) await post(db, move(id, 'member:1')[name]);
  }
};
const mistakes = {
  async none(db) { await fill(db); },
  async balanceOnly(db) { await fill(db); await db.rows(`UPDATE wallet SET balance = balance + 5000 WHERE account = 'member:1'`); },
  async twice(db) { await fill(db); await post(db, { ...move(3, 'member:1').back, source: 'request-9f2c' }); },
  async noSpend(db) { await fill(db, '4/spend'); },
  async open(db) { await fill(db); await db.rows(`INSERT INTO orders VALUES (21, 'member:1', 3000, 'open')`); await post(db, { ...move(21, 'member:1').hold }); await db.rows(`UPDATE ledger SET happened_at = now() WHERE order_id = 21`); },
  async wrongMember(db) { await fill(db, '5/back'); await post(db, move(5, 'member:2').back); },
};

const scenes = {
  async checks() {
    const rows = {};
    for (const [mistake, make] of Object.entries(mistakes)) {
      const db = await open();
      await make(db);
      const found = [];
      for (const name of ['wrongBalance', 'oldHold', 'wrongOrder']) found.push((await db.rows(sql[name])).length);
      rows[mistake] = found;
      await db.end();
    }
    return rows;
  },
  // 같은 회원의 주문 여럿이 겹쳐도 잔액이 음수가 되지 않고, 같은 출처는 한 번이다.
  async overlap() {
    const db = await open();
    await join(db, 'member:1', 5000);
    const other = await session('other', { database: 'point_db' });
    const two = await Promise.all([post(db, move(1, 'member:1').hold), post(other, move(2, 'member:1').hold)]);
    const same = await Promise.all([post(db, { source: 'return-R1/point', order: 1, from: 'spent', to: 'member:1', amount: 3000 }), post(other, { source: 'return-R1/point', order: 1, from: 'spent', to: 'member:1', amount: 3000 })]);
    return { two: two.sort(), same: same.sort(), balance: (await db.one('SELECT balance FROM wallet')).balance, wrong: (await db.rows(sql.wrongBalance)).length };
  },
  // 보류 하나는 완료나 취소 가운데 하나로만 끝나고, 같은 출처에 다른 금액이 오면 알아챈다.
  async guards() {
    const db = await open();
    await join(db, 'member:1', 5000);
    const { hold, spend, cancel } = move(1, 'member:1');
    const answers = [];
    for (const entry of [hold, spend, cancel, { ...hold, amount: 2000 }, spend]) answers.push(await post(db, entry));
    return { answers, balance: (await db.one('SELECT balance FROM wallet')).balance };
  },
  // 없는 보류나 남의 보류를 끝내지 못하고, 오류와 행이 없는 회원을 성공으로 답하지 않는다.
  async wrongHolds() {
    const db = await open();
    await join(db, 'member:1', 9000);
    await join(db, 'member:2', 0);
    const { hold, spend, cancel, back } = move(1, 'member:1');
    const answers = [await post(db, spend), await post(db, hold), await post(db, { ...cancel, to: 'member:2' }), await post(db, { ...spend, order: 2 }), await post(db, spend)];
    answers.push(await post(db, back), await post(db, move(1, 'member:1', '9002').back), await post(db, move(3, 'member:9').hold));
    await db.rows(`UPDATE wallet SET balance = 2147483000 WHERE account = 'member:2'`);
    const broken = await post(db, { source: 'grant/big', from: 'issued', to: 'member:2', amount: 5000 }).then(() => 'saved', () => 'error');
    const left = (await db.rows(`SELECT FROM ledger WHERE source = 'grant/big'`)).length;
    await db.rows(`DELETE FROM wallet WHERE account = 'member:1'`);
    return { answers, broken, left, lostWallet: (await db.rows(sql.wrongBalance)).map((row) => row.account).sort() };
  },
  // 기초 잔액을 옛 코드가 도는 동안 적으면 갈라지고, 내린 뒤에 적으면 맞는다.
  async opening() {
    const results = [];
    for (const early of [true, false]) {
      const db = await open();
      await db.rows(`INSERT INTO wallet VALUES ('member:1', 8000)`);
      await join(db, 'member:2', 500);
      const old = () => db.rows(`UPDATE wallet SET balance = balance - 1000 WHERE account = 'member:1'`);
      const writeOpening = () => inTransaction(db, async () => {
        for (const { account, balance } of await db.rows('SELECT account, balance FROM wallet ORDER BY account FOR UPDATE')) {
          const { total } = await db.one('SELECT coalesce(sum(CASE WHEN to_account = $1 THEN amount ELSE -amount END), 0)::int AS total FROM ledger WHERE $1 IN (from_account, to_account)', [account]);
          const gap = balance - total;
          const [from, to] = gap > 0 ? ['opening', account] : [account, 'opening'];
          if (gap) await db.rows(sql.saveEntry, [`opening/${account}`, null, from, to, Math.abs(gap), new Date(), null]);
        }
      });
      await post(db, move(1, 'member:1').hold);
      if (early) await writeOpening();
      await old();
      if (!early) await writeOpening();
      results.push((await db.rows(sql.wrongBalance)).length);
      await db.end();
    }
    return results;
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
