import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { createCoupons } from './await-race.mjs';
import { measure } from './bench.mjs';
import { race } from './deadlock.mjs';
import { LockTimeout, Mutex } from './mutex.mjs';
import { oneOf, positiveInteger } from './settings.mjs';
import { STRATEGIES } from './strategies.mjs';
import { createTransfer, createWarehouses } from './transfer.mjs';

const cells = () => new Int32Array(new SharedArrayBuffer(4));

test('잘못된 설정을 거절한다', () => {
  for (const bad of ['0', '-1', '1.5', 'abc', undefined, '2147483648']) assert.throws(() => positiveInteger('MS', bad));
  assert.throws(() => oneOf('방법', 'fast', ['none']));
});

test('작업이 실패해도 락을 놓는다', () => {
  const shared = cells();
  const mutex = new Mutex(shared);
  assert.throws(() => mutex.run(() => { throw new Error('실패'); }), /실패/);
  assert.equal(shared[0], 0);
});

test('제한 시간 안에 얻지 못하면 LockTimeout을 던지고, 놓은 뒤에는 다시 얻는다', () => {
  const shared = cells();
  const [holder, waiter] = [new Mutex(shared), new Mutex(shared)];
  holder.lock();
  assert.throws(() => waiter.lock(20), LockTimeout);
  assert.throws(() => waiter.run(() => assert.fail('락 없이 실행됨'), 20), LockTimeout);
  assert.notEqual(shared[0], 0);
  holder.unlock();
  waiter.lock(20);
  waiter.unlock();
  assert.equal(shared[0], 0);
});

// 기다리는 동안 일어난 일을 흉내 낸다. 깨어났을 때는 제한 시간이 이미 지나 있다.
const waitThen = (cells, value, answer) => {
  let time = 0;
  const wait = () => {
    time = 100;
    Atomics.store(cells, 0, value);
    return answer;
  };
  return new Mutex(cells, 0, { wait, now: () => time });
};

test('제한 시간이 지난 직후 락이 비어도 얻지 않고 끝낸다', () => {
  const shared = cells();
  new Mutex(shared).lock();
  assert.throws(() => waitThen(shared, 0, 'timed-out').lock(20), LockTimeout);
  assert.equal(shared[0], 0);
});

test('깨우는 신호를 받았으면 제한 시간이 지났어도 빈 락을 얻는다', () => {
  const shared = cells();
  new Mutex(shared).lock();
  const waiter = waitThen(shared, 0, 'ok');
  waiter.lock(20);
  assert.notEqual(shared[0], 0);
  waiter.unlock();
});

test('깨어났지만 락을 빼앗겼으면, 다음 대기자가 있다는 표시를 남기고 끝낸다', () => {
  const shared = cells();
  new Mutex(shared).lock();
  assert.throws(() => waitThen(shared, 1, 'ok').lock(20), LockTimeout);
  assert.equal(shared[0], 2);
});

test('락을 쥔 워커를 종료하면 락은 잠긴 채 남는다', async () => {
  const shared = cells();
  const worker = new Worker(
    `import('${new URL('./mutex.mjs', import.meta.url)}').then(({ Mutex }) => {
      new Mutex(require('node:worker_threads').workerData).lock();
      require('node:worker_threads').parentPort.postMessage('locked');
      setInterval(() => {}, 1000);
    })`, { eval: true, workerData: shared });
  await new Promise((resolve, reject) => worker.once('message', resolve).once('error', reject));
  await worker.terminate();
  assert.throws(() => new Mutex(shared).lock(50), LockTimeout);
});

for (const strategy of Object.keys(STRATEGIES).filter((s) => s !== 'none')) {
  test(`${strategy}: 스레드 4개가 처리한 기록이 하나도 사라지지 않는다`, async () => {
    const { done, kept } = await measure({ strategy, threads: 4, ms: 150 });
    assert.ok(done > 0);
    assert.equal(kept, done);
  });
}

test('없는 방법으로 재면 기다리지 않고 실패한다', async () => {
  await assert.rejects(measure({ strategy: 'missing', threads: 1, ms: 10 }));
});

test('반대 순서로 락을 잡으면 멈추고, 번호순이나 시간제한은 끝난다', async () => {
  const { finished: ended, stuck } = await race('inGivenOrder', { watchMs: 1000 });
  assert.equal(ended, false);
  assert.equal(stuck.places.length, 2);
  for (const method of ['inNumberOrder', 'withTimeout']) {
    const { finished, total } = await race(method, { watchMs: 8000 });
    assert.deepEqual({ finished, total }, { finished: true, total: 2000 });
  }
});

test('재시도를 다 쓰면 오류를 던지고, 잡았던 첫 번째 락도 놓는다', () => {
  const warehouses = createWarehouses();
  new Mutex(warehouses.locks, 32).lock();
  const { withTimeout } = createTransfer(warehouses, { random: () => 0 });
  assert.throws(() => withTimeout(0, 1, 2), LockTimeout);
  assert.equal(warehouses.locks[0], 0);
  assert.deepEqual([...warehouses.stock], [1000, 1000]);
});

test('await 사이에 끼어들면 더 발급하고, 한 줄로 세우면 10건만 발급한다', async () => {
  const racing = createCoupons(10);
  await Promise.all(Array.from({ length: 20 }, () => racing.issue()));
  assert.ok(racing.result().issued > 10);
  const queued = createCoupons(10);
  await Promise.all(Array.from({ length: 20 }, () => queued.issueInTurn()));
  assert.deepEqual(queued.result(), { issued: 10, left: 0 });
});
