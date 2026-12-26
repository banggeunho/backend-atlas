import { readdir, readFile } from 'node:fs/promises';

// stat의 이름 칸에는 공백과 괄호가 들어갈 수 있어 마지막 괄호 뒤부터 읽는다.
export const parseStat = (stat) => {
  const [state, parent] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return { state, parent: Number(parent) };
};

const isPid = (name) => /^\d+$/.test(name);

export const readProcesses = async () => {
  const pids = (await readdir('/proc')).filter(isPid);
  const stats = await Promise.all(pids.map((pid) => readFile(`/proc/${pid}/stat`, 'utf8').catch(() => null)));
  return stats.filter(Boolean).map(parseStat);
};

export const countZombies = (processes) => processes.filter(({ state }) => state === 'Z').length;

export const readPidsCurrent = async () => Number(await readFile('/sys/fs/cgroup/pids.current', 'utf8'));
