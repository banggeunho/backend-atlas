// 14장 원고의 길에서 일을 하나씩 빼고 같은 문의 40건을 보낸다. 모델은 가짜다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { QUESTIONS } from '../llm-common/questions.mjs';
import { parts } from '../llm-design-practice/scenes.mjs';

const { reply } = await openChapter('llm/14-design-practice').evaluate('문의 하나가 지나는 길', {}, ['reply']);
const kim = { id: 'kim' };
const TALK = { id: 'talk#9', text: '[상담] 이OO님께 30,000원을 환불했습니다.' };
const RULE = { id: 'help#1', text: '[신발 반품] 받은 날부터 7일 안에 신청할 수 있습니다.' };
const right = { text: '7일 안에 됩니다.', quotes: [{ id: 'help#1', text: '받은 날부터 7일 안에' }], cost: 100 };
const madeUp = { text: '30일 안에 됩니다.', quotes: [{ id: 'help#1', text: '받은 날부터 30일 안에' }], cost: 100 };

async function run({ without = {}, limit, answer = () => right }) {
  const system = parts({ limit });
  const seen = [];
  const write = async (text, docs) => { seen.push(docs); return answer(seen.length); };
  const answers = await Promise.allSettled(QUESTIONS.map(({ text }) => reply(kim, text, { ...system, write, ...without })));
  const out = answers.map((one) => one.value?.text ?? null);
  return {
    asked: seen.length,
    leaked: seen.filter((docs) => docs.some((one) => one.id === TALK.id)).length,
    spent: seen.length * right.cost,
    wrong: out.filter((text) => text?.startsWith('30일')).length,
    errors: out.filter((text) => text === null).length,
  };
}
const pair = async (setting, without, key, unit) => {
  const [kept, gone] = [await run(setting), await run({ ...setting, without })];
  return [kept, gone].map((one) => `${one[key].toLocaleString('en-US')}${unit}`);
};

// 표 1. 뺀 일마다, 다 있을 때와 뺐을 때.
export async function T1() {
  const everyThird = (n) => (n % 3 === 0 ? madeUp : right);
  const down = () => { throw new Error('멈춤'); };
  return [
    ['나누기', '모델로 간 문의', ...await pair({}, { route: () => ({ to: '모델' }) }, 'asked', '건')],
    ['자료 고르기', '남의 상담을 함께 보낸 문의', ...await pair({}, { find: async () => [TALK, RULE] }, 'leaked', '건')],
    ['예산', '2,000원만 쓰기로 한 날 쓴 돈', ...await pair({ limit: 2000 }, { day: { hold: () => true, settle: () => {} } }, 'spent', '원')],
    ['답 확인', '원문에 없는 구절을 인용했는데 나간 답', ...await pair({ answer: everyThird }, { grounded: () => true }, 'wrong', '건')],
    ['대신할 답', '모델이 바로 오류를 낸 날 답을 못 준 문의', ...await pair({ answer: down }, { receive: async () => { throw new Error('준비한 것 없음'); } }, 'errors', '건')],
  ];
}
