// 요청을 보낼 대상을 고른다. turn은 차례로, least는 진행 중인 요청이 가장 적은 곳으로 보낸다.
export const createPicker = (targets, how) => {
  const open = new Map(targets.map((target) => [target, 0]));
  let turn = 0;
  const HOW = {
    turn: () => targets[(turn += 1) % targets.length],
    least: () => targets.reduce((best, target) => (open.get(target) < open.get(best) ? target : best)),
  };
  if (!HOW[how]) throw new Error(`모르는 방식: ${how}`);

  const use = async (send) => {
    const target = HOW[how]();
    open.set(target, open.get(target) + 1);
    try {
      return await send(target);
    } finally {
      open.set(target, open.get(target) - 1);
    }
  };
  return { use };
};
