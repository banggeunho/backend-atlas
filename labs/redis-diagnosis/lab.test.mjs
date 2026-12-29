// 원고의 두 실험표와 확인할 값을 읽어 실제 서버와 견준다. LAB_PRODUCT=redis로 다른 제품에서도 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const book = openChapter('redis/19-diagnosis');
const text = JSON.stringify(book.chapter);
const inLab = async (options, use) => {
  const lab = await startLab({ name: 'node-redis-diagnosis', product, ...options });
  try {
    const result = await use((...args) => lab.run('redis-diagnosis/scenes.mjs', ...args), lab);
    assert.deepEqual(lab.oomKilled(), []);
    return result;
  } finally {
    lab.stop();
  }
};

test('표: 같은 시간 초과라도 원인마다 눈에 띄는 값이 다르다', async () => {
  const names = { '다른 사람의 KEYS': 'keys', '하나씩 50번 조회': 'trips', '멈춘 옛 서버에 연결': 'oldAddress', '앱이 다른 계산 중': 'lateRead' };
  const rows = book.experimentRows(0);
  assert.deepEqual(rows.map(([name]) => name), Object.keys(names));
  for (const [name, slow, arrived, loop] of rows) {
    const seen = await inLab(names[name] === 'keys' ? { memory: 256 } : { servers: 2, memory: 64 }, (run) => run('slow', names[name]));
    console.log(name, JSON.stringify(seen));
    assert.equal(seen.message, '시간 초과', name);
    assert.deepEqual([seen.line.name, seen.line.result, seen.line.ms >= 29], ['findProduct', '시간 초과', true]);
    const others = seen.slow.filter((command) => command !== 'KEYS');
    assert.deepEqual([seen.slow.includes('KEYS') ? 'KEYS가 남음' : '비어 있음', others], [slow, []], name);
    assert.equal(`${seen.calls}번`, arrived, name);
    assert.equal(seen.loopMs > 100 ? '크게 밀림' : '정상', loop, `${name} ${seen.loopMs}`);
    if (names[name] === 'lateRead') assert.ok(seen.value === 'x' && seen.sentBeforeRead > 100, `응답을 보낸 뒤 앱이 풀려날 때까지의 시간 ${seen.sentBeforeRead}`);
  }
});

test('표: 메모리가 늘어난 원인마다 드러나는 칸이 다르다', async () => {
  const names = { '만료 없는 키 5만 개': 'noTtl', '해시 하나에 필드 5만 개': 'bigKey', '응답을 읽지 않는 연결': 'buffer', '키의 절반을 지움': 'halfGone' };
  const rows = book.experimentRows(1);
  assert.deepEqual(rows.map(([name]) => name), Object.keys(names));
  const MB = 1e6;
  for (const [name, keys, data, sign] of rows) {
    const { before, after, biggest } = await inLab({ memory: 192, settings: { maxmemory: 0 } }, (run) => run('memory', names[name]));
    console.log(name, JSON.stringify({ before, after, biggest }));
    const grown = (field) => after[field] - before[field];
    const count = { 0: '그대로', 50_000: '5만 늘어남', 1: '1 늘어남', '-50000': '반으로 줄어듦' }[grown('keys')];
    assert.equal(count, keys, name);
    const change = Math.abs(grown('data')) < MB ? '그대로' : { true: '늘어남', false: '줄어듦' }[grown('data') > 0];
    assert.equal(change, data, name);
    const signs = {
      '만료 없는 키의 수': grown('noTtl') === 50_000,
      '가장 큰 키': biggest > 5 * MB,
      '연결의 버퍼': grown('clients') > 5 * MB,
      'RSS는 그만큼 안 줄어듦': grown('used') < 0 && -grown('rss') < -grown('used') * 0.7,
    };
    assert.deepEqual(Object.keys(signs).filter((key) => signs[key]), [sign], name);
  }
});

test('원고가 보라고 한 값이 INFO에 있다', async () => {
  await inLab({ memory: 64 }, async (run, lab) => {
    const found = await run('fields');
    const named = ['used_memory', 'maxmemory', 'used_memory_dataset', 'mem_clients_normal', 'used_memory_rss', 'latest_fork_usec', 'expired_keys', 'evicted_keys', 'allocator_frag_bytes', 'sync_full', 'keyspace_hits', 'keyspace_misses'];
    named.forEach((name) => { assert.ok(found.includes(name), `INFO에 없음: ${name}`); assert.ok(text.includes(name), `원고에 없음: ${name}`); });
    assert.match(lab.cli(['INFO', 'cpu']), /used_cpu_user_main_thread/);
    assert.match(lab.cli(['CLIENT', 'LIST']), / qbuf=\d+.* omem=\d+/);
    assert.match(lab.cli(['INFO', 'commandstats']), /rejected_calls=\d+/);
    assert.match(lab.cli(['CONFIG', 'GET', 'slowlog-log-slower-than']), /10000/);
    lab.cli(['--memkeys', '-i', '0.1']);
  });
});
