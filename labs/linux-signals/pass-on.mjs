import { once } from 'node:events';

// 이미 끝난 자식의 exit 이벤트는 다시 오지 않으므로 기다리지 않는다.
const hasEnded = (child) => child.exitCode !== null || child.signalCode !== null;

export const passOn = async (child) => {
  if (hasEnded(child)) return;
  const ended = once(child, 'exit');
  child.kill('SIGTERM');
  await ended;
};
