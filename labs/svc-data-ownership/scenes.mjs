// 주문의 테이블을 바꾸는 다섯 가지와, 정산이 그것을 읽는 세 가지 길.
export const SETUP = `
CREATE TABLE orders (id bigint PRIMARY KEY, status text NOT NULL, amount bigint NOT NULL, refunded bigint NOT NULL DEFAULT 0, paid_at timestamptz);
INSERT INTO orders VALUES (1, 'paid', 10000, 0, '2026-11-02'), (2, 'paid', 20000, 0, '2026-11-09'),
  (3, 'paid', 30000, 0, '2026-11-20'), (4, 'canceled', 40000, 40000, '2026-11-21');
CREATE SCHEMA settlement;
CREATE TABLE settlement.lines (order_id bigint PRIMARY KEY, amount bigint NOT NULL);`;
export const DIRECT = "SELECT sum(amount)::int AS total FROM ordering.orders WHERE status = 'paid'";
export const DOOR = 'SELECT sum(amount)::int AS total FROM ordering.paid_orders';
const view = (columns, rest) => `CREATE OR REPLACE VIEW ordering.paid_orders AS SELECT id, ${columns}, paid_at FROM ordering.orders ${rest}`;
// [바꾼 것, 바꾸는 문장들, 문도 함께 고칠 때의 문장들, 맞는 합계]
export const CHANGES = [
  ['칸의 이름을 바꿈', ['ALTER TABLE ordering.orders RENAME amount TO total_amount'],
    ['ALTER TABLE ordering.orders RENAME amount TO total_amount'], 60000],
  ['금액의 단위를 100배로', ['UPDATE ordering.orders SET amount = amount * 100'],
    ['UPDATE ordering.orders SET amount = amount * 100', view('amount / 100 AS amount', "WHERE status = 'paid'")], 60000],
  ['‘일부 환불’ 상태를 더함', ["UPDATE ordering.orders SET status = 'part_refunded', refunded = 10000 WHERE id = 3"],
    ["UPDATE ordering.orders SET status = 'part_refunded', refunded = 10000 WHERE id = 3", view('amount - refunded AS amount', "WHERE status IN ('paid', 'part_refunded')")], 50000],
  ['금액을 다른 테이블로 옮김', ['CREATE TABLE ordering.payments AS SELECT id AS order_id, amount FROM ordering.orders', 'ALTER TABLE ordering.orders DROP amount'],
    ['CREATE TABLE ordering.payments AS SELECT id AS order_id, amount FROM ordering.orders',
      view('payments.amount', "JOIN ordering.payments ON order_id = id WHERE status = 'paid'"), 'ALTER TABLE ordering.orders DROP amount'], 60000],
];
export const TRIES = [
  ['문으로 읽음', 'SELECT count(*) FROM ordering.paid_orders'],
  ['문과 자기 테이블을 조인', 'SELECT count(*) FROM settlement.lines JOIN ordering.paid_orders ON id = order_id'],
  ['주문 테이블을 읽음', 'SELECT count(*) FROM ordering.orders'],
  ['주문의 상태를 고침', "UPDATE ordering.orders SET status = 'closed' WHERE id = 1"],
  ['주문을 가리키는 외래 키를 걺', 'ALTER TABLE settlement.lines ADD FOREIGN KEY (order_id) REFERENCES ordering.orders'],
];
