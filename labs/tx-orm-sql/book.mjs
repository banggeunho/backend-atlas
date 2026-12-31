// 원고의 코드 조각과 표를 꺼내 그대로 실행하거나 대조할 수 있게 만든다.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/12-orm-sql.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((section) => section.blocks);

export const bookText = JSON.stringify(chapter);
export const answerOf = () => chapter.predict.options.find((option) => option.correct).text;
export const animationMarks = (state) => chapter.animation.states.find(({ id }) => id === state)
  .events.filter(({ type }) => type === 'mark').map(({ label }) => label);
export const codeOf = (title) => {
  const found = blocks.find((block) => block.code?.title === title);
  if (!found) throw new Error(`원고에 없는 코드: ${title}`);
  return found.code.source;
};
export const experimentRows = (index) =>
  blocks.filter((block) => block.experiment)[index].experiment.output.split('\n').map((line) => line.split('\t'));
export const figureRows = (question, state) => {
  const found = blocks.find((block) => block.figure?.answers === question);
  if (!found) throw new Error(`원고에 없는 그림: ${question}`);
  const { rows, states = [] } = found.figure.diagram;
  return (states.find(({ id }) => id === state)?.rows ?? rows).map(({ label, cells }) => [label, ...cells.map((cell) => cell.text ?? cell)]);
};

const evaluate = (source, name, scope = {}) => {
  const code = stripTypeScriptTypes(source.replace(/^export /gm, ''), { mode: 'transform' });
  return new Function(...Object.keys(scope), `${code}\nreturn ${name};`)(...Object.values(scope));
};

const DECORATOR = /@(\w+)\(([^)]*)\)\s+(export class )?(\w+)/g;
// Node.js는 데코레이터 문법을 실행하지 못한다. TypeScript의 experimentalDecorators처럼
// 필드의 데코레이터를 prototype에, 그다음 클래스의 데코레이터를 클래스에 함수로 부른다.
export const decoratedEntity = (typeorm) => {
  const source = codeOf('상품 엔티티');
  const found = [...source.matchAll(DECORATOR)].map(([, decorator, args, isClass, name]) =>
    ({ apply: typeorm[decorator](...new Function(`return [${args}];`)()), isClass, name }));
  const target = evaluate(source.replace(/^\s*@.*\n/gm, ''), 'Product');
  found.filter((d) => !d.isClass).forEach(({ apply, name }) => apply(target.prototype, name));
  found.filter((d) => d.isClass).forEach(({ apply }) => apply(target));
  return target;
};

export const formService = () => evaluate(codeOf('편집 화면의 저장 코드'), 'ProductService');
export const renameService = () =>
  evaluate(`class Service { constructor(private products: any) {}\n${codeOf('버전을 WHERE에 넣은 update()')}\n}`, 'Service');
export const LOCKED = '잠그고 견준 뒤 update()';
// change로 원고의 코드에 옵션 저장을 더하거나, 마지막 저장을 틀린 모양으로 바꿔 본다.
export const lockedService = (scope, change = (source) => source) =>
  evaluate(`class Service { constructor(private db: any) {}\n${change(codeOf(LOCKED))}\n}`, 'Service', scope);
export const replaceOnce = (source, from, to) => {
  const changed = source.replace(from, to);
  if (changed === source) throw new Error(`원고에 없는 조각: ${from}`);
  return changed;
};
export const takeOne = (scope) =>
  evaluate(`const take = async (manager, id) => {\n${codeOf('재고를 줄이는 조건부 UPDATE')}\n};`, 'take', scope);
export const nested = () =>
  evaluate(`const nested = async (db, check) => {\n${codeOf('안쪽에만 준 격리 수준')}\n};`, 'nested');
