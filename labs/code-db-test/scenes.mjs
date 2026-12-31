// 같은 저장소 약속을 메모리의 가짜와 진짜 PostgreSQL로 채우고, 심은 실수 넷을 찾는지 본다.
export const SCHEMA = `
CREATE TABLE customer (id bigint PRIMARY KEY, email text NOT NULL UNIQUE);
CREATE TABLE coupon_use (order_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, customer_id bigint NOT NULL REFERENCES customer, coupon text NOT NULL, amount bigint NOT NULL, UNIQUE (customer_id, coupon));
CREATE TABLE item (id bigint PRIMARY KEY, name text NOT NULL);
CREATE TABLE stock (item_id bigint PRIMARY KEY REFERENCES item, left_count int NOT NULL CHECK (left_count >= 0));
CREATE TABLE audit (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, note text NOT NULL);`;
export const TABLES = 'customer, coupon_use, item, stock, audit';

export const memoryRepo = () => {
  const rows = [];
  return {
    use: async (customer, coupon, amount) => { rows.push({ customer, coupon, amount }); },
    useTypo: async (customer, coupon, amount) => { rows.push({ customer, coupon, amount }); },
    total: async (customer) => rows.filter((one) => one.customer === customer).reduce((sum, { amount }) => sum + amount, 0),
  };
};
export const pgRepo = (query) => ({
  use: (customer, coupon, amount) => query('INSERT INTO coupon_use (customer_id, coupon, amount) VALUES ($1, $2, $3)', [customer, coupon, amount]),
  useTypo: (customer, coupon, amount) => query('INSERT INTO coupon_use (customer_id, coupon, amout) VALUES ($1, $2, $3)', [customer, coupon, amount]),
  total: async (customer) => (await query('SELECT sum(amount) AS total FROM coupon_use WHERE customer_id = $1', [customer]))[0].total,
});
// 저마다 맞는 코드라면 참이어야 하는 것. 거짓이거나 멈추면 실수를 찾은 것이다.
export const SLIPS = [
  ['열 이름의 오타', async (repo) => { await repo.useTypo(1, 'A', 1000); return true; }],
  ['같은 쿠폰을 두 번 저장함', async (repo) => { await repo.use(1, 'B', 1000); await repo.use(1, 'B', 1000); return true; }],
  ['없는 손님의 주문을 저장함', async (repo) => { await repo.use(99, 'C', 1000); return true; }],
  ['합계에 배송비를 더함', async (repo) => { await repo.use(2, 'D', 10000); return (await repo.total(2)) + 3000 === 13000; }],
];
export const found = async (repo, work) => { try { return (await work(repo)) ? '놓침' : '찾음'; } catch { return '찾음'; } };
