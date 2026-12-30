// 재시도 정책마다 손님의 성공률, 상대가 받은 요청의 배수, 몰리는 정도를 센다. 시각만 계산하고 기다리지 않는다.
import { seeded } from '../cap-common/random.mjs';

const CALLS = 100_000;
const failing = () => { throw new Error('503'); };
const always = () => true;
const unlimited = { onCall: () => {}, take: always };

// failRate: 상대가 오류로 답하는 비율
export const judge = async (callWithRetry, { failRate, tries, budget = unlimited }) => {
  const random = seeded(21);
  let [sent, ok] = [0, 0];
  const send = () => {
    sent += 1;
    return random() < failRate ? failing() : 'ok';
  };
  for (let i = 0; i < CALLS; i += 1) {
    await callWithRetry(send, { budget, tries, canRetry: always, random, sleep: async () => {} }).then(() => { ok += 1; }, () => {});
  }
  return { ok: ok / CALLS, load: sent / CALLS };
};

// 천 대가 같은 순간에 실패했을 때, 다시 온 요청이 가장 붐빈 0.1초에 몇 건인지 센다.
export const crowd = async (callWithRetry, random) => {
  const slots = new Map();
  for (let i = 0; i < 1000; i += 1) {
    let clock = 0;
    const send = (n) => {
      if (n > 1) slots.set(Math.floor(clock / 100), (slots.get(Math.floor(clock / 100)) ?? 0) + 1);
      return failing();
    };
    await callWithRetry(send, { budget: unlimited, tries: 4, canRetry: always, random, sleep: async (ms) => { clock += ms; } }).catch(() => {});
  }
  return Math.max(...slots.values());
};
