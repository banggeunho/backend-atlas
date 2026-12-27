import assert from 'node:assert/strict';
import test from 'node:test';
import { readMemory } from './cgroup.mjs';
import { lastJson, readEvents, timeline } from './evidence.mjs';

const ns = (seconds) => `${seconds}000000000`;

test('SIGTERM부터 종료까지의 시간과 신호의 순서를 구한다', () => {
  const events = readEvents([`${ns(10)} kill 15 -`, `${ns(40)} kill 9 -`, `${ns(41)} die - 137`].join('\n'));
  assert.deepEqual(timeline(events), { signals: [15, 9], oomEvent: false, secondsAfterTerm: 31 });
});

test('신호 없이 메모리로 끝나면 시간은 비워 둔다', () => {
  const events = readEvents([`${ns(10)} oom - -`, `${ns(11)} die - 137`].join('\n'));
  assert.deepEqual(timeline(events), { signals: [], oomEvent: true, secondsAfterTerm: null });
});

test('기록이 없어도 오류 없이 빈 값을 낸다', () => {
  assert.deepEqual(timeline(readEvents('')), { signals: [], oomEvent: false, secondsAfterTerm: null });
});

test('마지막 JSON 줄을 읽고 다른 줄은 건너뛴다', () => {
  assert.deepEqual(lastJson('ready\n{"a":1}\n{"a":2}\n오류'), { a: 2 });
  assert.deepEqual(lastJson('ready'), {});
});

test('cgroup 파일에서 전체와 익명 메모리를 나눠 읽는다', () => {
  const MiB = 1 << 20;
  const files = {
    'memory.current': `${300 * MiB}\n`, 'memory.peak': `${400 * MiB}\n`,
    'memory.stat': `anon ${250 * MiB}\nfile ${40 * MiB}\nkernel ${10 * MiB}\n`,
    'memory.events': 'oom 1\noom_kill 1\n',
  };
  assert.deepEqual(readMemory((name) => files[name]), {
    currentMiB: 300, peakMiB: 400, anonMiB: 250, fileMiB: 40, kernelMiB: 10, oomKill: 1,
  });
});
