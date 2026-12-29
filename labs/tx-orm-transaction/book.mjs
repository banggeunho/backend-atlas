// 원고의 코드 조각을 꺼내 그대로 실행할 수 있게 만든다.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/11-orm-transaction.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((section) => section.blocks);

export const bookText = JSON.stringify(chapter);
export const factOf = (label) => chapter.situation.facts.find((fact) => fact.label === label).value;
export const answerOf = () => chapter.predict.options.find((option) => option.correct).text;
export const codeOf = (title) => {
  const found = blocks.find((block) => block.code?.title === title);
  if (!found) throw new Error(`원고에 없는 코드: ${title}`);
  return found.code.source;
};
export const experimentRows = (index) =>
  blocks.filter((block) => block.experiment)[index].experiment.output.split('\n').map((line) => line.split('\t'));

// Node.js는 데코레이터를 실행하지 못한다. 의존성은 시험이 직접 넣으므로 데코레이터만 뺀다.
const withoutDecorators = (source) => source.replace(/^\s*@\w+\([^)]*\)\n/gm, '').replace(/^export /gm, '');
const compile = (source) => stripTypeScriptTypes(withoutDecorators(source), { mode: 'transform' });
const evaluate = (source, names, scope) =>
  new Function(...Object.keys(scope), `${compile(source)}\nreturn { ${names.join(', ')} };`)(...Object.values(scope));

// "// 이름" 줄로 나눈 조각.
const partsOf = (source) => Object.fromEntries(source.split(/^\/\/ /m).filter(Boolean).map((part) => {
  const [name, ...lines] = part.split('\n');
  return [name.trim(), lines.join('\n')];
}));
const serviceClass = (name, body, fields = '') => `class ${name} { constructor(${fields}) {}\n${body}\n}`;
const orderClass = (body) => serviceClass('OrderService', `place(order: Order, item: Item, code: string) {
  return this.db.transaction(async (manager) => {\n${body}\n});\n}`, 'private db: any, private stock: any, private coupons: any');

const CALLBACK = 'OrderService의 콜백 안';

export const injectedServices = (scope) =>
  evaluate(codeOf('문제가 된 두 서비스 (NestJS)'), ['StockService', 'OrderService'], scope);

// 이력은 주입받은 Repository에 남겨 둔 채 재고만 고친 코드(확인 문제).
const forgetLog = (body) => `${body.replace('async take(', 'async takeStock(')}
  async take(manager: EntityManager, item: Item) {
    await this.takeStock(manager, item);
    await this.stocks.manager.insert(StockLog, { productId: item.productId, change: -item.quantity });
  }`;
export const passedServices = (scope, { logOutside = false } = {}) => {
  const parts = partsOf(codeOf('manager를 받아서 쓰기'));
  if (logOutside) parts.StockService = forgetLog(parts.StockService);
  return evaluate(`${serviceClass('StockService', parts.StockService, 'private stocks: any')}\n${orderClass(parts[CALLBACK])}`, ['StockService', 'OrderService'], scope);
};

const oneByOne = (body) => body.replace(/await Promise\.all\(\[([\s\S]*?)\]\);/, (_, calls) =>
  calls.trim().split(/,\n/).map((call) => `await ${call.trim().replace(/,$/, '')};`).join('\n'));
const reverse = (body) => body.replace(/( +this\.coupons.*\n)( +this\.stock.*\n)/, '$2$1');
// 차감할 때 조건과 줄 수를 확인하지 않던 예전 코드.
const withoutCheck = (body) => {
  const changed = body.replace(/const \{ affected \} = await m[\s\S]*?throw new Error\('재고 부족'\);/, "await m.decrement(Stock, { productId }, 'quantity', quantity);");
  if (changed === body) throw new Error('원고의 차감 코드에 확인이 없음');
  return changed;
};
export const parallelServices = (scope, { sequential = false, reversed = false, unchecked = false } = {}) => {
  const parts = partsOf(codeOf('둘을 함께 보낸 코드'));
  if (unchecked) parts.StockService = withoutCheck(parts.StockService);
  const change = (sequential && oneByOne) || (reversed && reverse) || ((body) => body);
  const body = change(parts[CALLBACK]);
  return evaluate([serviceClass('StockService', parts.StockService), serviceClass('CouponService', parts.CouponService), orderClass(body)].join('\n'),
    ['StockService', 'CouponService', 'OrderService'], scope);
};

export const sqlLogger = (scope) =>
  evaluate(codeOf('SQL마다 요청과 연결 번호 남기기'), ['request', 'SqlLogger'], scope);

export const runnerCode = () =>
  evaluate(`const inRunner = async (db, work) => {\n${codeOf('QueryRunner를 직접 열 때')}\n};`, ['inRunner'], {}).inRunner;

// change로 시험의 한 부분을 빼서, 그 부분이 있어야 잡히는지 본다.
export const rollbackCheck = (scope, change = (source) => source) =>
  evaluate(`const check = async (db, orders, stock, coupons, negativeOrder, order, item) => {\n${change(codeOf('일부러 실패시키고 대조하기'))}\n};`, ['check'], scope).check;
