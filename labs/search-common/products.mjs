// 늘 같은 상품 이름을 만든다. 앞쪽 단어일수록 자주 나온다.
import { seeded } from '../cap-common/random.mjs';

export const BRANDS = ['나이키', '아디다스', '푸마', '한빛', '모아', '도레', '리본', '하루', '소담', '온새', '두레', '가온', '노을', '바다', '새벽', '들꽃'];
export const KINDS = ['운동화', '티셔츠', '원피스', '이어폰', '케이스', '샌들', '모자', '가방', '양말', '바지', '시계', '컵', '담요', '조명', '의자', '우산', '장갑', '목도리', '필통', '화분'];
export const COLORS = ['검정', '흰색', '회색', '남색', '빨강', '초록', '노랑', '분홍'];
export const STYLES = ['가벼운', '여름', '겨울', '남성용', '여성용', '튼튼한', '접는', '방수', '작은', '넓은', '부드러운', '얇은'];
const pick = (random, list) => list[Math.floor(random() ** 2 * list.length)];
export const makeProducts = (count, seed = 20) => {
  const random = seeded(seed);
  return Array.from({ length: count }, (_, id) => ({
    id, brand: pick(random, BRANDS), kind: pick(random, KINDS), color: pick(random, COLORS), style: pick(random, STYLES), size: 220 + Math.floor(random() * 80),
  })).map((one) => ({ ...one, name: `${one.brand} ${one.style} ${one.kind} ${one.color} ${one.size}` }));
};
