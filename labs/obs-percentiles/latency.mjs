// 응답 시간의 흉내. 대부분은 짧고 일부만 길다.
import { seeded } from '../collect-common/random.mjs';

const normal = (random) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const usual = (random) => 90 * Math.exp(0.35 * normal(random));
const slow = (random) => 2500 + 1000 * random();

export const requests = ({ count, slowShare, seed }) => {
  const random = seeded(seed);
  return Array.from({ length: count }, () => (random() < slowShare ? slow(random) : usual(random)));
};

export const average = (list) => list.reduce((sum, one) => sum + one, 0) / list.length;

// 서버마다 받은 요청의 수와 느린 요청의 비율이 다른 두 장면
export const SCENES = {
  busySlow: [[4000, 0.06], [2000, 0], [2000, 0], [2000, 0]],
  quietSlow: [[100, 0.06], [3300, 0], [3300, 0], [3300, 0]],
};
export const servers = (scene) =>
  scene.map(([count, slowShare], i) => requests({ count, slowShare, seed: 11 + i }));
