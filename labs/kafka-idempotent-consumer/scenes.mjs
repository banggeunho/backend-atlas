// 같은 이벤트를 여러 길로 두 번 받게 하고 재고와 화면을 본다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import assert from 'node:assert/strict';
import { createTopic, kafkaOf, report } from '../kafka-common/client.mjs';
import { startWorker } from '../kafka-common/worker.mjs';
import { openStore } from './store.mjs';

const start = (options) => startWorker(new URL('./consumer.mjs', import.meta.url), [JSON.stringify(options)], { limit: 40_000 });
const recordOf = (id, productId) => ({ key: '900001', value: JSON.stringify({ count: 1, productId }), headers: { 'event-id': String(id) } });
const messageOf = (id, productId = 1, offset = String(id)) => ({ topic: 'order-events', partition: 0, message: { ...recordOf(id, productId), offset } });
const newStore = async (name) => { const store = await openStore(name); await store.create(); return store; };
const send = async (topic, messages) => {
  const producer = kafkaOf().producer({ kafkaJS: { idempotent: true } });
  await producer.connect();
  await producer.send({ topic, messages });
  await producer.disconnect();
};

// 0·1번: 발행기가 두 번 보낸 상품 1. 2·3번: DLQ에서 다시 넣은 상품 2. 4번: 처리하고 커밋 전에 죽는 상품 3.
const sources = async (how, next = how) => {
  const group = `src_${how}_${next}`;
  const store = await newStore(group);
  const first = start({ topic: 'sources', group, how, stop: '4' });
  await first.reached('handled');
  await first.kill();
  const second = start({ topic: 'sources', group, how: next });
  await second.until('done', (offset) => offset === 4);
  await second.kill('SIGTERM');
  return { died: await store.usedOf(3), relay: await store.usedOf(1), dlq: await store.usedOf(2) };
};

const scenes = {
  sources: async () => {
    await createTopic('sources');
    await send('sources', [recordOf(1, 1), recordOf(1, 1), recordOf(2, 2), recordOf(2, 2), recordOf(3, 3)]);
    const [none, offset, event] = await Promise.all(['none', 'offset', 'event'].map((how) => sources(how)));
    return { none, offset, event };
  },
  // 처리하고 커밋하지 못한 메시지를 다른 단계의 코드가 다시 받는다.
  deploy: async () => {
    await createTopic('sources');
    await send('sources', [recordOf(1, 1), recordOf(1, 1), recordOf(2, 2), recordOf(2, 2), recordOf(3, 3)]);
    const pairs = [['none', 'event'], ['none', 'record'], ['record', 'event'], ['event', 'record']];
    const seen = {};
    for (const [before, next] of pairs) seen[`${before}-${next}`] = (await sources(before, next)).died;
    return seen;
  },
  late: async () => {
    const orders = [['주문 생성', 1], ['취소', 3], ['결제 완료', 2]];
    const store = await newStore('late');
    const seen = {};
    const overwrite = (order) => store.main.query('INSERT INTO order_views VALUES ($1, $2, $3) ON CONFLICT (order_id) DO UPDATE SET status = EXCLUDED.status, version = EXCLUDED.version', order);
    const once = async (order) => {
      const { rowCount } = await store.main.query("INSERT INTO processed_events (task, event_id) VALUES ('order-view', $1) ON CONFLICT DO NOTHING", [order[2]]);
      if (rowCount) await overwrite(order);
    };
    const ways = Object.entries({ overwrite, once, version: store.view });
    for (const [id, [name, save]] of ways.entries()) {
      for (const [status, version] of orders) await save([id, status, version]);
      seen[name] = (await store.main.query('SELECT status FROM order_views WHERE order_id = $1', [id])).rows[0].status;
    }
    return seen;
  },
  // 브로커 없이 핸들러만 부른다.
  handler: async () => {
    const store = await newStore('handler');
    const deduct = store.handlers.event;
    const tests = [];
    const stockOf = async (id) => 10 - await store.usedOf(id);
    await store.chapter.evaluate('브로커 없이 두 번 넣어 보는 시험', { test: (name, run) => tests.push(run), stockOf, deduct, paid: messageOf(1), assert });
    for (const run of tests) await run();

    // 옛 주인과 새 주인이 같은 메시지를 함께 처리한다.
    const [a, b] = [await store.deductOn(await store.connect()), await store.deductOn(await store.connect())];
    for (const id of [10, 11, 12, 13, 14]) await Promise.all([a(messageOf(id, 2)), b(messageOf(id, 2))]);
    const together = await store.usedOf(2);

    // 상품 행이 없으면 기록도 남지 않아야 한다.
    const failed = await deduct(messageOf(20, 99)).then(() => 'ok', (error) => error.message);
    const kept = (await store.main.query('SELECT count(*)::int AS n FROM processed_events WHERE event_id = 20')).rows[0].n;

    await store.main.query('DELETE FROM processed_events');
    await deduct(messageOf(1));
    return { failed, kept, tests: tests.length, together, afterDelete: await store.usedOf(1) };
  },
  // 기록의 키를 바꿔, 재고(그룹 이름이 바뀜)와 정산이 몇 번 처리되는지 센다.
  keys: async () => {
    const store = await newStore('keys');
    const as = (task) => store.deductOn(store.main, {}, (source) => source.replace('inventory-deduct', task));
    const run = async (id, tasks) => {
      const [stock, moved, settle] = await Promise.all(tasks.map(as));
      await stock(messageOf(id, 1));
      await moved(messageOf(id, 1));
      const used = await store.usedOf(1);
      await settle(messageOf(id, 2));
      const settled = await store.usedOf(2);
      await store.main.query('UPDATE stock SET count = 10');
      return [used, settled];
    };
    return {
      number: await run(1, ['x', 'x', 'x']),
      group: await run(2, ['stock-v1', 'stock-v2', 'settle']),
      task: await run(3, ['inventory-deduct', 'inventory-deduct', 'settlement']),
    };
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
