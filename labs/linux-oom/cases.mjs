// 메모리를 한 종류씩 한도 너머까지 늘려, 무엇이 남고 어떻게 끝나는지 본다.
import { fork } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { prepare } from './datafile.mjs';
import {
  difference, events, exitCode, memory, mib, stopOnSignal, watchOutsideReclaim, watchSilence,
} from './evidence.mjs';

const GROW = fileURLToPath(new URL('grow.mjs', import.meta.url));

export const CASES = [
  { name: '객체 128', kind: 'objects', size: 512, heap: 128, expect: [134, 0] },
  { name: '객체 1024', kind: 'objects', size: 512, heap: 1024, expect: [137, 1] },
  { name: '버퍼 쓰기', kind: 'buffers', size: 512, expect: [137, 1] },
  { name: '버퍼 잡기', kind: 'reserved', size: 512, expect: [0, 0] },
  { name: 'tmpfs 쓰기', kind: 'tmpfs', size: 400, expect: [137, 1] },
  { name: '파일 읽기', kind: 'file', size: 320, expect: [0, 0] },
  { name: '외부 종료', kind: 'buffers', size: 512, killAt: 64, expect: [137, 0] },
];

/** 값을 읽는 사이 자식이 끝났으면 메모리가 이미 풀렸으므로, 살아 있을 때 읽은 앞의 값을 쓴다. */
export const lastAlive = (previous, current, killed) => (killed ? previous : current);

/** 자식을 끝까지 지켜본다. 자식이 갑자기 끝나도 마지막으로 읽은 값이 남는다. */
export const watch = ({ kind, size, heap, killAt }, script = GROW, silentMs = undefined) => new Promise((done, fail) => {
  const child = fork(script, [kind, size], {
    execArgv: heap ? [`--max-old-space-size=${heap}`] : [],
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  const before = events();
  let last = { grown: 0, heapUsed: 0, external: 0 };
  let log = '';
  const silence = watchSilence(() => {
    child.kill('SIGKILL');
    fail(new Error(`소식이 끊겨 끝냄. 마지막 값: ${JSON.stringify({ ...last, ...memory() })}\n${log}`));
  }, silentMs);
  child.stderr.on('data', (text) => { log += text; });
  child.on('error', fail);
  child.on('message', (message) => {
    silence.heard();
    last = lastAlive(last, { ...message, ...memory() }, events().oom_kill > before.oom_kill);
    if (message.grown === killAt) child.kill('SIGKILL');
    else child.send('계속', () => {}); // 그사이 끝난 자식에게 보내는 것은 정상이다
  });
  child.on('close', (code, signal) => {
    silence.stop();
    done({ ...last, ...difference(before, events()), code: exitCode(code, signal), log });
  });
});

/** 예상과 다르게 끝난 실험이 결과처럼 보이지 않게 한다. */
export const check = ({ name, expect: [code, kills] }, result) => {
  if (result.grown > 0 && result.code === code && result.oom_kill === kills) return;
  throw new Error(`${name}: 종료 코드 ${result.code}, oom_kill ${result.oom_kill} (예상 ${code}, ${kills})\n${result.log}`);
};

const row = (name, r) =>
  [name, mib(r.heapUsed), mib(r.external), mib(r.anon), mib(r.shmem), mib(r.fileCache), r.oom_kill, r.code].join('\t');

const main = async () => {
  stopOnSignal();
  const checkReclaim = watchOutsideReclaim();
  console.log('늘린 것\t힙\t힙 밖\tanon\tshmem\t파일\toom_kill\t종료');
  for (const item of CASES) {
    prepare(); // 앞줄이 남긴 캐시를 버려, 줄끼리 영향을 주지 않게 한다
    const result = await watch(item);
    rmSync('/dev/shm/grow', { force: true });
    check(item, result);
    console.log(row(item.name, result));
    if (process.env.EVENTS) console.log(`  memory.events: max ${result.max}, oom ${result.oom}, oom_kill ${result.oom_kill}`);
  }
  checkReclaim();
};

if (import.meta.main) await main();
