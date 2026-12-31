// 한 서버 안의 모듈 넷에 경계를 넘는 코드를 심고, 원고의 두 검사가 찾는지 본다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/02-modules');
const of = (title, scope, names) => book.evaluate(title, scope, names).catch(() => ({}));
export const { crossings } = await of('문으로만 드나드는지 보기', {}, ['crossings']);
export const { borrowed } = await of('남의 테이블을 읽는지 보기', {}, ['borrowed']);

export const GOOD = {
  'order/index.js': "export { placeOrder } from './place.js';",
  'order/place.js': "import { reserve } from '../stock/index.js';\nimport { save } from './store.js';",
  'order/store.js': 'const sql = `INSERT INTO orders (id) VALUES ($1)`;',
  'stock/index.js': "export { reserve } from './reserve.js';",
  'stock/reserve.js': 'const sql = `UPDATE stock SET left_count = left_count - 1`;',
  'settlement/index.js': "export { close } from './close.js';",
  'settlement/close.js': "import { paidOrders } from '../order/index.js';\nconst sql = `INSERT INTO settlements (id) VALUES ($1)`;",
};
const plus = (path, line) => ({ ...GOOD, [path]: `${GOOD[path]}\n${line}` });
export const BROKEN = [
  ['안쪽 파일을 바로 부름', plus('settlement/close.js', "import { save } from '../order/store.js';")],
  ['허락하지 않은 쪽을 부름', plus('stock/reserve.js', "import { placeOrder } from '../order/index.js';")],
  ['남의 테이블을 조인', plus('settlement/close.js', 'const more = `SELECT * FROM settlements JOIN orders USING (id)`;')],
  ['남의 테이블을 고침', plus('settlement/close.js', "const fix = `UPDATE orders SET status = 'closed'`;")],
  ['테이블 이름을 이어 붙임', plus('settlement/close.js', "const name = 'ord' + 'ers'; const all = `SELECT * FROM ${name}`;")],
  ['문이 안쪽을 다 내보냄', plus('order/index.js', "export * from './store.js';")],
];
const found = (list) => (list.length > 0 ? '찾음' : '지나침');
export const T1 = () => BROKEN.map(([name, files]) => [name, found(crossings(files)), found(borrowed(files))]);
