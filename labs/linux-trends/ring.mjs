// Node.js가 이벤트 루프를 만들 때 io_uring을 열려다 거절당해도 정상으로 끝나는지 strace로 본다.
import { spawnSync } from 'node:child_process';

// 빈 프로그램에서도 횟수가 같으면 파일 읽기 때문에 부르는 것이 아니다.
export const PROGRAMS = {
  '빈 프로그램': '0',
  '파일 읽기': "require('node:fs').promises.readFile('/etc/hostname').then((b) => console.log('읽음', b.length > 0))",
};

export const parseCalls = (trace) =>
  [...trace.matchAll(/io_uring_setup\(.*= (-?\d+)(?: (E[A-Z]+))?/g)].map(([, value, code]) => code ?? value);

export const observe = (program) => {
  const child = spawnSync('strace', ['-f', '-e', 'trace=io_uring_setup', process.execPath, '-e', program], { encoding: 'utf8', timeout: 20_000 });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(`자식 프로세스가 실패함: 종료 코드 ${child.status}, 신호 ${child.signal}`);
  return { calls: parseCalls(child.stderr), output: child.stdout.trim() };
};

const report = ([name, program]) => {
  const { calls, output } = observe(program);
  console.log(`${name}\tio_uring_setup ${calls.join(',') || '부르지 않음'}\t종료 코드 0\t${output}`);
};

if (import.meta.main) Object.entries(PROGRAMS).forEach(report);
