// 값을 처음 볼 때 쓴다. 결론은 lab.test.mjs가 고정한다.
import { connect, dataBytes, startServer } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';
import { SETTINGS, TIMED_SETTINGS } from './settings.mjs';

let server = await startServer({ name: 'node-pg-wal', settings: SETTINGS, lifetime: 580 });
let peak = 0;
const show = (name, { from, to, ...value }) => {
  peak = Math.max(peak, dataBytes(server));
  console.log(name, JSON.stringify(value));
};
try {
  let db = await connect(server);
  await db.query('CREATE EXTENSION pg_walinspect');
  show('흩어진 1만, 직후', await s.oneSupplier(server, db, { checkpointJustBefore: true }));
  show('HOT', await s.hotUpdates(db));
  show('흩어진 1만, 이미', await s.oneSupplier(server, db, { checkpointJustBefore: false }));
  show('붙은 1만, 직후', await s.oneSupplier(server, db, { checkpointJustBefore: true, ids: s.NEIGHBORS }));
  show('조회만', await s.afterFirstBatch(server, db, () => db.query(s.SCAN_ONLY)));
  show('이름으로 한 행', await s.afterFirstBatch(server, db, () => db.query(s.ONE_BY_NAME)));
  for (const every of [1, 3, 10]) show(`열 곳, ${every}곳마다`, await s.tenSuppliers(server, db, every));
  show('가격 인덱스가 있을 때', await s.oneSupplier(server, db, { priceIndex: true }));
  show('HOT', await s.hotUpdates(db));
  server.stop();
  server = await startServer({ name: 'node-pg-wal', settings: TIMED_SETTINGS, lifetime: 300 });
  db = await connect(server);
  const timed = await s.timedCheckpoints(server, db);
  show('시간으로 시작한 체크포인트', { ...timed, replays: timed.replays.map((b) => Math.round(b / 1e6)) });
} finally {
  console.log('데이터 폴더의 최대 크기(MB)', Math.round(peak / 1e6));
  server.stop();
}
