// 프라이머리 DB 하나와 레플리카 둘로 원고의 표를 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { servers } from '../dtx-common/servers.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/12-consistency');
let lab;
before(async () => {
  lab = await startLab({ name: 'node-pg-tx-dtx-consistency', dbMemory: 384, appMemory: 128, settings: { shared_buffers: '16MB' } });
  const { replica } = servers(lab);
  replica('a', 5433, 5432);
  replica('b', 5434, 5432);
});
after(() => lab?.stop());
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);

test('표: 읽는 곳에 따라 세 번의 읽기가 달라진다', async () => {
  assert.deepEqual(await lab.run('dtx-consistency/scenes.mjs', 'reads'), cells(0));
});

test('표: 방법마다 지키는 약속이 다르다', async () => {
  const rows = await lab.run('dtx-consistency/scenes.mjs', 'promises');
  assert.deepEqual(rows.map((row) => row.map((kept) => (kept ? '지켜짐' : '깨짐'))), cells(1));
});
