// 원고의 SQL로 만든 주문 서버. 번호와 키만 요청의 값으로 바꾼다.
import { confirmCode, expireCode, flowCode, saveCode, statements } from './book.mjs';

const [SAVE_KEY, SAVE_ORDER, SAVE_PAYMENT, TAKE_STOCK] = statements('주문을 저장하고 재고 예약하기');
const [START, CONFIRM, MARK_PAID, SAVE_JOB] = statements('결제 시작과 확정');
const [EXPIRE, RETURN_STOCK, CANCEL] = statements('기한이 지난 예약 풀기');
const [FIND] = statements('같은 키의 주문과 상태 찾기');
const ASK = FIND.replace(/WHERE r\.customer_id[\s\S]+$/, 'WHERE p.order_id = 900001');
const [LEAVE_CHECK] = statements('승인됐는데 확정이 0줄일 때');
export const SQL = { SAVE_KEY, SAVE_ORDER, TAKE_STOCK, START, CONFIRM, EXPIRE, RETURN_STOCK, CANCEL };

export const fill = (sql, { id, key = '', product = 7 }) =>
  sql.replaceAll('900001', String(id)).replaceAll('k-7f3a', key).replaceAll('product_id = 7', `product_id = ${product}`);

// RETURNING이 없는 문장은 바뀐 줄 수를 따로 받는다.
const countOf = (rows) => rows.changed ?? rows.length;
// 결제 상태의 우리말 이름과, 같은 키로 다시 온 요청에 주는 답.
export const NAMES = { pending: '결제 대기', requesting: '결제 요청 중', paid: '결제 완료', failed: '결제 실패', expired: '만료' };
export const ANSWERS = { pending: '처리 중', requesting: '처리 중', paid: '완료', failed: '결제 실패', expired: '만료' };

// transaction(work)은 work(run)을 한 트랜잭션으로 실행한다. run은 SQL을 보내고 바뀌거나 읽은 행을 돌려준다.
export const openShop = ({ transaction, payments, log = { error: () => {} }, reach = () => {} }) => {
  // 원고의 함수를 트랜잭션 하나로 실행한다. false를 돌려주면 롤백한다.
  const commitIf = (_, work) => work();
  const inBook = async (code, sqls, req) => {
    const undo = new Error('롤백');
    const send = (run) => Object.fromEntries(Object.entries(sqls).map(([name, sql]) => [name, async () => countOf(await run(fill(sql, req)))]));
    const once = async (run) => { if (!(await code({ commitIf, ...send(run) })())) throw undo; return true; };
    return transaction(once).catch((error) => { if (error === undo) return false; throw error; });
  };
  const reserve = async (req) => {
    const saved = await inBook(saveCode, { saveKey: SAVE_KEY, saveOrder: SAVE_ORDER, savePayment: SAVE_PAYMENT, takeStock: TAKE_STOCK }, req);
    if (saved) return { id: req.id };
    const [found] = await transaction((run) => run(fill(FIND, req)));
    if (!found) throw new Error('품절');
    return { id: found.order_id };
  };
  const start = async (id) => {
    reach('시작 전');
    const changed = await transaction((run) => run(fill(START, { id })));
    reach('시작 뒤');
    return changed.length === 1;
  };
  const release = (sql, id) => inBook(expireCode, { markExpired: sql, returnStock: RETURN_STOCK, cancelOrder: CANCEL }, { id });
  const confirm = (id) => inBook(confirmCode, { markPaid: CONFIRM, markOrder: MARK_PAID, saveMail: SAVE_JOB, leaveCheck: LEAVE_CHECK }, { id });
  const REFUSE = CONFIRM.replace("state = 'paid'", "state = 'failed'");
  const ENDINGS = { 승인: confirm, 거절: (id) => release(REFUSE, id) };
  const finish = async (id, result) => {
    if (!ENDINGS[result]) throw new Error(`승인도 거절도 아닌 결과: ${result}`);
    return ENDINGS[result](id);
  };
  const stateOf = async (id) => (await transaction((run) => run(`SELECT state FROM payment WHERE order_id = ${id}`)))[0].state;
  // 확인할 작업이 남아 있으면 실패나 만료여도 처리 중이라고 답한다.
  const answer = async (id) => {
    const [{ state, checking }] = await transaction((run) => run(fill(ASK, { id })));
    return checking ? '처리 중' : ANSWERS[state];
  };
  const steps = { reserve, start, finish, answer, payments, log };
  // 직원이 결과를 모르는 결제를 실패로 정리한다. 먼저 끝난 결제는 건드리지 않는다.
  const settle = (id) => transaction(async (run) => {
    if ((await run(fill(REFUSE, { id }))).changed === 0) return false;
    for (const sql of [RETURN_STOCK, CANCEL, LEAVE_CHECK]) await run(fill(sql, { id }));
    return true;
  });
  return { ...steps, settle, stateOf, expire: (id) => release(EXPIRE, id), order: (req) => flowCode()(req, steps) };
};

// 연결 하나로 차례로 실행한다.
export const oneByOne = (conn) => async (work) => {
  await conn.rows('BEGIN');
  try {
    const result = await work(async (sql) => { const { rows, rowCount } = await conn.client.query(sql); return Object.assign(rows, { changed: rowCount }); });
    await conn.rows('COMMIT');
    return result;
  } catch (error) {
    await conn.rows('ROLLBACK');
    throw error;
  }
};
