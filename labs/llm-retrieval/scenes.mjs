import { ASKS, MANUAL } from '../llm-common/manual.mjs';
import { tokens } from '../llm-common/tokens.mjs';

const fixed = (size, step = size) => {
  const all = [...MANUAL];
  return Array.from({ length: Math.ceil(all.length / step) }, (_, i) => all.slice(i * step, i * step + size).join(''));
};
const articles = MANUAL.split(/^# /m).filter(Boolean).map((part) => { const [title, body] = part.split('\n'); return { title, body }; });
const sentences = articles.flatMap(({ title, body }) => body.split(/(?<=다\.|요\.) /).map((text) => ({ title, text })));

export const CUTS = {
  '80자마다': fixed(80),
  '80자마다, 40자 겹침': fixed(80, 40),
  '문장마다': sentences.map(({ text }) => text),
  '문장마다, 제목을 붙임': sentences.map(({ title, text }) => `[${title}] ${text}`),
  '제목 아래를 통째로': articles.map(({ title, body }) => `[${title}] ${body}`),
};

const grams = (text) => {
  const clean = text.replace(/[^가-힣0-9]/g, ' ');
  return clean.split(/ +/).flatMap((word) => (word.length < 2 ? [] : Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))));
};

// 두 글자씩 겹쳐 자른 조각으로 BM25 점수를 매긴다.
export function search(pieces, ask, top) {
  const bags = pieces.map(grams);
  const usual = bags.reduce((sum, bag) => sum + bag.length, 0) / bags.length;
  const score = (bag) => [...new Set(grams(ask))].reduce((sum, gram) => {
    const count = bag.filter((one) => one === gram).length;
    if (!count) return sum;
    const having = bags.filter((one) => one.includes(gram)).length;
    const rare = Math.log(1 + (bags.length - having + 0.5) / (having + 0.5));
    return sum + (rare * count * 2.2) / (count + 1.2 * (0.25 + (0.75 * bag.length) / usual));
  }, 0);
  return pieces.map((text, i) => ({ text, score: score(bags[i]) }))
    .filter((one) => one.score > 0).sort((a, b) => b.score - a.score).slice(0, top);
}

// 답이 든 문장이 온전히 있고, 무엇에 대한 말인지도 같은 조각에 있어야 쓸 수 있다.
const useful = (text, { title, answer }) => text.includes(answer) && text.includes(title);

export function measure(name, top) {
  const got = ASKS.map((one) => ({ one, found: search(CUTS[name], one.ask, top) }));
  const right = got.filter(({ one, found }) => found.some(({ text }) => useful(text, one))).length;
  const bare = got.filter(({ one, found }) => found.some(({ text }) => text.includes(one.answer))).length;
  const sent = got.reduce((sum, { found }) => sum + tokens(found.map(({ text }) => text).join('\n')), 0) / ASKS.length;
  return { right, bare, sent: Math.round(sent) };
}

// 표 1. 자르는 방법마다 위 세 조각으로 답할 수 있는 질문.
export function T1() {
  return Object.keys(CUTS).map((name) => { const { bare, right, sent } = measure(name, 3); return [name, `${bare}개`, `${right}개`, `${sent}개`]; });
}

// 표 2. 제목 아래를 통째로 자르고, 넣는 조각의 수를 바꾼다.
export function T2() {
  return [1, 2, 3, 6].map((top) => { const { right, sent } = measure('제목 아래를 통째로', top); return [`${top}개`, `${right}개`, `${sent}개`]; });
}
