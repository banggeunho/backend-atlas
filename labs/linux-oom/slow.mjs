// 요청을 계속 처리하면서 놓지 않는 버퍼를 조금씩 늘린다. 죽기 전에 무엇이 먼저 달라지는지 본다.
// 사용: node slow.mjs [요청마다 읽는 블록 수] [2초마다 늘리는 MiB] [지켜볼 초]
import { fork } from 'node:child_process';
import { openSync, readSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DATA, prepare } from './datafile.mjs';
import {
  MIB, difference, disk, dropProtection, events, exitCode, memory, mib, stopOnSignal, watchOutsideReclaim, watchSilence,
} from './evidence.mjs';

const BLOCK = 64 * 1024;
const FILE_MIB = 96; // 되풀이해 읽는 범위
const INTERVAL = 2;
const self = fileURLToPath(import.meta.url);

const serve = (blocks, growth) => {
  dropProtection();
  const file = openSync(DATA);
  const block = Buffer.alloc(BLOCK);
  const kept = [];
  let handled = 0;
  const handle = () => {
    for (let i = 0; i < blocks; i += 1) {
      const place = Math.floor(Math.random() * (FILE_MIB * MIB / BLOCK));
      readSync(file, block, 0, BLOCK, place * BLOCK);
    }
    for (let at = 0; at < BLOCK; at += 1) block[at] ^= 1; // 파일과 상관없는 계산
    handled += 1;
  };
  const turn = () => {
    const end = performance.now() + 10;
    while (performance.now() < end) handle();
    setImmediate(turn);
  };
  // 재기 전에 되풀이해 읽을 부분을 캐시에 올린다.
  if (blocks) for (let at = 0; at < FILE_MIB * MIB; at += BLOCK) readSync(file, block, 0, BLOCK, at);
  process.on('message', (order) => {
    process.send({ handled });
    handled = 0;
    if (order === '늘림' && growth) kept.push(Buffer.alloc(growth * MIB, 1));
  });
  process.send({ ready: true });
  turn();
};

const row = (second, handled, { at, readBytes, refaultBytes }, { anon, fileCache }) => {
  const perSecond = (value) => value / (at / 1000);
  return [second, mib(anon), mib(fileCache), Math.round(perSecond(handled)).toLocaleString('en'),
    mib(perSecond(readBytes)), mib(perSecond(refaultBytes))].join('\t');
};

const observe = (blocks, growth, seconds) => new Promise((done, fail) => {
  const child = fork(self, ['serve', blocks, growth], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const killed = events().oom_kill;
  const read = () => ({ usage: { at: performance.now(), ...disk() }, memory: memory() });
  // 자식은 답하자마자 메모리를 늘린다. 섞이지 않게 묻기 전에 값을 읽는다.
  const order = (text) => {
    now = read();
    child.send(text, () => {}); // 그사이 끝난 자식에게 보내는 것은 정상이다
  };
  let now;
  let before;
  let second = -INTERVAL; // 첫 구간은 준비라서 싣지 않는다
  let timer;
  let stopped = false;
  const silence = watchSilence(() => {
    child.kill('SIGKILL');
    fail(new Error(`소식이 끊겨 끝냄. 마지막 값: ${JSON.stringify(read())}`));
  });
  child.on('error', fail);
  child.on('message', ({ ready, handled }) => {
    silence.heard();
    if (ready) {
      timer = setTimeout(order, INTERVAL * 1000, '준비 끝');
      return;
    }
    second += INTERVAL;
    if (second > 0) console.log(row(second, handled, difference(before, now.usage), now.memory));
    before = now.usage;
    if (second >= seconds) stopped = child.kill('SIGTERM');
    else timer = setTimeout(order, INTERVAL * 1000, '늘림');
  });
  child.on('close', (code, signal) => {
    clearTimeout(timer);
    silence.stop();
    done({ stopped, code: exitCode(code, signal), oomKill: events().oom_kill - killed });
  });
});

/** 기본값으로 늘리면 40초 전에 한도에 걸린다. */
export const parseArgs = ([blocks = 4, growth = 16, seconds = 40]) => {
  const values = [blocks, growth, seconds].map(Number);
  if (!values.every((value) => Number.isInteger(value) && value >= 0) || values[2] < INTERVAL) {
    throw new Error('사용: node slow.mjs [요청마다 읽는 블록 수] [2초마다 늘리는 MiB] [지켜볼 초]');
  }
  return values;
};

/** 한도에 걸려 죽었거나, 지켜볼 시간이 지나 직접 끝낸 것만 결과로 본다. */
export const expected = ({ code, oomKill, stopped }) =>
  (code === 137 && oomKill === 1) || (stopped && code === 143 && oomKill === 0);

const main = async (args) => {
  const [blocks, growth, seconds] = parseArgs(args);
  stopOnSignal();
  prepare();
  const checkReclaim = watchOutsideReclaim();
  console.log('초\tanon\t파일 캐시\t초당 처리\t디스크 읽기\t다시 읽음');
  const result = await observe(blocks, growth, seconds);
  const { code, oomKill } = result;
  console.log(`종료 코드 ${code}, oom_kill ${oomKill}`);
  checkReclaim();
  if (!expected(result)) throw new Error('예상과 다르게 끝났다');
};

const [mode, ...rest] = process.argv.slice(2);
if (import.meta.main && mode === 'serve') serve(...rest.map(Number));
else if (import.meta.main) await main(process.argv.slice(2));
