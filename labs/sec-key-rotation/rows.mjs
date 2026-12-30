// 실험 표의 줄을 만든다. 표를 채울 때와 시험에서 함께 쓴다.
import { direct, layered, plans, rollout } from './model.mjs';

const comma = (n) => n.toLocaleString('en');
export const rotation = (tools) =>
  [['열쇠 한 겹', direct(tools)], ['줄마다 데이터 열쇠', layered(tools, 1)], ['100줄마다 데이터 열쇠', layered(tools, 100)]].map(
    ([name, one]) => [name, `${comma(one.count)}개`, `${comma(one.bytes)}바이트`, `${comma(one.leak)}줄`],
  );
export const phases = () =>
  [['새 열쇠로 한 번에 바꿈', plans.together], ['옛것도 알고 새것으로 씀', plans.writeFirst], ['먼저 알리고 다음에 씀', plans.readFirst]].map(
    ([name, plan]) => [name, `${plan.length - 1}번`, `${rollout(plan)}번`],
  );
