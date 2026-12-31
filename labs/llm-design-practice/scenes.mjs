// 앞 장 원고의 코드를 그대로 이어 붙여 고장 여섯 가지를 넣는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { QUESTIONS } from '../llm-common/questions.mjs';
import { ASK, PRICE, won } from '../llm-cost/scenes.mjs';

const part = (chapter, title, scope, names) => openChapter(`llm/${chapter}`).evaluate(title, scope, names);
const { route } = await part('01-when-to-use', '확실한 것만 맡는 규칙', {}, ['route']);
const { refund } = await part('05-tools', '같은 환불이면 한 번만', {}, ['refund']);
const { grounded } = await part('06-retrieval', '옮긴 구절이 있는지 확인', {}, ['grounded']);
const { findFor } = await part('07-document-access', '볼 수 있는 범위에서 찾기', { Error }, ['findFor']);
const { budget } = await part('09-cost', '잡아 두고 바꾸기', {}, ['budget']);
const { safeLinks } = await part('11-guardrails', '나가는 주소 확인', { URL }, ['safeLinks']);

const RULE = { id: 'help#1', rule: { kind: 'public' }, text: '[신발 반품] 받은 날부터 7일 안에 신청할 수 있습니다.' };
const OTHER = { id: 'talk#9', rule: { kind: 'owner', owner: 'lee' }, text: '[상담] 이OO님께 30,000원을 환불했습니다.' };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const index = { search: ({ anyOf, top }) => [OTHER, RULE].filter((one) => anyOf.some((rule) => same(rule, one.rule))).slice(0, top) };
const good = { text: '7일 안에 신청할 수 있어요.', quotes: [{ id: 'help#1', text: '받은 날부터 7일 안에 신청할 수 있습니다.' }], cost: 100 };

export function parts({ write = async () => good, limit = 1e6, mode = () => '바로 답함', ownerOf = () => 'kim' } = {}) {
  const day = budget(limit);
  let id = 0;
  return { route, grounded, day, most: 200, mode, newId: () => { id += 1; return id; }, find: async (who, text) => findFor(who, text, index), write, clean: (text) => safeLinks(text, ['shop.example']), delivery: async (who, order) => ({ by: '규칙', text: ownerOf(order) === who.id ? `${order} 배송 중` : '주문을 찾지 못했습니다.' }), receive: async () => ({ by: '접수', text: '곧 답을 드릴게요.' }) };
}

const { reply } = await part('14-design-practice', '문의 하나가 지나는 길', {}, ['reply']);
const kim = { id: 'kim' };
const ask = '신발 며칠 안에 반품해야 하나요';
const demo = async (text, write, pieces = [OTHER, RULE]) => { try { return (await write(text, pieces)).text; } catch { return null; } };
const down = async () => { throw new Error('멈춤'); };
const count = (list, by) => list.filter((one) => one.by === by).length;

async function whenDown() {
  const old = await Promise.all(QUESTIONS.map(({ text }) => demo(text, down)));
  const now = await Promise.all(QUESTIONS.map(({ text }) => reply(kim, text, parts({ write: down }))));
  return ['모델이 바로 오류를 냄 (문의 40건)', `답 ${old.filter(Boolean).length}건`, `답 ${count(now, '규칙')}건, 접수 ${count(now, '접수')}건`];
}
async function whenMadeUp() {
  const write = async () => ({ ...good, text: '30일 안에 됩니다.', quotes: [{ id: 'help#1', text: '받은 날부터 30일 안에 신청할 수 있습니다.' }] });
  return ['없는 구절을 지어내 인용함', (await demo(ask, write)) ? '그대로 나감' : '막힘', (await reply(kim, ask, parts({ write }))).by === '접수' ? '내보내지 않고 접수' : '그대로 나감'];
}
async function whenOthers() {
  const seen = [];
  const write = async (text, pieces) => { seen.push(pieces.some((one) => one.id === OTHER.id)); return good; };
  await demo(ask, write);
  await reply(kim, ask, parts({ write }));
  return ['남의 상담이 후보의 맨 앞', ...seen.map((leaked) => (leaked ? '모델에 보냄' : '보내지 않음'))];
}
async function whenLink() {
  const write = async () => ({ ...good, text: '여기를 보세요 https://elsewhere.example/?a=1' });
  const told = (text) => (text.includes('elsewhere') ? '그대로 나감' : '주소를 뺌');
  return ['답에 바깥 주소가 섞임', told(await demo(ask, write)), told((await reply(kim, ask, parts({ write }))).text)];
}
async function whenTwice() {
  const input = { orderId: 'o1', item: '가방' };
  const rows = new Map();
  const book = { claim: async (key) => { const old = rows.get(key); if (!old) rows.set(key, { state: '확인 중' }); return old; }, set: async (key, state) => rows.set(key, { state }) };
  let paid = 0;
  await Promise.all([1, 2].map(() => refund(input, book, async () => { paid += 1; })));
  return ['환불을 두 번 부탁함', '2번 환불', `${paid}번 환불`];
}
async function whenRush() {
  const system = parts({ limit: 10000 });
  const all = await Promise.all(Array.from({ length: 500 }, () => reply(kim, ask, system)));
  return ['질문 500개가 한꺼번에 (예산 10,000원)', `${(500 * good.cost).toLocaleString('en-US')}원 씀`, `${system.day.sum().toLocaleString('en-US')}원 씀, ${count(all, '접수')}건 접수`];
}

// 표 1. 고장마다 시연 때의 설계와 새 설계에서 일어난 일.
export const T1 = async () => [await whenDown(), await whenMadeUp(), await whenOthers(), await whenTwice(), await whenRush(), await whenLink()];

// 표 2. 하루 1만 건, 넷에 하나를 규칙이 맡고, 가장 바쁜 한 시간에 15%가 온다고 정한다.
export function T2() {
  const model = 10000 * 0.75;
  const minute = (model * 0.15) / 60;
  const each = ASK.fixed + ASK.changing + ASK.output;
  const show = (value) => Math.round(value).toLocaleString('en-US');
  return [
    ['모델로 가는 문의', '하루 1만 건의 75%', `${show(model)}건`],
    ['가장 바쁜 시간의 1분 평균', '한 시간에 15%, 고르게', `${minute.toFixed(2)}건`],
    ['그 1분의 토큰', `하나에 ${show(each)}토큰`, `${show(minute * each)}토큰`],
    ['하루의 값', `하나에 ${won(ASK, { kept: 0.9, price: PRICE }).toFixed(1)}원`, `${show(model * won(ASK, { kept: 0.9 }))}원`],
  ];
}
