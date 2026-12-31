// 원고의 두 실험표와 글에 적은 결과를 읽어 실제 서버와 견준다. LAB_PRODUCT=redis로 다른 제품에서도 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';
import { average, missesBySecond } from './misses.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const book = openChapter('redis/20-design-practice');
const text = JSON.stringify(book.chapter);
const says = (...phrases) => phrases.forEach((phrase) => assert.ok(text.includes(phrase), `원고에 없음: ${phrase}`));
const numberOf = (cell) => Number(cell.replace(/[^\d.]/g, ''));
const near = (seen, written, ratio, what) => assert.ok(Math.abs(seen - written) <= written * ratio, `${what}: 원고 ${written}, 잰 값 ${seen}`);
const inLab = async (options, ...args) => {
  const lab = await startLab({ name: 'node-redis-design-practice', product, ...options });
  try {
    const result = await lab.run('redis-design-practice/scenes.mjs', ...args);
    assert.deepEqual(lab.oomKilled(), []);
    return result;
  } finally {
    lab.stop();
  }
};

test('표: 값만 더한 어림보다 실제 메모리가 크다', async () => {
  const names = { 상품: '상품 상세 10만 개', 세션: '세션 100만 개', 장바구니: '장바구니 50만 개', 재고: '표시용 재고 10만 개', '요청 제한': '요청 제한 30만 개', 순위: '판매 순위 하나' };
  const rows = Object.fromEntries(book.experimentRows(0).map(([name, ...cells]) => [name, cells.map(numberOf)]));
  assert.deepEqual(Object.keys(rows).sort(), Object.values(names).sort());
  const { found, raw, real } = await inLab({ memory: 192 }, 'measure');
  console.log(product, JSON.stringify({ found, raw, real }));
  for (const [key, name] of Object.entries(names)) {
    const [guess, measured] = rows[name];
    near(found[key].raw / 1e6, guess, 0.05, `${name} 어림`);
    assert.ok(found[key].real > found[key].raw, name);
    if (product === 'valkey') near(found[key].real / 1e6, measured, 0.08, name);
  }
  says('422MB가 아니라 620MB쯤');
  near(raw / 1e6, 422, 0.01, '어림의 합');
  near(real / 1e6, 620, 0.08, '잰 값의 합');
});

test('표: 흩어진 조회에서는 만료 시간이 DB 조회 수를 정한다', () => {
  const load = { items: 100_000, perSecond: 10_000, random: Math.random };
  const seen = (ttl) => average(missesBySecond({ ...load, ttl, seconds: 60 }));
  const detail = seen(300);
  for (const [name, stock, details, total] of book.experimentRows(1)) {
    const mine = seen({ '5초': 5, '1분': 60, '5분': 300 }[name]);
    near(mine, numberOf(stock), 0.05, `${name} 재고`);
    near(detail, numberOf(details), 0.05, `${name} 상세`);
    near(mine + detail, numberOf(total), 0.05, `${name} 합`);
  }
  const [steady, kept] = [average(missesBySecond({ ...load, ttl: 50, spread: 10, seconds: 60 })), 40];
  near(steady + detail + kept, 1_900, 0.05, '고른 만료의 합');
  says('나머지는 로컬 캐시의 1초까지 더해 1분을 넘지 않게 50~59초로 둡니다', '1,900번쯤입니다');
  const empty = missesBySecond({ ...load, ttl: 50, spread: 10, filled: false, seconds: 120 });
  const again = Math.max(...empty.slice(30));
  console.log('빈 캐시의 재고: 첫 1초와 첫 만료 때의 가장 많은 초', empty[0], again);
  assert.ok(empty[0] > 9_000 && again > 3_000);
  says('첫 1초에 재고만 9,000번 넘게', '1분 안에 오는 첫 만료 때 다시 초당 3,000번을 넘었습니다');
});

test('코드: 용도마다 정한 만료에 무작위 시간을 더한다', async () => {
  const { POLICY, ttlOf } = await book.evaluate('용도마다의 결정을 한 곳에', {}, ['POLICY', 'ttlOf']);
  for (const [kind, { ttl, spread }] of Object.entries(POLICY)) {
    const all = Array.from({ length: 5_000 }, () => ttlOf(kind));
    assert.deepEqual([Math.min(...all), Math.max(...all), all.every(Number.isInteger)], [ttl, ttl + spread - 1, true], kind);
  }
});

test('한 서버에 모으면 세션이 지워지거나 새 로그인이 거절되고, 나누면 둘 다 없다', async () => {
  const options = { servers: 2, memory: 96, settings: { maxmemory: '32mb' } };
  const evicting = await inLab(options, 'fill', 'allkeys-lru', '1');
  assert.ok(evicting.left < evicting.sessions / 2 && evicting.login.ok, JSON.stringify(evicting));
  const refusing = await inLab(options, 'fill', 'noeviction', '1');
  assert.deepEqual([refusing.left, refusing.errors, refusing.login.ok, refusing.evicted], [refusing.sessions, ['OOM'], false, 0]);
  const apart = await inLab(options, 'fill', 'allkeys-lru', '2');
  assert.deepEqual([apart.left, apart.login.ok, apart.evicted > 0], [apart.sessions, true, true]);
  says('세션이 대부분 지워졌습니다', '넘친 상품도 새 로그인도 저장되지 않았습니다');
});
