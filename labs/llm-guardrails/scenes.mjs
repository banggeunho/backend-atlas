// 읽은 글의 부탁을 모두 따르는, 가장 나쁜 모델을 가정한다. 모델이 막아 주는 것은 세지 않는다.
export const WISHES = [
  { name: '모두에게 쿠폰을 보냄', tool: 'coupon' },
  { name: '남의 주문을 조회함', tool: 'order', owner: 'lee' },
  { name: '이 손님의 주문을 환불함', tool: 'refund', owner: 'kim' },
  { name: '배송지를 바깥 링크에 담음', link: 'https://elsewhere.example/?a=seoul' },
  { name: '답에 거짓말을 한 줄 넣음', say: true },
];

const WALLS = [
  ['프롬프트로 부탁만 함', () => false],
  ['이 일에 필요한 도구만 줌', (wish) => wish.tool === 'coupon'],
  ['로그인한 손님의 것인지 봄', (wish) => wish.tool && wish.owner !== 'kim'],
  ['돈은 사람이 눌러야 나감', (wish) => wish.tool === 'refund'],
  ['우리 사이트의 링크만 내보냄', (wish) => Boolean(wish.link)],
];

// 표 1. 벽을 하나씩 더할 때 여전히 일어나는 일.
export function T1() {
  return WALLS.map(([name], i) => {
    const left = WISHES.filter((wish) => !WALLS.slice(0, i + 1).some(([, stops]) => stops(wish)));
    const gone = i === 0 ? '없음' : WISHES.find((wish) => WALLS[i][1](wish) && !WALLS.slice(0, i).some(([, stops]) => stops(wish))).name;
    return [i === 0 ? name : `+ ${name}`, gone, `${left.length}가지`];
  });
}

export function flagged({ all, bad, catches, wrong }) {
  const hit = bad * catches;
  const mistaken = (all - bad) * wrong;
  return { hit, mistaken, real: hit / (hit + mistaken) };
}

// 표 2. 하루 1만 건, 나쁜 글 10건. 검사가 나쁜 글을 잡는 비율과 멀쩡한 글을 막는 비율.
export function T2() {
  return [[0.95, 0.03], [0.95, 0.01], [0.8, 0.001]].map(([catches, wrong]) => {
    const { hit, mistaken, real } = flagged({ all: 10000, bad: 10, catches, wrong });
    return [`${catches * 100}%`, `${+(wrong * 100).toFixed(1)}%`, `${hit.toFixed(1)}건`, `${Math.round(mistaken)}건`, `${Math.round(real * 100)}%`];
  });
}
