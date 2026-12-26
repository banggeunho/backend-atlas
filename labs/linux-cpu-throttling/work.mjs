import { pbkdf2Sync } from 'node:crypto';

// 정한 만큼 CPU 시간을 쓸 때까지 계산한다. 반복 횟수로 정하면 CPU가 쉬다가 느린 속도로 다시 시작할 때 일의 양이 달라진다.
export const calculate = (cpuMs, usedCpu = () => process.threadCpuUsage()) => {
  const spentMs = ({ user, system }) => (user + system) / 1_000;
  const startedAt = spentMs(usedCpu());
  while (spentMs(usedCpu()) - startedAt < cpuMs) pbkdf2Sync('price', 'rule', 500, 32, 'sha256');
};
