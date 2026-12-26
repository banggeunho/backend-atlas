import { exec, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const LIMIT = { timeout: 200, killSignal: 'SIGKILL' };
const runShell = promisify(exec);
const runFile = promisify(execFile);

// sleep이 이미지 변환 프로그램을 대신한다. 시간이 지나면 Node.js는 자기가 띄운 자식만 끝낸다.
export const withShell = (seconds) =>
  runShell(`sleep ${seconds} && true`, LIMIT);

export const withoutShell = (seconds) =>
  runFile('sleep', [String(seconds)], LIMIT);

// timedOut은 Node.js 26.14.0에 생겼다. 그 전에는 직접 끝낸 경우와 구별하지 못하는 killed를 본다.
const isTimeout = (error) => ('timedOut' in error ? error.timedOut : error.killed);

// 새 프로세스를 만들지 못한 실패는 두 모습이다. Node.js가 셸을 못 띄우면 EAGAIN이고,
// 셸은 떴지만 셸이 변환 프로그램을 못 띄우면 셸의 오류 문구로만 알 수 있다.
export const classify = (error) => {
  if (isTimeout(error)) return 'timeout';
  if (error.code === 'EAGAIN') return 'spawn EAGAIN';
  // Debian의 셸은 Cannot fork, Alpine의 셸은 can't fork라고 쓴다.
  if (/can(no|')t fork/i.test(error.stderr)) return 'Cannot fork';
  throw error;
};
