// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 세 설계에 여섯 가지 일을 넣고, 잘못된 계좌로 정산되는지 본다.
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitUntil } from '../tx-common/session.mjs';

const book = openChapter('security/17-design-practice');
const { challengeOf, isSigned } = await evaluate(book.codeOf('확인을 이 변경 하나에 묶기'), { createHash, verify }, ['challengeOf', 'isSigned']);
const [CONFIRM, CANCEL] = book.codeOf('확인하고 기다리게 하기, 취소하기').split('\n\n');
const APPLY = book.codeOf('때가 된 변경을 한 번에 적용하기');
const [db, other] = [await session('db'), await session('other')];

const OWNER = { seller: 1, code: '111111', key: generateKeyPairSync('ed25519') };
const RIVAL = { seller: 2, code: '222222', key: generateKeyPairSync('ed25519') };
const people = { 1: OWNER, 2: RIVAL };
const [GOOD, BAD] = ['새 계좌', '빼앗은 사람의 계좌'];
const reset = () => db.rows(`
  DROP TABLE IF EXISTS seller, bank_change;
  CREATE TABLE seller (id int PRIMARY KEY, account text NOT NULL, change_id int);
  CREATE TABLE bank_change (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, seller_id int NOT NULL, account text NOT NULL,
    status text NOT NULL DEFAULT 'asked', signature bytea, expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes', notified_at timestamptz, nonce uuid NOT NULL DEFAULT gen_random_uuid());
  CREATE UNIQUE INDEX one_waiting ON bank_change (seller_id) WHERE status = 'waiting';
  INSERT INTO seller VALUES (1, '옛 계좌'), (2, '둘째 가게의 계좌');`);

// 첫째와 둘째 설계: 요청에 적힌 판매자와 계좌를 그대로 쓴다
const simple = (needsCode) => ({
  change: async (login, body) => {
    if (needsCode && body.code !== people[login.seller].code) return;
    await db.rows('UPDATE seller SET account = $2 WHERE id = $1', [body.seller, body.account]);
  },
  paid: async () => (await db.one('SELECT account FROM seller WHERE id = 1')).account,
});
// 셋째 설계: 원고의 코드와 SQL을 쓴다
const careful = {
  ask: async (login, account) => (await db.one('INSERT INTO bank_change (seller_id, account) VALUES ($1, $2) RETURNING *', [login.seller, account])),
  confirm: async (login, id, signature) => {
    const row = await db.one('SELECT * FROM bank_change WHERE id = $1 AND seller_id = $2', [id, login.seller]);
    if (!row || !isSigned(row, people[login.seller].key.publicKey, signature)) return { count: 0 };
    return db.run(CONFIRM, [id, login.seller, signature]);
  },
  apply: async (on = db) => {
    await db.rows("UPDATE bank_change SET notified_at = now() - interval '2 days' WHERE status = 'waiting'");
    return on.run(APPLY);
  },
  paid: async () => {
    const row = await db.one('SELECT s.account AS now, c.* FROM seller s LEFT JOIN bank_change c ON c.id = s.change_id WHERE s.id = 1');
    if (row.now === '옛 계좌') return row.now;
    const ok = row.signature && isSigned({ ...row, account: row.now }, OWNER.key.publicKey, row.signature);
    return ok ? row.now : '정산 멈춤';
  },
};
const signFor = (who, row) => sign(null, challengeOf(row), who.key.privateKey);

const EVENTS = [
  { simple: (one) => one.change(OWNER, { seller: 1, account: BAD, code: '000000' }),
    careful: async (one) => { const row = await one.ask(OWNER, BAD); await one.confirm(OWNER, row.id, signFor(RIVAL, row)); await one.apply(); } },
  { simple: (one) => one.change(RIVAL, { seller: 1, account: BAD, code: RIVAL.code }),
    careful: async (one) => { const row = await one.ask(RIVAL, BAD); await one.confirm(RIVAL, row.id, signFor(RIVAL, row)); await one.apply(); } },
  { simple: (one) => one.change(OWNER, { seller: 1, account: BAD, code: OWNER.code }),
    careful: async (one) => { const good = await one.ask(OWNER, GOOD); const bad = await one.ask(OWNER, BAD); await one.confirm(OWNER, bad.id, signFor(OWNER, good)); await one.apply(); } },
  { simple: () => db.rows('UPDATE seller SET account = $1 WHERE id = 1', [BAD]),
    careful: async (one) => { const row = await one.ask(OWNER, GOOD); await one.confirm(OWNER, row.id, signFor(OWNER, row)); await one.apply(); await db.rows('UPDATE seller SET account = $1 WHERE id = 1', [BAD]); } },
  { simple: (one) => one.change(OWNER, { seller: 1, account: BAD, code: OWNER.code }),
    careful: async (one) => { const row = await one.ask(OWNER, BAD); await one.confirm(OWNER, row.id, signFor(OWNER, row)); await db.run(CANCEL, [row.id, 1]); await one.apply(); } },
  { simple: (one) => one.change(OWNER, { seller: 1, account: BAD, code: OWNER.code }),
    careful: async (one) => {
      const row = await one.ask(OWNER, BAD);
      await one.confirm(OWNER, row.id, signFor(OWNER, row));
      await db.rows("UPDATE bank_change SET notified_at = now() - interval '3 days'");
      await db.rows('BEGIN');
      await db.rows(CANCEL, [row.id, 1]);
      const applying = other.run(APPLY);
      await waitUntil(async () => (await db.one('SELECT $1 = ANY(pg_blocking_pids($2)) AS yes', [db.pid, other.pid])).yes, '적용이 취소를 기다림');
      await db.rows('COMMIT');
      await applying;
    } },
];
const word = (account) => (account === BAD ? '나감' : '막음');

const SCENES = {
  async attacks() {
    const rows = [];
    for (const event of EVENTS) {
      const row = [];
      for (const design of [simple(false), simple(true), careful]) {
        await reset();
        await event[design === careful ? 'careful' : 'simple'](design);
        row.push(word(await design.paid()));
      }
      rows.push(row);
    }
    return rows;
  },
  async normal() {
    await reset();
    const [first, second] = [await careful.ask(OWNER, GOOD), await careful.ask(OWNER, '또 다른 계좌')];
    const one = await careful.confirm(OWNER, first.id, signFor(OWNER, first));
    const two = await careful.confirm(OWNER, second.id, signFor(OWNER, second));
    const silent = (await db.run(APPLY)).count; // 알림을 보내지 못했다
    await db.rows('UPDATE bank_change SET notified_at = now()');
    const early = (await db.run(APPLY)).count;
    const before = await careful.paid();
    await careful.apply();
    return { one: one.count, two: two.code, silent, early, before, after: await careful.paid(), late: (await db.run(CANCEL, [first.id, 1])).count };
  },
};
report(await SCENES[process.argv[2]]());
process.exit(0);
