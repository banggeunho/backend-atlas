import { setTimeout as sleep } from 'node:timers/promises';

const SHOP = 'http://shop:3000';
const SECONDS = 10;
const PER_SECOND = 50;

const waitReady = async () => {
  for (let i = 0; i < 50; i += 1) {
    const ok = await fetch(`${SHOP}/cart`).then((r) => r.ok, () => false);
    if (ok) return;
    await sleep(100);
  }
  throw new Error('상품 서버가 준비되지 않음');
};

const receive = async (path) => {
  const res = await fetch(SHOP + path);
  return { ok: res.ok, status: res.status, body: await res.text() };
};

const send = async (path) => {
  const started = performance.now();
  const result = await receive(path).catch(() => ({ ok: false, fetchFailed: true }));
  return { ...result, ms: performance.now() - started };
};

const percentile = (sorted, p) => Math.round(sorted[Math.ceil(sorted.length * p) - 1]);

const countOf = (results, test) => results.filter(test).length;

const summary = (name, results) => {
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  return [
    name, results.length, percentile(ms, 0.5), percentile(ms, 0.99),
    countOf(results, (r) => r.ok && r.ms <= 1000),
    countOf(results, (r) => !r.ok && !r.fetchFailed),
    countOf(results, (r) => r.fetchFailed),
  ].join('\t');
};

const failures = (name, results) =>
  [name, ...['timeout', 'network', 'http'].map((kind) => countOf(results, (r) => r.ok && r.body === kind))].join('\t');

await waitReady();
const setting = await (await fetch(`${SHOP}/config`)).text();

const product = [];
const cart = [];
const started = performance.now();
for (let i = 0; i < SECONDS * PER_SECOND; i += 1) {
  await sleep(Math.max(0, started + (i * 1000) / PER_SECOND - performance.now()));
  product.push(send('/product'));
  cart.push(send('/cart'));
}

const [products, carts] = await Promise.all([Promise.all(product), Promise.all(cart)]);
console.log(`${setting}\t건수\tp50(ms)\tp99(ms)\t1초 안\tHTTP 오류\t요청 실패`);
console.log(summary('상품 화면', products));
console.log(summary('장바구니', carts));
console.log('\n추천을 못 받은 원인\t타임아웃\t연결 실패\tHTTP 오류');
console.log(failures('상품 화면', products));
