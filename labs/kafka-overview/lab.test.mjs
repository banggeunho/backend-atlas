// 원고의 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('kafka/00-overview');
const SHORT = { '주문 생성': '생성', '결제 완료': '결제' };
let lab;
before(async () => { lab = await startLab({ name: 'node-kafka-overview', memory: 256, appMemory: 128 }); });
after(() => { const killed = lab.oomKilled(); lab.stop(); assert.deepEqual(killed, []); });

test('표: 네 그룹은 같은 메시지를 저마다 읽고, 읽어도 메시지는 남는다', async () => {
  const { got, left, committed } = await lab.run('kafka-overview/scenes.mjs');
  const names = [['재고', '계속 읽음', 'stock'], ['메일', '커밋하기 전에 꺼졌다 켜짐', 'mail'], ['주문 조회 화면', '계속 읽음', 'view'], ['정산 집계', '나중에 켜짐', 'settlement']];
  assert.deepEqual(names.map(([label, what, id]) => [label, what, got[id].map((status) => SHORT[status]).join(', ')]), book.experimentRows(0));
  assert.equal(left, 2);
  assert.deepEqual(committed, { stock: 2, mail: 2, view: 2, settlement: 2 });
});
