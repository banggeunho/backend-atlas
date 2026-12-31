// 이벤트의 순서를 만들고, 약속을 어긴 순서를 줄인다. 같은 씨앗이면 같은 순서가 나온다.
export const randomFrom = (seed) => {
  let value = seed;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 2 ** 32; };
};

// pay: 고객이 결제한다(ok는 결제사가 정할 결과). tell: 그 시도의 결과 알림이 온다.
const step = (random) => (random() < 0.4 ? { type: 'pay', ok: random() < 0.5 } : { type: 'tell', attempt: 1 + Math.floor(random() * 3) });
export const makeOrder = (random) => Array.from({ length: 4 + Math.floor(random() * 6) }, () => step(random));

// 하나를 빼도 여전히 어기면 뺀다. 더 뺄 것이 없을 때까지 되풀이한다.
export const shrink = async (order, breaks) => {
  for (let i = 0; i < order.length; i += 1) {
    const shorter = order.toSpliced(i, 1);
    if (await breaks(shorter)) return shrink(shorter, breaks);
  }
  return order;
};
