// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다. 고장은 가짜 결제사가 낸다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { named } from '../dtx-common/databases.mjs';
import { askCharge, lookUp, startPsp } from '../dtx-common/psp.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('distributed-transactions/01-unknown-result');
const HOUR = 3_600_000;
const ORDER = { orderId: 4127, amount: 45000 };

const withPsp = async (options, body) => {
  const psp = await startPsp(options);
  try { return await body(psp); } finally { psp.close(); }
};

const silences = {
  async lostRequest(psp) { psp.loseRequest(); return { reply: await askCharge(psp.url, 'k1', ORDER), later: async () => {} }; },
  async slow(psp) { const held = psp.holdNext(); return { reply: await askCharge(psp.url, 'k1', ORDER), later: held.release }; },
  async lostReply(psp) { psp.loseReply(); return { reply: await askCharge(psp.url, 'k1', ORDER), later: async () => {} }; },
};

const resend = {
  newKey: (psp) => askCharge(psp.url, 'k2', ORDER),
  sameKey: (psp) => askCharge(psp.url, 'k1', ORDER),
  changed: (psp) => askCharge(psp.url, 'k1', { ...ORDER, amount: 48000 }),
  expired: (psp, time) => { time.now += 48 * HOUR; return askCharge(psp.url, 'k1', ORDER); },
};

const prepare = async () => {
  const db = await session('main');
  await db.rows('DROP TABLE IF EXISTS payment_attempt');
  await db.rows(book.codeOf('결제 시도를 적는 표'));
  return db;
};
const START = book.codeOf('부르기 전에 시도를 저장하기');
const TAKE = book.codeOf('다음에 할 시도 하나 가져가기');
const learned = named(book.codeOf('알게 된 것 적기'));
const BODY = JSON.stringify(ORDER);

const { nextStep } = await book.evaluate('답을 보고 다음 할 일 정하기', {}, ['nextStep']);
const save = (db, attempt, step) => (step === 'look-up'
  ? db.rows(learned.onlyLookUp, [attempt])
  : step !== 'resend' && db.rows(learned.saveResult, [attempt, step]));
// 뒤에서 도는 작업이 시도 하나를 처리한다.
const workOnce = async (db, psp, clock = Date.now) => {
  const [attempt] = await db.rows(TAKE);
  if (!attempt) return null;
  if (attempt.next_step === 'look-up') {
    const { status, body } = await lookUp(psp.url, attempt.order_id);
    const paid = status === 200 && body.some((payment) => payment.status === 'paid' && payment.amount === JSON.parse(attempt.request).amount);
    if (paid) await save(db, attempt.attempt_no, 'paid');
    return 'look-up';
  }
  // 가져간 뒤 오래 멈췄다 깨어났으면 보내지 않는다.
  if (nextStep(null, clock() - new Date(attempt.created_at)) === 'look-up') return 'too-late';
  const reply = await askCharge(psp.url, attempt.idem_key, JSON.parse(attempt.request));
  await save(db, attempt.attempt_no, nextStep(reply, 0));
  return 'resend';
};
const due = (db, age = '2 minutes') => db.rows(`UPDATE payment_attempt SET next_at = now() - interval '1 second', created_at = now() - $1::interval`, [age]);

const scenes = {
  async paused() {
    const db = await prepare();
    const psp = await startPsp();
    await db.rows(START, [ORDER.orderId, 'k1', BODY]);
    await due(db);
    const did = await workOnce(db, psp, () => Date.now() + 48 * HOUR);
    return { did, received: psp.received() };
  },
  async silence() {
    const rows = [];
    for (const lose of Object.values(silences)) {
      rows.push(await withPsp({}, async (psp) => {
        const { reply, later } = await lose(psp);
        const [now, look] = [psp.paidFor(4127), (await lookUp(psp.url, 4127)).status];
        await later();
        return { reply, now, look, later: psp.paidFor(4127) };
      }));
    }
    return rows;
  },
  async resend() {
    const rows = [];
    for (const again of Object.values(resend)) {
      const time = { now: 0 };
      rows.push(await withPsp({ keyLife: 24 * HOUR, clock: () => time.now }, async (psp) => {
        psp.loseReply();
        await askCharge(psp.url, 'k1', ORDER);
        const { status } = await again(psp, time);
        return { status, payments: psp.paidFor(4127) };
      }));
    }
    // 키를 함께 보지 않는 다른 지역의 주소로 보낸다.
    const [home, away] = [await startPsp(), await startPsp()];
    home.loseReply();
    await askCharge(home.url, 'k1', ORDER);
    const { status } = await askCharge(away.url, 'k1', ORDER);
    rows.push({ status, payments: home.paidFor(4127) + away.paidFor(4127) });
    [home, away].forEach((psp) => psp.close());
    return rows;
  },
  // 처리 중인 요청과 같은 키가 겹치면 409를 받고, 끝난 뒤에는 첫 결과를 받는다.
  async together() {
    return withPsp({}, async (psp) => {
      const held = psp.holdNext();
      const first = await askCharge(psp.url, 'k1', ORDER, 100);
      const second = await askCharge(psp.url, 'k1', ORDER);
      await held.release();
      const third = await askCharge(psp.url, 'k1', ORDER);
      return { first, second: second.status, third: third.status, payments: psp.paidFor(4127) };
    });
  },
  // 첫 답이 500이면 같은 키로는 500만 되풀이된다.
  async replayed500() {
    return withPsp({}, async (psp) => {
      psp.failWith(500);
      return [await askCharge(psp.url, 'k1', ORDER), await askCharge(psp.url, 'k1', ORDER)].map(({ status }) => status);
    });
  },
  async nextStep() {
    const [soon, late] = [HOUR, 21 * HOUR];
    const cases = [[{ status: 200 }, soon], [{ status: 402 }, soon], [null, soon], [{ status: 409 }, soon], [{ status: 503, transient: true }, soon], [{ status: 500 }, soon], [null, late], [{ status: 200 }, late]];
    return cases.map(([reply, age]) => nextStep(reply, age));
  },
  // 결과를 모르는 동안에는 같은 주문의 시도를 새로 만들 수 없고, 거절된 뒤에는 만들 수 있다.
  async attempts() {
    const db = await prepare();
    const start = (key) => db.run(START, [4127, key, BODY]);
    const [first, blocked] = [await start('k1'), await start('k2')];
    await db.rows(`UPDATE payment_attempt SET state = 'declined'`);
    const retried = await start('k3');
    await db.rows(`UPDATE payment_attempt SET state = 'paid' WHERE idem_key = 'k3'`);
    const afterPaid = await start('k4');
    return [first, blocked, retried, afterPaid].map(({ ok, count, code }) => (ok ? count : code));
  },
  // 여러 자리에서 끊긴 시도를 작업이 이어받는다.
  async recover() {
    const cases = {
      neverSent: [async () => {}, '2 minutes'],
      lostReply: [async (psp) => { psp.loseReply(); await askCharge(psp.url, 'k1', ORDER); }, '2 minutes'],
      paidBut500: [async (psp) => { psp.failWith(500); }, '2 minutes'],
      twoDaysOld: [async (psp) => { psp.loseReply(); await askCharge(psp.url, 'k1', ORDER); }, '2 days'],
      twoDaysOldNeverSent: [async () => {}, '2 days'],
    };
    const rows = {};
    for (const [name, [before, age]] of Object.entries(cases)) {
      const db = await prepare();
      await db.rows(START, [4127, 'k1', BODY]);
      rows[name] = await withPsp({}, async (psp) => {
        await before(psp);
        const did = [];
        for (let i = 0; i < 2; i += 1) { await due(db, age); did.push(await workOnce(db, psp)); }
        return [did.filter(Boolean).join(' '), (await db.one('SELECT state FROM payment_attempt')).state, psp.paidFor(4127)];
      });
      await db.end();
    }
    return rows;
  },
  // 작업 둘이 함께 가져가도 시도 하나는 한쪽에만 간다. 늦은 답은 정해진 결과를 덮지 못한다.
  async twoWorkers() {
    const db = await prepare();
    const other = await session('other');
    await db.rows(START, [4127, 'k1', BODY]);
    await due(db);
    const taken = (await Promise.all([db.rows(TAKE), other.rows(TAKE)])).map((rows) => rows.length).sort();
    const { attempt_no: attempt } = await db.one('SELECT attempt_no FROM payment_attempt');
    const counts = [];
    for (const state of ['paid', 'declined']) counts.push((await db.run(learned.saveResult, [attempt, state])).count);
    return { taken, counts };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
