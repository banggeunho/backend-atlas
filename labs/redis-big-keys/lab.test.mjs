// 원고의 표, 그림, 문장을 두 제품에서 잰 결과와 견준다.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { openChapter } from '../redis-common/manuscript.mjs';
import { measure } from './measure.mjs';

const MB = 1e6;
const SLOW = 10_000;
const book = openChapter('redis/07-big-keys');
const { chapter } = book;
const blocks = chapter.sections.flatMap((section) => section.blocks);
const experiments = blocks.flatMap(({ experiment }) => experiment ?? []);
const manuscript = JSON.stringify(chapter);
const says = (...sentences) => sentences.forEach((sentence) => {
  const at = manuscript.indexOf(sentence);
  assert.ok(at >= 0, `원고에 없음: ${sentence}`);
  assert.ok(!/^\d/.test(sentence) || !/[\d.,]/.test(manuscript[at - 1]), `앞에 다른 숫자가 있음: ${sentence}`);
});
const cellsOf = (rows) => rows.map(({ label, cells }) => [label, ...cells.map((cell) => cell.text ?? cell)]);
const statesOf = (answers) => Object.fromEntries(book.figureOf(answers).states.map(({ label, rows }) => [label, cellsOf(rows)]));
const tableOf = (index) => experiments[index].output.split('\n').map((line) => line.split('\t'));
const sizeOf = (bytes) => (bytes >= MB ? `${Math.round(bytes / MB)}MB` : bytes >= 1_000 ? `${Math.round(bytes / 1_000)}KB` : `${bytes}바이트`);
const amountOf = (text) => Number(text.match(/[\d.]+/)[0]) * (text.endsWith('MB') ? MB : text.endsWith('KB') ? 1_000 : 1);
const near = (actual, text, what) => assert.ok(Math.abs(actual - amountOf(text)) <= amountOf(text) * 0.03, `${what}: 잰 값 ${actual}, 원고 ${text}`);

let [valkey, redis] = [];
let both = [];
before(async () => {
  ({ valkey, redis } = await measure());
  both = [valkey, redis];
  both.forEach(({ killed }) => assert.deepEqual(killed, []));
  console.log('서버의 최대 메모리(MiB)', both.map(({ peak }) => peak).join(', '));
});

test('상황: 필드 80만 개, 60바이트 값, 응답의 크기', () => {
  const [key, fields, shown, reply] = chapter.situation.facts.map(({ label, value }) => [label, value]);
  assert.deepEqual([key, fields, shown], [['문제의 키', 'products:seller7'], ['해시의 필드', '80만 개'], ['화면에 보이는 상품', '50개']]);
  both.forEach(({ load, all }) => {
    assert.deepEqual([load.fields, load.value], [800_000, 60]);
    assert.deepEqual(reply, ['HGETALL의 응답', sizeOf(all.bytes)]);
  });
  says(`응답 ${sizeOf(valkey.all.bytes)}가 네트워크로 나갑니다`, '60바이트 상품 80만 개');
});

test('그림: 필드가 늘면 네 가지 일의 응답이 커지는 정도', () => {
  both.forEach((product) => {
    const rows = (one, count, all, dump) => [['필드 하나 읽기', '1개', sizeOf(one.bytes)], ['전체 읽기', count, sizeOf(all.bytes)], ['지우기', count, `${product.unlink.bytes}바이트`], ['옮기기', count, sizeOf(dump.bytes)]];
    assert.deepEqual(statesOf('필드가 늘면 네 가지 일은 얼마나 커질까?'), {
      '필드 50개': rows(product.small.get, '50개', product.small.all, product.small.dump),
      '필드 80만 개': rows(product.get, '80만 개', product.all, product.dump),
    });
  });
});

test('실험: 응답의 크기와 느린 명령 기록', () => {
  const mark = ({ usec }) => usec > SLOW;
  const word = (slow) => (slow ? '예' : '아니오');
  const shared = (label, pick, suffix = '') => {
    const [a, b] = both.map(pick);
    assert.equal(mark(a), mark(b), label);
    return [label, sizeOf(a.bytes), mark(a) ? `${suffix}예` : '아니오'];
  };
  assert.deepEqual(tableOf(0), [['명령', '응답 크기', '10ms를 넘었나'],
    shared('HGET 하나', ({ get }) => get), shared('HMGET 50개', ({ some }) => some), shared('HGETALL 전체', ({ all }) => all, '두 제품 모두 '),
    ['DEL, Redis', sizeOf(redis.unlink.bytes), word(mark(redis.del))], ['DEL, Valkey', sizeOf(valkey.del.bytes), word(mark(valkey.del))],
    shared('UNLINK, 두 제품', ({ unlink }) => unlink)]);
  both.forEach(({ settings, dump, length }) => {
    assert.equal(settings['slowlog-log-slower-than'], String(SLOW));
    assert.ok(mark(dump) && !mark(length));
  });
});

test('전체 읽기와 Redis의 DEL은 그동안 온 GET을 모두 기다리게 하고, 기록에는 자기만 남는다', () => {
  [[valkey.behindAll, 'HGETALL'], [redis.behindAll, 'HGETALL'], [redis.del, 'DEL']].forEach(([{ during, slow }, name]) => assert.deepEqual([during, slow], [0, [name]]));
  const [, waiting] = manuscript.match(/캐시 서버에는 (\d+MB)가 응답 버퍼로/);
  both.forEach(({ behindAll }) => near(behindAll.waiting, waiting, '응답 버퍼'));
  assert.match(valkey.large, /HGETALL\s+products:seller7/);
});

test('UNLINK 바로 뒤에는 키가 없고 메모리는 남아 있다가, 뒤에서 비우면 준다', () => {
  both.forEach(({ unlinked: { exists, before: start, right, later }, command }) => {
    assert.deepEqual([exists, right.pending], [0, 1]);
    assert.ok(right.used > start.used * 0.9 && later.used < start.used * 0.1);
    assert.equal(command.removed, '1');
    ['lazyfree_pending_objects', 'lazyfreed_objects'].forEach((name) => assert.ok(command.info.includes(name)));
  });
  const [, start, end] = manuscript.match(/실험에서는 (\d+MB)를 쓰다가, 뒤에서 비우기가 끝난 뒤 (\d+MB)로/);
  assert.deepEqual([start, end], [redis.unlinked.before.used, redis.unlinked.later.used].map(sizeOf));
});

test('그림: 값의 모양과 지우는 방법마다 메모리를 비우는 스레드', () => {
  const kinds = [['필드 50개', 'smallHash'], ['필드 512개', 'listpack512'], ['필드 10만 개', 'bigHash'], ['20MB 문자열', 'bigString']];
  const who = (freed) => (freed ? '다른 스레드' : '메인');
  const rows = (how) => kinds.map(([label, kind]) => [label, who(redis.lazy[kind][how]), who(valkey.lazy[kind][how])]);
  assert.deepEqual(statesOf('값과 명령을 바꾸면 메모리는 누가 비울까?'), { DEL: rows('del'), UNLINK: rows('unlink'), 만료: rows('expire') });
  assert.deepEqual(book.figureOf('값과 명령을 바꾸면 메모리는 누가 비울까?').columns, ['Redis 8.12', 'Valkey 9.2']);
  // 해시 테이블이 된 해시는 필드 64개까지 그 자리에서, 65개부터 뒤에서 비운다.
  both.forEach(({ lazy }) => assert.deepEqual([lazy.wide64.unlink, lazy.wide65.unlink], [0, 1]));
  says('**64를 넘을 때만** 넘깁니다', '`lazyfree-lazy-user-del`은 `DEL`을, `lazyfree-lazy-expire`는 만료를, `lazyfree-lazy-eviction`은 축출을');
  both.forEach(({ settings }, i) => ['user-del', 'expire', 'eviction'].forEach((name) => assert.equal(settings[`lazyfree-lazy-${name}`], ['yes', 'no'][i])));
});

test('찾기: 두 도구가 서로 다른 해시를 꼽는다', () => {
  const winner = (output) => output.match(/Biggest\s+hash found '?"([^"]+)"'? has (\d+)/).slice(1);
  both.forEach(({ split: { found: [byCount, byMemory] } }) => {
    assert.deepEqual(winner(byCount), ['products:seller3', '5000']);
    assert.equal(winner(byMemory)[0], 'product:42');
    assert.match(byCount, /hash[^\n]*"products:seller3"'? with 5000 fields/);
  });
  const rows = [['products:seller3', '5,000개', sizeOf(redis.split.mixture.seller3)], ['product:42', '4개', sizeOf(redis.split.mixture.product42)]];
  assert.deepEqual(statesOf('두 도구는 왜 서로 다른 키를 가장 크다고 할까?'), { '--bigkeys': rows, '--memkeys': rows });
  const marked = book.figureOf('두 도구는 왜 서로 다른 키를 가장 크다고 할까?').states.map(({ rows: [a, b] }) => [a, b].map(({ cells }) => cells.findIndex((cell) => cell.tone === 'warn')));
  assert.deepEqual(marked, [[0, -1], [-1, 1]]);
});

test('화면에 보일 50개만 읽는 코드는 그 쪽의 상품을 차례대로 돌려준다', () => {
  both.forEach(({ split: { page } }) => assert.deepEqual(page, { found: 50, same: true }));
});

test('실험: 읽어 둔 값을 쓰면 옛 가격과 지운 상품이 돌아온다', () => {
  both.forEach(({ split: { race } }) => {
    assert.deepEqual(tableOf(1), [['옮기는 방법', '옛 가격으로 돌아감', '지웠는데 되살아남'], ...Object.entries(race).map(([name, { stale, revived }]) => [name, `${stale}개`, `${revived}개`])]);
  });
  says('10개의 가격을 바꾸고 10개를 지웠습니다');
});

test('옮기는 내내 바꾸고 지워도 두 키가 같고, 느린 명령이 없고, 메모리는 늘었다 준다', () => {
  both.forEach(({ split: { whole: { same, slow, writes, page, key, encoding, both: most, before: start, after } } }) => {
    assert.deepEqual([same.wrong, same.misplaced, same.longest, slow], [0, 0, 50, []]);
    assert.equal(same.products, same.old);
    assert.ok(writes > 1_000 && most > start && after < start);
    assert.deepEqual([key, encoding, page.every((no) => Math.floor(no / 50) === 2)], ['products:seller7:2', 'listpack', true]);
  });
  const amounts = manuscript.match(/실험에서는 (\d+MB)에서 (\d+MB)까지 늘었다가, 옛 키를 지우자 (\d+MB)가/).slice(1);
  const { before: start, both: most, after } = redis.split.whole;
  [start, most, after].forEach((actual, i) => near(actual, amounts[i], '옮기는 동안의 메모리'));
  says('137번 상품은 `products:seller7:2`에');
});

test('그림: 단계의 순서. 옛 키에 쓰는 코드가 남은 채 지우면 작은 옛 키가 다시 생긴다', () => {
  both.forEach(({ split: { order } }) => assert.deepEqual(order, { fields: 1, moved: 1 }));
  both.forEach(({ split: { deploy } }) => assert.deepEqual(deploy, { kept: 1, cleared: 0 }));
  assert.deepEqual(cellsOf(book.figureOf('단계마다 어디에 쓰고 어디에서 읽을까?').rows), [['1. 함께 쓰기', '둘 다', '옛 키'], ['2. 옮기기', '둘 다', '옛 키'], ['3. 읽기 바꾸기', '둘 다', '새 키'], ['4. 새 키만 쓰기', '새 키', '새 키'], ['5. UNLINK', '새 키', '새 키']]);
});

test('이미 커진 순위는 나눠 자르면 기록에 남지 않는다. 한 번에 자르면 Valkey에서만 남는다', () => {
  both.forEach(({ split: { trim: { once, steps, together } } }, i) => {
    assert.equal(together, 100);
    assert.deepEqual([once.left, once.slow, once.freed, once.top], [100, [['ZREMRANGEBYRANK'], []][i], 0, 'product:499999']);
    assert.deepEqual([steps.left, steps.slow, steps.top], [100, [], once.top]);
  });
  says('판매 순위 50만 개를 100개로', '1,000개씩 나누자');
});
