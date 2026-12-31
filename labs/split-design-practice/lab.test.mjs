// 원고의 코드로 샤드를 넘기고 되돌리며, 셈한 표도 다시 계산한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-split/13-design-practice');
const text = (cell) => cell.text ?? cell;
const MANY = { wal_level: 'logical', max_worker_processes: '30', max_logical_replication_workers: '16', max_replication_slots: '24', max_wal_senders: '24', max_active_replication_origins: '24' };

const play = async (scene) => {
  const lab = await startLab({ name: 'node-pg-tx-split-plan', settings: MANY });
  try {
    return await lab.run('split-design-practice/scenes.mjs', scene);
  } finally {
    lab.stop();
  }
};

test('표: 저장을 받으면서 넘기고 되돌려도 주문을 잃지 않는다', async () => {
  const seen = [];
  for (const scene of ['oneByOne', 'giveUp', 'goBack', 'unguarded']) seen.push(await play(scene));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map(({ lost, extra, differ }) => [`${lost}건`, `${extra}건`, `${differ}개`]));
  assert.ok(seen.every(({ covered }) => covered), '넘기는 일이 끝날 때까지 저장이 이어져야 한다');
  assert.ok(seen.every(({ longest, refused }) => longest < 1000 && refused > 0));
  assert.deepEqual(seen.map(({ saved }) => saved), [3000, 3000, 3000, 3050]);
  assert.deepEqual(seen.map(({ ends }) => ends), [Array(8).fill('끝'), ['끝', '끝', 'drain에서 되돌림', '끝'], ['끝', '끝', 'watch에서 되돌림', '끝'], ['끝']]);
});

test('표: 샤드의 수와 3년 뒤의 CPU', async () => {
  const { plans } = await book.evaluate('샤드의 수를 셈하기', {}, ['plans']);
  assert.deepEqual(book.figureOf('샤드가 몇 개면 3년을 버틸까?').rows.map(({ label, cells }) => [label, text(cells[0])]),
    plans.map(([n, cpu]) => [`${n}대`, `${Math.round(cpu * 100)}%`]));
});

test('본문: 500GB를 복사하는 시간과 쌓이는 WAL', () => {
  const seconds = 500_000 / 100;
  assert.deepEqual([Math.round(seconds / 60), seconds * 20 / 1000], [83, 100]);
});
