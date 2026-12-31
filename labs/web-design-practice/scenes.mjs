// 처음 안과 고친 안에서 고른 방법을 앞 장들의 실험으로 다시 재어 나란히 놓는다.
import { T1 as actions } from '../web-actions/scenes.mjs';
import { T1 as exposure } from '../web-exposure/scenes.mjs';
import { T1 as mismatch, T2 as matched } from '../web-hydration/scenes.mjs';
import { T1 as revalidate } from '../web-revalidate/scenes.mjs';
import { T1 as components } from '../web-server-components/scenes.mjs';
import { T1 as streaming } from '../web-streaming/scenes.mjs';

const pick = (rows, name, column) => {
  const row = rows.find(([first]) => first === name);
  if (!row) throw new Error(`앞 장의 실험에 없는 방법: ${name}`);
  return row[column];
};
export const T1 = async () => {
  const stream = await streaming();
  const parts = await components();
  const saved = await revalidate();
  const orders = await actions();
  const carried = await exposure();
  const wrong = await mismatch();
  const right = await matched();
  return [
    ['상품이 보이기까지', pick(stream, '페이지를 하나로 감쌈', 1), pick(stream, '셋을 저마다 감쌈', 1)],
    ['처음에 받는 JS', pick(parts, '페이지 맨 위에', 1), pick(parts, '날짜 고르기에만, 달력은 누른 뒤', 1)],
    ['가격을 고친 관리자의 화면', pick(saved, "revalidateTag(이름표, 'max')", 1), pick(saved, 'updateTag(이름표)', 1)],
    ['답을 잃고 다시 누른 주문', pick(orders, '누르면 단추를 쉬게 함', 2), pick(orders, '서버가 같은 키를 알아봄', 2)],
    ['화면에 없는 원가', pick(carried, '클라이언트에 상품을 통째로 넘김', 2), pick(carried, '필요한 칸만 골라 넘김', 2)],
    ['도착 예정일이 붙을 때', pick(wrong, '시간대를 정하지 않은 날짜', 2), pick(right, '시간대를 정해서 그림', 3)],
  ];
};
