import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { difference, parseFlat, sumIo, toEvidence } from './evidence.mjs';
import { positiveInteger } from './settings.mjs';
import { ranMs, share, stateOf, summarizeStates } from './states.mjs';
import { readCalls } from './syscalls.mjs';
import { calculate, createFile, readAll, saveEach, writeAll } from './work.mjs';

test('cgroup 파일의 이름과 숫자를 읽는다', () => {
  assert.deepEqual(parseFlat('usage_usec 10\nnr_throttled 2\n'), { usage_usec: 10, nr_throttled: 2 });
});

test('io.stat에서 여러 장치의 값을 더한다', () => {
  assert.equal(sumIo('254:16 rbytes=5 wbytes=7 rios=1 wios=2\n8:0 rbytes=3 wbytes=0 rios=1 wios=4\n', 'wios'), 6);
  assert.equal(sumIo('', 'wios'), 0);
});

test('마이크로초와 페이지 수를 밀리초와 바이트로 바꾼다', () => {
  const evidence = toEvidence({ cpu: 'usage_usec 2000\nthrottled_usec 3000', memory: 'workingset_refault_file 2', io: '8:0 rbytes=4 wios=1' }, 4096);
  assert.deepEqual(evidence, { cpuMs: 2, throttledMs: 3, refaultBytes: 8192, readBytes: 4, writeCount: 1 });
});

test('페이지가 16KiB인 커널에서는 다시 읽은 양도 그만큼 크다', () => {
  const evidence = toEvidence({ cpu: '', memory: 'workingset_refault_file 2', io: '' }, 16_384);
  assert.equal(evidence.refaultBytes, 32_768);
});

test('누적 값은 두 번 읽어 차이를 본다', () => {
  assert.deepEqual(difference({ cpuMs: 5 }, { cpuMs: 9 }), { cpuMs: 4 });
});

test('정한 CPU 시간을 쓰면 계산을 멈춘다', () => {
  let user = 0;
  const usedCpu = () => ({ user: (user += 2_000), system: 0 });
  assert.equal(calculate(6, usedCpu), 6);
});

test('파일을 끝까지 읽고, 저장한 만큼 파일이 늘어난다', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'linux-overview-'));
  try {
    await createFile(join(folder, 'catalog'), 2);
    assert.equal(await readAll(join(folder, 'catalog')), 2 * 1024 * 1024);
    await saveEach(join(folder, 'orders'), 3);
    assert.equal((await stat(join(folder, 'orders'))).size, 3 * 4096);
  } finally {
    await rm(folder, { recursive: true });
  }
});

const fakeFile = (limit) => {
  const file = { saved: '' };
  file.write = async (buffer, offset, length) => {
    const bytesWritten = Math.min(limit, length);
    file.saved += buffer.toString('utf8', offset, offset + bytesWritten);
    return { bytesWritten };
  };
  return file;
};

test('일부만 써지면 남은 부분을 이어 쓴다', async () => {
  const file = fakeFile(2);
  await writeAll(file, Buffer.from('order'));
  assert.equal(file.saved, 'order');
});

test('더 써지지 않으면 오류를 낸다', async () => {
  await assert.rejects(writeAll(fakeFile(0), Buffer.from('order')), /더 쓰지 못함/);
});

test('잘못된 설정은 거절한다', () => {
  assert.equal(positiveInteger('SAVES', '3'), 3);
  for (const value of [undefined, '', '0', '-1', '1.5', 'abc']) assert.throws(() => positiveInteger('SAVES', value));
});

const LOG = [
  '65    accept4(20<TCPv6:[[::]:3000]>, NULL, NULL, SOCK_CLOEXEC) = 19<TCPv6:[[::ffff:127.0.0.1]:3000->[::ffff:127.0.0.1]:45376]>',
  '65    accept4(20<TCPv6:[[::]:3000]>, NULL, NULL, SOCK_CLOEXEC) = -1 EAGAIN (Resource temporarily unavailable)',
  '65    read(19<TCPv6:[[::ffff:127.0.0.1]:3000->[::ffff:127.0.0.1]:45376]>,  <unfinished ...>',
  '75    openat(AT_FDCWD</lab>, "data/catalog", O_RDONLY|O_CLOEXEC) = 21</lab/data/catalog>',
  '65    <... read resumed>"GET /order", 65536) = 174',
  '75    write(16<{eventfd-count=0}>, "\\1", 8) = 8',
  '65    write(22<TCP:[172.20.0.3:51022->172.20.0.2:3000]>, "GET / HTTP/1.1", 100) = 100',
].join('\n');

test('이름을 붙인 파일과 연결을 다룬 호출만 시작한 순서로 남긴다', () => {
  assert.deepEqual(readCalls(LOG, 65), [
    { thread: '메인', name: 'accept4', target: '사용자 연결' },
    { thread: '메인', name: 'read', target: '사용자 연결' },
    { thread: '작업', name: 'openat', target: '상품 파일' },
    { thread: '메인', name: 'write', target: '결제 연결' },
  ]);
});

test('스레드 이름에 괄호와 공백이 있어도 상태를 읽는다', () => {
  assert.equal(stateOf('12 (a) b) D 1 1'), 'D');
  assert.equal(ranMs('2000000 5 1'), 2);
});

test('실행 가능한 스레드가 있으면 R, 디스크를 기다리면 D, 모두 잠들면 S로 줄인다', () => {
  assert.deepEqual([['S', 'D', 'R'], ['S', 'D'], ['S', 'S']].map(summarizeStates), ['R', 'D', 'S']);
  assert.equal(share(['R', 'S', 'S', 'S'], 'R'), '25%');
});
