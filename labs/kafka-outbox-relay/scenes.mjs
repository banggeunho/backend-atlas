// 발행기를 정한 자리에서 끝내거나 멈추고, 토픽에 놓인 이벤트 번호를 본다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import pg from 'pg';
import { createTopic, kafkaOf, readAll, report, sleep } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startWorker } from '../kafka-common/worker.mjs';

const chapter = openChapter('kafka/05-outbox-relay');
const connect = async () => { const db = new pg.Client(); await db.connect(); return db; };
const db = await connect();
const start = (options) => startWorker(new URL('./relay.mjs', import.meta.url), [JSON.stringify(options)]);
// 예상하지 않은 오류로 끝난 발행기를 정상으로 보지 않는다.
const finished = async (relay) => {
  const { code } = await relay.exited;
  if (code !== 0) throw new Error(`발행기가 실패함: ${relay.told('error')}`);
};
const idsOf = async (topic) => (await readAll(topic)).map(({ headers }) => Number(headers.flatMap((header) => Object.values(header))[0]));
const reset = async (topic) => {
  await createTopic(topic);
  await db.query('DROP TABLE IF EXISTS outbox, orders');
  await db.query(chapter.codeOf('보낼 행을 담는 테이블'));
};
const insert = (on, order, kind) => on.query('INSERT INTO outbox (order_id, body) VALUES ($1, $2) RETURNING id', [order, { kind }]).then(({ rows }) => Number(rows[0].id));

// 하나를 정한 자리에서 죽이고 새로 띄운다.
const die = async (stop, options = {}) => {
  const topic = `die-${stop}-${options.markFirst ? 'first' : 'after'}`;
  await reset(topic);
  await insert(db, 900001, '주문 생성');
  const first = start({ topic, stop, ...options });
  await first.reached(stop);
  await first.kill();
  await finished(start({ topic, ...options }));
  return (await idsOf(topic)).length;
};
const sixRows = async () => { for (const kind of ['주문 생성', '결제 완료']) for (const order of [900001, 900002, 900003]) await insert(db, order, kind); };
// 발행기 1이 앞의 셋을 읽고 멈춘 사이에 발행기 2를 띄운다.
const two = async (share) => {
  const topic = `two-${share}`;
  await reset(topic);
  await sixRows();
  const slow = start({ topic, share, batch: 3, stop: 'read' });
  await slow.reached('read');
  const other = start({ topic, share, batch: 3 });
  await (share === 'one' ? sleep(2000) : finished(other));
  const meanwhile = await idsOf(topic);
  slow.go('read');
  await Promise.all([slow, other].map(finished));
  return { meanwhile, log: await idsOf(topic) };
};

const relayWith = async (topic) => {
  const kafka = kafkaOf().producer({ kafkaJS: { idempotent: true } });
  await kafka.connect();
  const producer = { send: (record) => kafka.send({ ...record, topic }) };
  const { relayOnce } = await chapter.evaluate('보내고 나서 표시하는 발행기', { db, producer, BATCH: 100 }, ['relayOnce']);
  let last = 0;
  const byNumber = async () => {
    const { rows } = await db.query('SELECT id, order_id, body FROM outbox WHERE id > $1 ORDER BY id', [last]);
    if (!rows.length) return;
    await producer.send({ messages: rows.map((row) => ({ key: row.order_id, value: JSON.stringify(row.body), headers: { 'event-id': row.id } })) });
    last = rows.at(-1).id;
  };
  return { relayOnce, byNumber, close: () => kafka.disconnect() };
};
// 1번을 받은 트랜잭션이 2번보다 늦게 커밋한다.
const late = async (how) => {
  const topic = `late-${how}`;
  await reset(topic);
  const relay = await relayWith(topic);
  const [a, b] = [await connect(), await connect()];
  await a.query('BEGIN');
  await b.query('BEGIN');
  const ids = [await insert(a, 900001, '주문 생성'), await insert(b, 900002, '주문 생성')];
  await b.query('COMMIT');
  await relay[how]();
  await a.query('COMMIT');
  for (let i = 0; i < 3; i += 1) await relay[how]();
  await Promise.all([relay.close(), a.end(), b.end()]);
  return { ids, log: await idsOf(topic) };
};
// 같은 주문을 고치는 두 트랜잭션을 겹친다. 커밋될 때마다 발행기를 돌린다.
const sameOrder = async (first) => {
  const topic = `same-${first}`;
  await reset(topic);
  await db.query('CREATE TABLE orders (id bigint PRIMARY KEY, status text); INSERT INTO orders VALUES (900001, NULL)');
  const relay = await relayWith(topic);
  const [a, b] = [await connect(), await connect()];
  const update = (on) => on.query('UPDATE orders SET status = $1 WHERE id = 900001', ['바꿈']);
  await a.query('BEGIN');
  await b.query('BEGIN');
  const steps = {
    order: async () => {
      await update(a);
      const waiting = update(b).then(() => insert(b, 900001, '취소'));
      await sleep(300);
      await insert(a, 900001, '결제 완료');
      await a.query('COMMIT');
      await relay.relayOnce();
      await waiting;
      await b.query('COMMIT');
    },
    outbox: async () => {
      await insert(a, 900001, '결제 완료');
      await insert(b, 900001, '취소');
      await update(b);
      await b.query('COMMIT');
      await relay.relayOnce();
      await update(a);
      await a.query('COMMIT');
    },
  };
  await steps[first]();
  await relay.relayOnce();
  await Promise.all([relay.close(), a.end(), b.end()]);
  return idsOf(topic);
};

const scenes = {
  die: async () => [await die('read'), await die('sent'), await die('marked'), await die('read', { markFirst: true })],
  two: async () => ({ none: await two('none'), skip: await two('skip'), one: await two('one') }),
  // 락을 쥔 발행기가 보내기 직전에 DB 연결만 끊긴다.
  cut: async () => {
    const topic = 'cut';
    await reset(topic);
    await sixRows();
    const old = start({ topic, share: 'one', batch: 3, stop: 'read' });
    await old.reached('read');
    await db.query('SELECT pg_terminate_backend($1)', [await old.until('pid')]);
    await finished(start({ topic, share: 'one', batch: 3 }));
    old.go('read');
    await old.exited;
    return { log: await idsOf(topic), error: old.told('error') };
  },
  late: async () => ({ byNumber: await late('byNumber'), unsent: await late('relayOnce') }),
  same: async () => ({ order: await sameOrder('order'), outbox: await sameOrder('outbox') }),
};

report(await scenes[process.argv[2]]());
process.exit(0);
