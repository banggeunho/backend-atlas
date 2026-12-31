// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다. 5장의 주문 서버를 다섯 자리에서 멈춘다.
import { stopsAt, untilStopped } from '../dtx-common/databases.mjs';
import { sagaRunner } from '../dtx-saga/saga.mjs';
import { book, ID, STEPS, world } from '../dtx-saga/world.mjs';
import { report } from '../tx-common/session.mjs';

const snapshot = async (w) => [...await w.numbers(), w.psp.chargedTo(ID)];

const places = ['go:stock', 'go:point', 'lostReply', 'go:card', 'go:ship'];
const rows = [];
for (const place of places) {
  const w = await world();
  if (place === 'lostReply') w.psp.loseReply();
  await sagaRunner(book, w.order_db, w.calls).begin(ID, STEPS);
  await untilStopped(() => sagaRunner(book, w.order_db, w.calls, stopsAt(place)).resume(ID));
  const stopped = await snapshot(w);
  const mode = await sagaRunner(book, w.order_db, w.calls).resume(ID);
  rows.push({ stopped, resumed: await snapshot(w), mode, shipped: w.shipped.size, asked: w.psp.received() });
  await w.close();
}
report(rows);
process.exit(0);
