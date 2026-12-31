import { dataBytes, startPair } from './pair.mjs';
import * as s from './scenarios.mjs';

const show = (name, value) => console.log(name, JSON.stringify(value));
const withPair = async (options, work) => {
  const pair = await startPair(options);
  try { await work(pair); } finally { pair.stop(); }
};
await withPair({}, async (pair) => {
  show('늦은 조회', await s.lateRead(pair, 100_000));
  show('이름 없음, remote_apply', await s.commitWhilePaused(pair, 'remote_apply', 200_000));
  show('WAIT', await s.readAfterWaiting(pair, 210_000));
  show('한 번에', await s.walAheadOfOrder(pair, { commits: 1, rest: false, id: 220_000 }));
  show('열 번', await s.walAheadOfOrder(pair, { commits: 10, rest: false, id: 230_000 }));
  show('열 번, 쉬면서', await s.walAheadOfOrder(pair, { commits: 10, rest: true, id: 240_000 }));
  show('배치 도중의 주문', await s.orderDuringBatch(pair, 250_000));
  await s.setSynchronous(pair, '*');
  for (const [i, level] of ['local', 'on', 'remote_apply'].entries()) show(level, await s.commitWhilePaused(pair, level, 300_000 + i * 1000));
  await s.setSynchronous(pair, '');
  show('멈춘 슬롯', await s.stoppedReplica(pair));
  show('프라이머리 데이터 폴더(MB)', Math.round(dataBytes(pair.primary) / 1e6));
});
await withPair({ settings: { max_slot_wal_keep_size: '128MB' } }, async (pair) => show('상한을 둔 슬롯', await s.stoppedReplica(pair)));
await withPair({}, async (pair) => show('비동기, 끊긴 뒤 승격', await s.failover(pair, { cut: true })));
await withPair({}, async (pair) => show('비동기, 연결된 채 승격', await s.failover(pair, { cut: false })));
await withPair({}, async (pair) => {
  await s.setSynchronous(pair, '*');
  show('동기, 끊긴 뒤 승격', await s.failover(pair, { cut: true }));
});
await withPair({}, async (pair) => {
  await s.setSynchronous(pair, '*');
  await s.stopApplying(pair);
  show('동기, 적용만 밀린 뒤 승격', await s.failover(pair, { cut: false }));
});
