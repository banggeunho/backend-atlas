import { readFile } from 'node:fs/promises';

// 서버 전체에서 지금 실행 중이거나 실행 대기열에 있는 스레드 수. load average가 5초쯤마다 세어 평균 내는 값이다.
export const runningCount = (procStat) => Number(/^procs_running (\d+)$/m.exec(procStat)[1]);

export const readRunning = async () => runningCount(await readFile('/proc/stat', 'utf8'));
