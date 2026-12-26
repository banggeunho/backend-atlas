import { classify, withShell } from './resize.mjs';
import { readProcesses } from './tasks.mjs';

const TRIES = 100;
const SLOW = 0.4;
const together = Number(process.argv[2]);
if (!Number.isInteger(together) || together <= 0) throw new Error('사용법: node errors.mjs <동시에 실행할 수>');
// 자리가 다 찬 뒤에는 libuv의 스레드도 만들지 못한다. 파일을 먼저 읽어 스레드를 띄워 둔다.
await readProcesses();
const counts = { timeout: 0, 'spawn EAGAIN': 0, 'Cannot fork': 0 };
let left = TRIES;
const runInTurn = async () => {
  while (left > 0) {
    left -= 1;
    counts[await withShell(SLOW).then(() => 'ok', classify)] += 1;
  }
};
await Promise.all(Array.from({ length: together }, runInTurn));
console.log([`${together}개씩`, ...Object.values(counts).map((count) => `${count}번`)].join('\t'));
