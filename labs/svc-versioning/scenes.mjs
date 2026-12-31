// 보내는 쪽과 받는 쪽을 따로 배포하는 동안 옛것과 새것이 섞인다.
import { arrivals, pickOne, seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/08-versioning');
export const { works, whoFirst } = await book.evaluate('먼저 배포할 쪽 고르기', {}, ['works', 'whoFirst']).catch(() => ({}));
export const { amountOf } = await book.evaluate('옛 이름과 새 이름을 함께 읽기', {}, ['amountOf']).catch(() => ({}));

const old = { send: (o) => ({ amount: o.paid, status: 'paid' }), read: (e) => e.amount };
const known = (names) => (e) => { if (!names.includes(e.status)) throw new Error(`모르는 상태 ${e.status}`); return e.amount; };
const must = (e) => { if (!e.currency) throw new Error('통화가 없음'); return e.amount; };
export const CHANGES = {
  '칸을 더함, 없으면 원으로 봄': { newSend: (o) => ({ ...old.send(o), currency: 'KRW' }), newRead: (e) => ((e.currency ?? 'KRW') === 'KRW' ? e.amount : NaN) },
  '칸을 더함, 없으면 거절': { newSend: (o) => ({ ...old.send(o), currency: 'KRW' }), newRead: must },
  '새 코드가 안 쓰게 된 칸을 지움': { oldRead: known(['paid']), newSend: (o) => ({ amount: o.paid }), newRead: old.read },
  '상태의 종류를 더함': { oldRead: known(['paid']), newSend: (o) => ({ ...old.send(o), status: 'part_paid' }), newRead: known(['paid', 'part_paid']) },
  '칸의 이름과 모양을 바꿈': { newSend: (o) => ({ price: { value: o.paid } }), newRead: (e) => e.price.value },
  '같은 칸의 뜻을 바꿈(세금을 뺌)': { newSend: (o) => ({ ...old.send(o), amount: o.paid - o.tax }), newRead: (e) => e.amount + e.amount / 10 },
};
export const full = (change) => ({ oldSend: old.send, oldRead: old.read, ...change });
export const ORDER = { paid: 33000, tax: 3000 };
const result = (send, read) => {
  try { const got = read(send(ORDER)); if (got === undefined) return '값이 빔'; return got === ORDER.paid ? '맞음' : `틀린 값 ${got.toLocaleString('en-US')}`; } catch { return '오류'; }
};
export const T1 = () => Object.entries(CHANGES).map(([name, change]) => {
  const c = full(change);
  return [name, result(c.oldSend, c.newRead), result(c.newSend, c.oldRead), whoFirst(c)];
});

// 서버가 네 대씩이고 한 번의 배포가 10분 걸린다. 이벤트는 5분 뒤에 닿는다
const MINUTE = 60;
const at = (random, starts) => (t) => {
  const server = pickOne(random, 4);
  return starts.filter((start) => t >= (start + (server + 1) * 2.5) * MINUTE).length;
};
const SEND = [(v) => ({ amount: v }), (v) => ({ price: { value: v } })];
const READ = { old: (e) => e.amount, both: (e) => amountOf(e), fresh: (e) => e.price.value };
export const deploy = ({ sender, reads, reader }) => {
  const random = seeded(8);
  const [sending, reading] = [at(random, sender), at(random, reader)];
  const count = { sent: 0, wrong: 0, error: 0 };
  for (const t of arrivals(random, 1, 70 * MINUTE)) {
    count.sent += 1;
    const event = SEND[sending(t)](100);
    try { if (READ[reads[reading(t + 5 * MINUTE)]](event) !== 100) count.wrong += 1; } catch { count.error += 1; }
  }
  return count;
};
export const PLANS = {
  '같은 때에 둘 다': { sender: [0], reader: [0], reads: ['old', 'fresh'] },
  '보내는 쪽 먼저, 10분 뒤 받는 쪽': { sender: [0], reader: [20], reads: ['old', 'fresh'] },
  '받는 쪽 먼저, 10분 뒤 보내는 쪽': { sender: [20], reader: [0], reads: ['old', 'fresh'] },
  '세 걸음, 바로 이어서': { reader: [0, 20], sender: [10], reads: ['old', 'both', 'fresh'] },
  '세 걸음, 사이마다 10분을 기다림': { reader: [0, 40], sender: [20], reads: ['old', 'both', 'fresh'] },
};
const comma = (n) => n.toLocaleString('en-US');
export const T2 = () => Object.entries(PLANS).map(([name, plan]) => { const { wrong, error } = deploy(plan); return [name, `${comma(error)}건`, `${comma(wrong)}건`]; });
