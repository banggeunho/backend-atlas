// 원고의 SQL로 만든 주문 서버. 번호, 고객, 키, 수량만 요청의 값으로 바꾼다.
import { pg } from '../tx-common/session.mjs';
import { evaluate, statements } from './book.mjs';

const [SAVE_KEY, ADD_TOTAL] = statements('첫 트랜잭션: 요청과 한도');
const [SAVE_ORDER, SAVE_ITEM, SAVE_PAYMENT, SAVE_JOB, TAKE_STOCK] = statements('첫 트랜잭션: 주문과 재고');
const [EXPIRE, RETURN_TOTAL, CANCEL, RETURN_STOCK] = statements('기한이 지난 예약 풀기');
const [START, CONFIRM, MARK_PAID, SAVE_MAIL] = statements('결제 시작과 확정', 13);
const [LEAVE_CHECK] = statements('승인됐는데 확정이 0줄일 때', 13);
const [FIND] = statements('같은 키의 주문과 상태 찾기', 13);

// 거절은 원고의 설명대로 만료의 첫 문장만 바꾼다.
const swap = (sql, from, to) => {
  if (!sql.includes(from)) throw new Error(`바꿀 곳이 없음: ${from}`);
  return sql.replaceAll(from, to);
};
const REFUSE = [["state = 'pending'", "state = 'requesting'"], ["state = 'expired'", "state = 'failed'"], ['\n  AND expires_at < now()', '']]
  .reduce((sql, [from, to]) => swap(sql, from, to), EXPIRE);

const fillId = (sql, id) => swap(sql, '900001', String(id));
export const reserveSql = ({ id, customer, key, quantity }) => ({
  key: fillId(swap(swap(SAVE_KEY, '(42,', `(${customer},`), 'k-7f3a', key), id),
  total: swap(ADD_TOTAL, '(42, 7, 2)', `(${customer}, 7, ${quantity})`),
  order: fillId(swap(SAVE_ORDER, ' 42,', ` ${customer},`), id),
  item: fillId(swap(SAVE_ITEM, '7, 2,', `7, ${quantity},`), id),
  payment: fillId(SAVE_PAYMENT, id),
  job: fillId(SAVE_JOB, id),
  stock: swap(swap(TAKE_STOCK, 'quantity - 2', `quantity - ${quantity}`), '>= 2', `>= ${quantity}`),
});
export const startSql = (id) => fillId(START, id);
export const releaseSql = (id, first = EXPIRE) => [first, RETURN_TOTAL, CANCEL, RETURN_STOCK].map((sql) => fillId(sql, id));
const confirmSql = (id) => [CONFIRM, MARK_PAID, SAVE_MAIL].map((sql) => fillId(sql, id));
const findSql = (customer, key) => swap(swap(FIND, '= 42', `= ${customer}`), 'k-7f3a', key);

const OPEN = ['pending', 'requesting'];
const isOverLimit = (error) => error.code === '23514' && error.constraint === 'purchase_limit';

// flaw는 일부러 틀리게 만든 설계의 이름이다. WHERE로만 지키는 설계는 테이블에서 CHECK를 뺀다.
export const openShop = ({ transaction, payments, log = { error: () => {} }, flaw = null, reach = () => {}, begin = 'BEGIN' }) => {
  const find = async (req) => (await transaction((run) => run(findSql(req.customer, req.key))))[0];
  // 원고의 함수에 문장을 보내는 함수를 준다. false를 돌려주면 롤백한다.
  const inBook = (title, name, sqls, start) => {
    const undo = new Error('롤백');
    const commitIf = (_, work) => transaction(async (run) => { if (!(await work(run))) throw undo; return true; }, start)
      .catch((error) => { if (error === undo) return false; throw error; });
    let run;
    const send = Object.fromEntries(Object.entries(sqls).map(([key, sql]) => [key, async () => (sql ? (await run(sql)).changed : 1)]));
    return evaluate(title, name, { ...send, commitIf: (client, work) => commitIf(client, (now) => { run = now; return work(); }) })();
  };
  const save = (req) => {
    const { key, total, order, item, payment, job, stock } = reserveSql(req);
    return inBook('첫 트랜잭션: 줄 수를 보고 나누기', 'save',
      { saveKey: key, addTotal: total, saveOrder: order, saveItem: item, savePayment: payment, saveNotice: job, takeStock: stock }, begin);
  };
  const reserve = (req) => save(req).catch((error) => { if (isOverLimit(error)) return '한도 초과'; throw error; });
  const release = (id, first) => {
    const [state, total, cancel, stock] = releaseSql(id, first);
    const returnTotal = flaw === '풀 때 합계를 빠뜨림' ? null : total;
    return inBook('첫 문장이 1줄일 때만 풀기', 'expire', { markExpired: state, returnTotal, cancelOrder: cancel, returnStock: stock });
  };
  // 확정이 0줄이면 같은 트랜잭션에서 확인할 작업을 남긴다.
  const confirm = (id) => transaction(async (run) => {
    const [first, ...rest] = confirmSql(id);
    const changed = (await run(first)).length;
    for (const next of changed ? rest : [fillId(LEAVE_CHECK, id)]) await run(next);
  });
  // 승인과 거절만 값으로 온다. 예외면 결제됐는지 모르므로 상태를 그대로 둔다.
  const ask = (id) => payments.charge(id).catch((error) => { log.error({ orderId: id, code: error.code }); return '모름'; });
  const ENDINGS = { 승인: confirm, 거절: (id) => release(id, REFUSE), 모름: () => {} };
  const charge = async (id) => ENDINGS[await ask(id)](id);
  const order = async (req) => {
    const saved = await reserve(req);
    if (['한도 초과', '품절'].includes(saved)) return saved;
    // 같은 키로 찾은 주문도 결제 대기를 요청 중으로 바꾼 요청만 결제사를 부른다.
    const { order_id: id, state } = await find(req);
    const blindly = flaw === '결제를 다시 부름' && saved === '이미 있음' && OPEN.includes(state);
    reach('시작 전');
    if (blindly || (await transaction((run) => run(startSql(id)))).length) await charge(Number(id));
    // 확인할 작업이 남아 있으면 실패여도 처리 중이라고 답한다.
    const { state: last, checking } = await find(req);
    return checking ? '처리 중' : last;
  };
  return { order, reserve, confirm, expire: (id) => release(id), refuse: (id) => release(id, REFUSE) };
};

const inTransaction = async (client, work, begin) => {
  await client.query(begin);
  try {
    const result = await work(async (sql) => { const { rows, rowCount } = await client.query(sql); return Object.assign(rows, { changed: rowCount }); });
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
};
export const openPool = (max) => {
  const pool = new pg.Pool({ max });
  const transaction = async (work, begin = 'BEGIN') => {
    const client = await pool.connect();
    try { return await inTransaction(client, work, begin); } finally { client.release(); }
  };
  return { pool, transaction };
};
