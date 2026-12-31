import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/13-diagnosis');
let ch;
before(async () => { ch = await startClickhouse();
  await scenes.prepare(ch);
});
after(() => ch.stop());

test('표 1: 고장마다 남는 신호', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 모양마다 모두 읽은 줄', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('한 모양의 시간마다 기록을 볼 수 있다', async () => {
  const [top] = await ch.rows(book.codeOf('조회의 모양마다 모두 읽은 줄').replace('normalized_query_hash AS shape', 'toString(normalized_query_hash) AS shape'));
  const rows = await ch.rows(book.codeOf('시간마다 같은 모양의 조회 견주기'), { settings: { param_shape: top.shape } });
  assert.ok(rows.length >= 1 && Number(rows[0].read_rows) > 1_000_000);
});
test('판매자 번호를 여섯 자리 글자로 맞추면 파트의 수는 같고 하루를 모두 읽는다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.sellerAsText(ch), [['8,192', '1'], ['300,000', '1']]);
});
