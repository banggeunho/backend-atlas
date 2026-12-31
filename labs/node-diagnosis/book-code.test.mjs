import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// 원고의 코드를 그대로 꺼내 실행한다. 사용: BOOK=<11-diagnosis.json> node --test book-code.test.mjs
const chapter = JSON.parse(readFileSync(process.env.BOOK, 'utf8'));
const codes = chapter.sections.flatMap((s) => s.blocks).filter((b) => b.code).map((b) => b.code.source);
const find = (word) => codes.find((source) => source.includes(word));
const quiet = { error: () => {} };
const createRecord = () => {
  const entries = [];
  return { record: (name, ms, ok) => entries.push({ name, ms, ok }), entries };
};
const load = (url, { record, pool }) => new Function('SHIP_URL', 'console', 'record', 'pool', 'ORDER_SQL',
  `${find('readOrder = async')}\n${find('getFee = async')}\nreturn { getFee, readOrder, count: () => shipping };`)(url, quiet, record, pool, '');

const answers = {
  '/fees/ok': (res) => res.end('{"fee":3000}'),
  '/fees/error': (res) => res.writeHead(500).end('{"message":"실패"}'),
  '/fees/slow': () => {},
  '/fees/half': (res) => res.write('{"fee":'),
  '/fees/cut': (res) => { res.write('{"fee":'); setTimeout(() => res.destroy(), 50); },
};
const startShip = async (t) => {
  const server = createServer((req, res) => answers[req.url](res)).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
};
test('getFee는 늦거나 끊기거나 실패하면 null을 돌려주고, 걸린 시간과 실패를 남긴다', async (t) => {
  const { record, entries } = createRecord();
  const { getFee, count } = load(await startShip(t), { record });
  assert.equal(await getFee('ok'), 3000);
  for (const id of ['error', 'cut', 'slow', 'half']) {
    const running = getFee(id);
    assert.equal(count(), 1);
    assert.equal(await running, null);
  }
  assert.equal(count(), 0);
  assert.deepEqual(entries.map((e) => [e.name, e.ok]), [['ship', true], ['ship', false], ['ship', false], ['ship', false], ['ship', false]]);
  assert.ok(entries.slice(3).every((e) => e.ms > 950 && e.ms < 1_500));
});
test('readOrder는 쿼리가 실패해도 연결을 돌려주고 쿼리에 걸린 시간을 남긴다', async (t) => {
  const { record, entries } = createRecord();
  let released = 0;
  const client = { query: async (sql, [id]) => { if (id === 'bad') throw new Error('실패'); return { id }; }, release: () => { released += 1; } };
  const { readOrder } = load(await startShip(t), { record, pool: { connect: async () => client } });
  assert.deepEqual(await readOrder('ok'), { order: { id: 'ok' }, fee: 3000 });
  await assert.rejects(readOrder('bad'));
  assert.equal(released, 2);
  assert.deepEqual(entries.map((e) => [e.name, e.ok]), [['borrow', true], ['query', true], ['ship', true], ['borrow', true], ['query', false]]);
});

// 간격을 1초로 줄이고 뒤에 할 일을 붙여 새 프로세스에서 실행한다.
const runCpuCode = (t, work) => {
  const dir = mkdtempSync(join(tmpdir(), 'book-code-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'cpu.mjs');
  const code = find('threadCpuUsage').replace('10_000', '1_000').replace('console.log({', 'print({');
  writeFileSync(file, `const print = (row) => console.log(JSON.stringify(row));\n${code}\n${work}`);
  return execFileSync(process.execPath, [file], { encoding: 'utf8' }).trim().split('\n').map((line) => JSON.parse(line));
};
test('CPU 나누기는 루프가 막혀 늦게 찍혀도 한 개를 넘지 않는다', (t) => {
  const [row] = runCpuCode(t, 'const until = Date.now() + 2_500; while (Date.now() < until); setTimeout(() => {}, 200);');
  assert.ok(row.main > 0.8 && row.main < 1.05, JSON.stringify(row));
});
test('CPU 나누기는 스레드 풀이 쓴 CPU를 메인 스레드와 나눈다', (t) => {
  const [row] = runCpuCode(t, `const { pbkdf2 } = await import('node:crypto');
    let left = 80; const go = () => pbkdf2('a', 'b', 300_000, 64, 'sha512', () => { if (left-- > 0) go(); }); go(); go();`);
  assert.ok(row.all > 1.5 && row.main < 0.1, JSON.stringify(row));
});
