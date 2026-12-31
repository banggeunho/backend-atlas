// 새 일을 막고, 하던 일을 기다리고, 함께 쓰는 자원을 닫는다. 제한 시간이 지나면 남은 일을 적고 끝낸다.
import { setTimeout as sleep } from 'node:timers/promises';

export const createShutdown = ({ sources, tracker, shared, limitMs, log, exit }) => {
  let closing;

  const closeAll = async (stops) => {
    const results = await Promise.allSettled(stops.map(async (stop) => stop()));
    const failed = results.filter(({ status }) => status === 'rejected');
    failed.forEach(({ reason }) => log(`닫지 못함: ${reason.message}`));
    return failed.length === 0;
  };
  const inOrder = async () => {
    const blocked = await closeAll(sources);
    // 요청이 응답한 뒤 남긴 일도 있어, 다 막은 뒤에 기다린다
    await tracker.idle();
    // 새 일을 막지 못했으면 쓰는 쪽이 남아 있을 수 있어 자원을 닫지 않는다
    if (!blocked) return 1;
    return (await closeAll(shared)) ? 0 : 1;
  };
  const tooLate = async () => {
    await sleep(limitMs);
    log(`제한 시간 초과, 남은 일: ${tracker.left().join(', ')}`);
    return 1;
  };
  return () => (closing ??= Promise.race([inOrder(), tooLate()]).then(exit));
};
