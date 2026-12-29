// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다. 재고, 포인트, 결제사, 발송을 잇는 주문 4127번의 사가다.
import { stopsAt, untilStopped } from '../dtx-common/databases.mjs';
import { report, session } from '../tx-common/session.mjs';
import { mover, sagaRunner } from './saga.mjs';
import { book, ID, STEPS, world } from './world.mjs';

// 되돌리기를 catch 안에 적은 코드. 기록이 없어 다시 켜도 할 일이 없다.
const inCatch = async (calls, stop) => {
  for (const name of ['stock', 'point']) { await calls[name].go(); stop(`go:${name}`); }
  if (await calls.card.go() === 'done') return;
  stop('go:card');
  for (const name of ['point', 'stock']) { await calls[name].undo(); stop(`undo:${name}`); }
};
const recorded = async (w, place) => {
  await sagaRunner(book, w.order_db, w.calls).begin(ID, STEPS);
  await untilStopped(() => sagaRunner(book, w.order_db, w.calls, stopsAt(place)).resume(ID));
  return sagaRunner(book, w.order_db, w.calls).resume(ID);
};

const causes = {
  async lostRequest(psp) { psp.loseRequest(); return async () => {}; },
  async lostReply(psp) { psp.loseReply(); return async () => {}; },
  async late(psp) { return psp.holdNext().release; },
};

const scenes = {
  async crashes() {
    const rows = [];
    for (const place of [null, 'go:stock', 'go:point', 'go:card', 'undo:point']) {
      const naive = await world({ declined: true });
      await untilStopped(() => inCatch(naive.calls, stopsAt(place)));
      const lost = await naive.numbers();
      await naive.close();
      const saved = await world({ declined: true });
      await recorded(saved, place);
      rows.push([lost, await saved.numbers()]);
      await saved.close();
    }
    return rows;
  },
  // 모든 자리에서 멈춰 보고, 전부 끝났거나 전부 되돌려졌는지 본다.
  async everyPlace() {
    const seen = {};
    for (const declined of [false, true]) {
      const places = [...STEPS.flatMap((name) => [`start:${name}`, `go:${name}`]), ...['card', 'point', 'stock'].map((name) => `undo:${name}`)];
      const results = new Set();
      for (const place of places) {
        const w = await world({ declined });
        const mode = await recorded(w, place);
        results.add([mode, ...await w.numbers(), w.psp.chargedTo(ID), w.shipped.size].join(' '));
        await w.close();
      }
      seen[declined ? 'declined' : 'approved'] = [...results];
    }
    return seen;
  },
  async unknown() {
    const rows = [];
    for (const cause of Object.values(causes)) {
      const cells = [];
      for (const wait of [false, true]) {
        const w = await world();
        const settle = await cause(w.psp);
        const runner = sagaRunner(book, w.order_db, w.calls);
        await runner.begin(ID, STEPS);
        let mode = await runner.resume(ID);
        if (!wait) {
          await w.order_db.rows(`UPDATE saga_step SET state = 'refused' WHERE state = 'started'`);
          await w.order_db.rows(`UPDATE saga SET mode = 'back'`);
          mode = await runner.resume(ID);
        }
        await settle();
        if (wait) mode = await runner.resume(ID);
        cells.push([mode, w.psp.chargedTo(ID)]);
        await w.close();
      }
      rows.push(cells);
    }
    return rows;
  },
  // 작업 둘이 같은 사가를 함께 이어 간다.
  async twoRunners() {
    const results = {};
    for (const declined of [false, true]) {
      const seen = new Set();
      for (let i = 0; i < 10; i += 1) {
        const w = await world({ declined });
        const [order, stock, point] = await Promise.all(['order_db', 'stock_db', 'point_db'].map((database) => session('other', { database })));
        await sagaRunner(book, w.order_db, w.calls).begin(ID, STEPS);
        await Promise.all([sagaRunner(book, w.order_db, w.calls).resume(ID), sagaRunner(book, order, w.callsWith(stock, point)).resume(ID)]);
        const mode = await sagaRunner(book, w.order_db, w.calls).resume(ID);
        seen.add([mode, ...await w.numbers(), w.psp.chargedTo(ID), w.shipped.size].join(' '));
        await Promise.all([order, stock, point].map((db) => db.end()));
        await w.close();
      }
      results[declined ? 'declined' : 'approved'] = [...seen];
    }
    return results;
  },
  // 거절된 요청의 겹친 것이 충전한 뒤에 닿는다.
  async lateDuplicate() {
    const w = await world({ points: 100 });
    const runner = sagaRunner(book, w.order_db, w.calls);
    await runner.begin(ID, STEPS);
    const mode = await runner.resume(ID);
    await w.point_db.rows('UPDATE stock SET quantity = 10000');
    return { mode, late: await w.calls.point.go(), numbers: await w.numbers() };
  },
  // 돌려주기가 두 번 와도 한 번만 더하고, 그사이 팔린 것은 그대로다.
  async others() {
    const w = await world();
    await w.calls.stock.go();
    await w.stock_db.rows('UPDATE stock SET quantity = quantity - 2');
    await w.calls.stock.undo();
    await w.calls.stock.undo();
    return (await w.numbers())[0];
  },
  // 되돌리기가 실패하면 남아 있다가 이어진다.
  async undoFails() {
    const w = await world({ declined: true });
    const broken = { ...w.calls, point: { ...w.calls.point, undo: async () => false } };
    await sagaRunner(book, w.order_db, broken).begin(ID, STEPS);
    const stuck = [await sagaRunner(book, w.order_db, broken).resume(ID), ...await w.numbers()];
    return { stuck, later: [await sagaRunner(book, w.order_db, w.calls).resume(ID), ...await w.numbers()] };
  },
  // 카드가 승인된 뒤의 거절은 되돌리지 않고 그 자리에 남긴다.
  async shipRefused() {
    const w = await world();
    const runner = sagaRunner(book, w.order_db, { ...w.calls, ship: { go: async () => 'refused' } });
    await runner.begin(ID, STEPS);
    const mode = await runner.resume(ID);
    return { mode, last: (await w.order_db.one('SELECT state FROM saga_step WHERE position = 4')).state, numbers: await w.numbers(), charged: w.psp.chargedTo(ID) };
  },
  // 모르는 이름의 단계는 건드리지 않고, 새 이름의 결제가 된 뒤에도 되돌리지 않는다.
  async newName() {
    const w = await world();
    const steps = ['stock', 'point', 'card_v2', 'ship'];
    await sagaRunner(book, w.order_db, w.calls).begin(ID, steps);
    const old = [await sagaRunner(book, w.order_db, w.calls).resume(ID), (await w.order_db.one('SELECT state FROM saga_step WHERE position = 3')).state];
    const calls = { ...w.calls, card_v2: w.calls.card, ship: { go: async () => 'refused' } };
    return { old, mode: await sagaRunner(book, w.order_db, calls).resume(ID), charged: w.psp.chargedTo(ID), numbers: await w.numbers() };
  },
  // 같은 주문 번호에 다른 수량이 오거나 돌려줄 행이 없으면 성공으로 답하지 않는다.
  async guards() {
    const w = await world();
    const { take, putBack } = mover(book);
    const answers = [await take(w.stock_db, ID, 1), await take(w.stock_db, ID, 1), await take(w.stock_db, ID, 2)];
    await w.stock_db.rows('INSERT INTO stock VALUES (8, 10)');
    await take(w.stock_db, ID + 1, 1);
    const others = (await w.stock_db.one('SELECT quantity FROM stock WHERE product_id = 8')).quantity;
    await w.stock_db.rows('DELETE FROM stock WHERE product_id = 7');
    const failed = await putBack(w.stock_db, ID, 1).then(() => false, () => true);
    return { answers, others, failed, state: (await w.stock_db.one('SELECT state FROM stock_move WHERE order_id = $1', [ID])).state };
  },
  // 옛 순서로 시작한 사가는 적어 둔 순서대로 끝난다.
  async oldOrder() {
    const w = await world();
    const called = [];
    const watched = Object.fromEntries(Object.entries(w.calls).map(([name, call]) => [name, { ...call, go: () => { called.push(name); return call.go(); } }]));
    const runner = sagaRunner(book, w.order_db, watched);
    await runner.begin(ID, ['point', 'stock', 'card', 'ship']);
    return { mode: await runner.resume(ID), called };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
