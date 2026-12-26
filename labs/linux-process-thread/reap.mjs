import { classify, withoutShell, withShell } from './resize.mjs';
import { countZombies, readPidsCurrent, readProcesses } from './tasks.mjs';

const TRIES = 100;
const FAST = 0.05;
const SLOW = 0.4;
const REFUSED = ['spawn EAGAIN', 'Cannot fork'];
const CASES = {
  fast: { name: '셸, 제때 끝남', run: () => withShell(FAST) },
  shell: { name: '셸, 시간 초과', run: () => withShell(SLOW) },
  init: { name: '셸, 초과, init', run: () => withShell(SLOW) },
  direct: { name: '셸 없이, 초과', run: () => withoutShell(SLOW) },
};

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const runOnce = async (run) => {
  try {
    await run();
    return 'ok';
  } catch (error) {
    return classify(error);
  }
};

const name = process.argv[2];
if (!Object.hasOwn(CASES, name)) throw new Error(`사용법: node reap.mjs ${Object.keys(CASES).join('|')}`);
const item = CASES[name];
// 자리가 다 찬 뒤에는 libuv의 스레드도 만들지 못해 Node.js가 죽는다. 파일을 먼저 읽어 스레드를 띄워 둔다.
await readProcesses();
const results = [];
for (let i = 0; i < TRIES; i += 1) results.push(await runOnce(item.run));
// 부모를 잃고도 계속 실행 중인 변환이 끝나기를 기다린다.
await pause(1_000);
const refused = results.filter((result) => REFUSED.includes(result)).length;
console.log([item.name, `${refused}번`, `${countZombies(await readProcesses())}개`, `${await readPidsCurrent()}개`].join('\t'));
