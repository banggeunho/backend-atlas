// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { READERS, compare, settle } from './channel.mjs';

const book = openChapter('data-collection/14-outbound-result');
const rules = await book.evaluate('다른 까닭을 가르기', {}, ['asStored', 'whyOf']);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-result', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());
const rowsOf = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
const count = (n) => `${n.toLocaleString('en')}개`;

test('표: 줄 번호로 짝지어야 거절된 것을 처리됐다고 적지 않는다', () => {
  assert.deepEqual(Object.keys(READERS).map(settle).map(({ done, rejected }) => [count(done), count(rejected)]), rowsOf(0));
});

test('표: 채널의 규칙을 거쳐 견주고 횟수를 정해야 끝난다', () => {
  assert.deepEqual(['plain', 'rules', 'limited'].map((way) => compare(way, rules)).map(({ first, all, person }) => [first, all, person].map(count)), rowsOf(1));
});

test('다른 까닭을 순서대로 가른다', () => {
  const row = { want: { name: '컵', price: 1 }, wantNo: 2, doneNo: 2, heldNo: 0, busyUntil: 0, doneAt: 0, tries: 0 };
  const why = (change, seen = { name: '컵', price: 2 }, at = 600_000) => rules.whyOf({ ...row, ...change }, seen, at);
  assert.deepEqual([why({ doneNo: 1 }), why({ doneNo: 1, heldNo: 2 }), why({ heldNo: 2 }), why({ busyUntil: 700_000 }), why({}, undefined, 1), why({}, null), why({}, row.want), why({}), why({ tries: 3 })],
    ['sending', 'rejected', 'rejected', 'sending', 'tooSoon', 'missing', 'same', 'resend', 'person']);
});

test('줄마다 결과를 적고, 거절된 값은 바뀔 때까지 보내지 않는다', async () => {
  assert.deepEqual(await lab.run('collect-outbound-result/scenes.mjs'), {
    early: 0, first: ['cup', 'flask', 'plate'], settled: [1, 1, 'again'], unknown: ['plate'], second: ['plate'], third: ['cup', 'plate'], fourth: ['plate'],
    waiting: [], late: 0, plate: { held_no: 0, reason: null, sent_no: 3 },
    twice: { old: 0, now: 1, held: 0 }, found: 1, refresh: [],
  });
});
