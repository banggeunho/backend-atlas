// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { WAYS, deliver, score } from './mails.mjs';

const book = openChapter('observability/02-async-trace');
const fromBook = async (messages, tools) => (await book.evaluate('묶음은 새로, 메시지는 이어서', tools, ['handle'])).handle(messages);

test('표: 메시지마다 잇고 시도마다 새 구간을 남겨야 시도를 맞게 센다', async () => {
  const rows = [];
  for (const way of [...WAYS, fromBook]) rows.push(score(await deliver(way)).map((n) => `${n.toLocaleString('en')}건`));
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('원고의 묶음 처리는 묶음에서 메시지로 링크하고, 실패한 시도도 남긴다', async () => {
  const { spans, tries } = await deliver(fromBook);
  const batches = spans.filter(({ name }) => name === 'mail.batch');
  const sends = spans.filter(({ name }) => name === 'mail.send');
  assert.ok(sends.every(({ parentId, traceId, jobId }) => traceId === `pay${jobId}` && parentId === `root${jobId}`));
  assert.equal(batches.flatMap(({ links }) => links).length, sends.length);
  assert.ok(sends.every(({ traceId, batchId }) => batches.find((one) => one.traceId === batchId).links.some((link) => link.traceId === traceId)));
  const again = [...tries.values()].reduce((sum, n) => sum + n - 1, 0);
  assert.deepEqual([sends.filter(({ attempt }) => attempt > 1).length, sends.filter(({ error }) => error).length], [again, again]);
});

test('원고의 묶음 처리는 번호가 없는 옛 작업도 보낸다', async () => {
  const [spans, sent] = [[], []];
  let next = 0;
  const newId = () => `n${next += 1}`;
  const tools = { newId, save: (span) => spans.push(span), readTrace: ({ trace }) => trace, sendMail: async ({ key }) => sent.push(key),
    startSpan: (name, fields) => ({ name, spanId: newId(), ...fields }) };
  await fromBook([{ key: 1, attempt: 1 }, { key: 2, attempt: 1, trace: { traceId: 't2', spanId: 's2' } }], tools);
  assert.deepEqual(sent, [1, 2]);
  assert.deepEqual(spans.map(({ name, parentId }) => [name, parentId]), [['mail.send', null], ['mail.send', 's2'], ['mail.batch', null]]);
});
