// 협력사의 답이 문서와 다를 때, 믿고 쓴 코드와 확인한 코드가 어디서 무엇을 보이는지 견준다.
import { compile, filesOf } from '../code-common/ts.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/08-runtime-types');
const source = (title) => filesOf(book.codeOf(title));
const USE = `
export const totalOf = (p: Product, count: number) => p.price * count + 3000;
export const labelOf = (p: Product) => p.name.toUpperCase() + ' ' + (p.tags[0] ?? '');`;
async function load(title, name) {
  const files = source(title);
  const built = compile({ [`${name}.ts`]: files[`${name}.ts`] + USE });
  if (built.errors.length) throw new Error(built.errors.join('\n'));
  const module = await built.load(`${name}.js`);
  built.clean();
  return module;
}
const trust = await load('믿고 쓰는 코드', 'trust').catch(() => ({}));
const checked = await load('받을 때 확인하는 코드', 'check').catch(() => ({}));
export { checked, trust };

export const GOOD = { id: 'p1', name: 'bag', price: 10000, tags: ['new'] };
const without = (key) => Object.fromEntries(Object.entries(GOOD).filter(([k]) => k !== key));
export const ANSWERS = [
  ['문서대로', GOOD], ['가격이 글자로 옴', { ...GOOD, price: '10000' }], ['가격이 없음', without('price')],
  ['이름이 null', { ...GOOD, name: null }], ['모르는 칸이 더 있음', { ...GOOD, color: 'red' }],
];
const attempt = (work) => { try { return work(); } catch (error) { return error; } };
export const T1 = () => ANSWERS.map(([label, body]) => {
  const text = JSON.stringify(body);
  const old = attempt(() => { const p = trust.read(text); const total = trust.totalOf(p, 2); trust.labelOf(p); return total; });
  const now = attempt(() => { const p = checked.read(text); checked.labelOf(p); return checked.totalOf(p, 2); });
  return [label, old instanceof Error ? '나중에 멈춤' : `${old}원`, now instanceof Error ? now.message : `${now}원`];
});

const SLIPS = [
  ['없을 수 있는 칸을 그냥 읽음', 'export const a = (o: { memo?: string }) => o.memo.length;'],
  ['빈 목록의 첫째를 읽음', 'export const b = (list: string[]) => list[0].length;'],
  ['없음 대신 undefined를 넣음', 'export const c: { memo?: string } = { memo: undefined };'],
  ['JSON을 그대로 믿음', "export const d: { price: number } = JSON.parse('{}');"],
];
const MORE = { noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true };
export const T2 = () => SLIPS.map(([label, code]) => [label, ...[{}, MORE].map((options) => {
  const built = compile({ 'a.ts': code }, options); built.clean();
  return built.errors.length ? '찾음' : '못 찾음';
})]);
