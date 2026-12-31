// 원고의 명령, 코드, 그림, 결과 표를 읽어 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/04-data-types');
const experiments = book.chapter.sections.flatMap(({ blocks }) => blocks).flatMap(({ experiment }) => experiment ?? []);
const tableOf = (index) => experiments[index].output.split('\n').map((line) => line.split('\t'));
const manuscript = JSON.stringify(book.chapter);
const assertSays = (...phrases) => phrases.forEach((phrase) => assert.ok(manuscript.includes(phrase), `원고에 없음: ${phrase}`));
const cardOf = (term) => book.chapter.sections.flatMap(({ blocks }) => blocks).find(({ card }) => card?.term === term).card;
let lab;
const scene = (...args) => lab.run('redis-data-types/scenes.mjs', ...args);
// "명령  # 결과" 모양의 조각을 한 줄씩 실행해 적힌 결과와 견준다.
const runLines = (title) => book.codeOf(title).split('\n').filter((line) => line && !line.startsWith('#')).map((line) => {
  const [command, written] = line.split('#').map((part) => part.trim());
  return { command, written, answer: lab.cli(command.split(/\s+/)).replaceAll('\n', ' ') };
});
const assertLines = (title) => runLines(title).filter(({ written }) => written).forEach(({ command, written, answer }) => assert.equal(answer, written, command));
const listCart = (cart) => Object.entries(cart).map(([id, count]) => `${id}번 ${count}개`).join(', ');

before(async () => { lab = await startLab({ name: 'node-redis-data-types', product: process.env.LAB_PRODUCT }); });
after(() => {
  if (!lab) return;
  try {
    console.log('서버의 최대 메모리(MiB)', lab.memoryPeakMiB());
    assert.deepEqual(lab.oomKilled(), []);
  } finally {
    lab.stop();
  }
});

test('장바구니: 문자열은 하나가 사라지고, 해시는 다른 필드를 지킨다. 같은 필드는 HINCRBY여야 한다', async () => {
  const [string, hash, same] = [await scene('cartString'), await scene('cartHash'), await scene('sameField')];
  assert.deepEqual(tableOf(0), [
    ['저장 방법', '담은 상품', '남은 장바구니'],
    ['문자열 JSON', '7번과 9번', listCart(string)],
    ['해시, 필드마다 쓰기', '7번과 9번', listCart(hash)],
    ['해시, 읽은 수량으로 쓰기', '7번을 두 번', `7번 ${same.overwritten}개`],
    ['해시, HINCRBY', '7번을 두 번', `7번 ${same.counted}개`],
  ]);
  if (same.overwritten === '1') assertSays('앱이 읽고 계산해서 쓰면 해시에서도 하나가 사라집니다');
  const last = book.chapter.animation.states.find(({ id }) => id === 'string');
  assert.ok(last.captions.at(-1).includes(`${Object.keys(string).map((id) => `${id}번`).join('과 ')}만 남습니다`));
  assert.equal(last.events.at(-1).label, Object.keys(string).map((id) => `${id}번`).join(', '));
  const left = Object.keys(string).map((id) => `${id}번`).join('과 ');
  assert.deepEqual(book.chapter.situation.facts.map(({ value }) => value), ['JSON 문자열 하나', '1번 1개', '7번과 9번', left]);
});

test('원고의 장바구니 코드를 상황에서: 두 기기가 함께 담아도 셋이 모두 남는다', async () => {
  assert.deepEqual(await scene('cartTogether'), { 1: '1', 7: '1', 9: '1' });
  assertSays('1번, 7번, 9번이 모두 남았습니다');
});

test('원고의 장바구니 코드: 필드 하나만 늘고, 만료는 키에 걸린다', async () => {
  const { items, ttl, afterEdit } = await scene('cartCode');
  assert.deepEqual(items, { 7: '3' });
  assert.ok(ttl > 604_700 && ttl <= 604_800 && afterEdit > 0 && afterEdit <= 100);
});

test('함께 보내도 하나가 아니다: 도중에 끊기면 만료가 빠지고, 다음에 담을 때 다시 걸린다', async () => {
  const { lost, next } = await scene('cutBetween');
  assert.equal(lost, -1);
  assert.ok(next > 604_700);
  assertSays('`HINCRBY`만 실행되고 **만료가 빠질 수 있습니다.**');
  assert.deepEqual(await scene('minus'), { left: 0, fields: { 7: '0' } });
  assertSays('0이 된 필드가 저절로 지워지지는 않습니다');
});

test('늦게 도착한 조회: GT가 없으면 순서가 되돌아가고, 있으면 그대로다. 새 원소는 들어간다', async () => {
  const [, , option] = book.codeOf('다시 보기, 줄이기, 읽기').match(/^ZADD .*/m)[0].split(' ');
  const [plain, guarded] = [await scene('lateView'), await scene('lateView', option)];
  assert.deepEqual([plain, guarded], [['8', '5', '4', '3'], ['8', '3', '5', '4']]);
  assertSays('`GT`가 없으면 3번의 점수가 103으로 **되돌아가** 맨 뒤로 밀립니다');
});

test('쿠폰: 저장이 실패한 회원은 다시 눌러 받고, 겹쳐 눌러도 한 장이다', async () => {
  assert.deepEqual(await scene('couponRetry'), { first: false, recorded: 0, issuedAfterFailure: 0, second: '발급', third: '이미 받음', issued: 1 });
  assert.deepEqual(await scene('couponUnrecorded'), { first: '발급', missing: 0, logged: ['기록 실패'], second: '이미 받음', recorded: 1 });
  const [guarded, bare] = [await scene('couponTwice', 'unique'), await scene('couponTwice', 'none')];
  assert.deepEqual([guarded.answers.toSorted(), guarded.issued, guarded.crowd], [['발급', '이미 받음'], 1, 1]);
  assert.equal(bare.issued, 2);
  assertSays('쿠폰은 한 장만 나갑니다. 제약이 없다면 이 코드는 두 장을 줍니다');
});

test('버전을 나눈 배포 중 가격 변경: 자기 키만 지우면 상대가 옛 가격을 보고, 둘 다 지우면 같다', async () => {
  assert.deepEqual([await scene('changePrice', 'old', 'own'), await scene('changePrice', 'new', 'own')], [{ old: 11_000, new: 9_000 }, { old: 9_000, new: 11_000 }]);
  for (const owner of ['old', 'new']) assert.deepEqual(await scene('changePrice', owner, 'both'), { old: 11_000, new: 11_000 });
  assertSays('옛 코드가 자기 키만 지우면 새 코드는 만료될 때까지 옛 가격을 봅니다');
});

test('장바구니 옮기기: 도중에 담으면 사라지고, 담기를 막고 옮기면 모두 남는다', async () => {
  assert.deepEqual(await scene('moveRace'), { 1: '1' });
  assert.deepEqual(await scene('movePaused'), { refused: '거절', cart: { 1: '1', 7: '1', 9: '1' }, old: 0 });
  assert.deepEqual(await scene('moveKeepsExpiry'), [[true, true, 0], [true, false, 0]]);
});

test('최근 본 상품: 명령마다 그림의 순서와 점수가 같다', () => {
  lab.cli(['FLUSHALL']);
  const states = book.figureOf('명령마다 정렬 집합 안은 어떻게 바뀔까?').states;
  const written = states.map(({ rows }) => rows.map((row) => [row.label.match(/\d+/)[0], row.cells[0].text ?? row.cells[0]]));
  const inside = (...options) => {
    const flat = lab.cli(['ZRANGE', 'recent:user42', '0', '-1', ...options, 'WITHSCORES']).split('\n');
    return flat.flatMap((value, i) => (i % 2 ? [] : [[value, flat[i + 1]]]));
  };
  const [again, trim, expire, read] = book.codeOf('다시 보기, 줄이기, 읽기').split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(/\s+/));
  lab.cli(['ZADD', 'recent:user42', ...[1, 2, 3, 4, 5].flatMap((id) => [String(100 + id), String(id)])]);
  assert.deepEqual(written[0], inside());
  assert.equal(lab.cli(again), '0');
  assert.deepEqual(written[1], inside());
  const removed = lab.cli(trim);
  assert.ok(states[2].note.includes(`${removed}를 돌려줍니다`));
  assert.deepEqual(written[2], inside());
  assert.deepEqual([lab.cli(expire), Number(expire[2])], ['1', 30 * 24 * 3_600]);
  assert.deepEqual(lab.cli(read).split('\n'), written[3].map(([id]) => id));
  assert.deepEqual(written[3], inside('REV'));
  assert.deepEqual(states.map(({ label }) => label), ['다섯 개를 봄', '3번을 다시 봄', '3개만 남김', '최근 순으로 읽음']);
});

test('본문의 0 -21은 최근 20개를 남기고, 더 지울 것이 없으면 0이다', () => {
  assertSays('20개를 남긴다면 `0 -21`입니다', '지울 것이 없으면 0을 돌려주고');
  lab.cli(['DEL', 'recent:user42']);
  lab.cli(['ZADD', 'recent:user42', ...Array.from({ length: 25 }, (_, i) => [String(100 + i), String(i)]).flat()]);
  const trim = () => lab.cli(['ZREMRANGEBYRANK', 'recent:user42', '0', '-21']);
  assert.deepEqual([trim(), trim(), lab.cli(['ZCARD', 'recent:user42']), lab.cli(['ZRANGE', 'recent:user42', '0', '0'])], ['5', '0', '20', '5']);
});

test('점수가 같으면 넣은 순서와 상관없이 사전순이고, 거꾸로 읽으면 뒤집힌다', async () => {
  const { a, b, reversed } = await scene('ties');
  assert.deepEqual([a, b, reversed], [a.toSorted(), a, a.toReversed()]);
  assertSays('점수가 같으면 원소 이름의 **사전순**입니다', `\`${a[0]}\`이 \`${a[1]}\`보다 앞입니다`);
  const { columns, rows } = cardOf('점수가 같은 원소의 순서').figure.diagram;
  assert.deepEqual([columns, rows.map(({ label, cells }) => [label, ...cells])], [['그대로 읽기', '거꾸로 읽기'], [['9번 먼저 넣음', '10, 9', '9, 10'], ['10번 먼저 넣음', '10, 9', '9, 10']]]);
});

test('쿠폰을 받은 사람: 적힌 응답과 같다', () => {
  lab.cli(['FLUSHALL']);
  assertLines('쿠폰을 받은 사람 기록하기');
});

test('배포 중에 두 코드가 번갈아 읽으면: 믿으면 틀리고, 확인하면 미스가 되풀이되고, 버전을 나누면 두 번이다', async () => {
  const results = [];
  for (const policy of ['trust', 'check', 'version']) results.push(await scene('deploy', policy));
  assertSays(`믿고 읽으면 ${results[0].by.join(', ')}의 응답이 모두 틀렸습니다`);
  const labels = ['모양을 믿음', '모양이 다르면 미스', '키에 버전을 넣음'];
  assert.deepEqual(tableOf(1), [['읽는 방법', '틀린 응답', 'DB 조회'], ...results.map(({ wrong, reads }, i) => [labels[i], `${wrong} / 8`, `${reads}번`])]);
});

test('원고의 읽는 코드: 빈 값, 깨진 값, 옛 모양은 null이고 모르는 필드는 견딘다', async () => {
  const { oldReadsNew, newReadsOld, key, read } = await scene('readers');
  assert.deepEqual([oldReadsNew, newReadsOld, key], ['NaN', 'NaN', 'product:v2:42']);
  assert.deepEqual(read, [null, null, null, null, null, { price: { amount: 10_000, currency: 'KRW' }, color: 'red' }]);
});

test('같은 키에 다른 자료형의 명령을 쓰면 WRONGTYPE이다', async () => {
  const { message, type, kept, overwrite, after: changed } = await scene('wrongType');
  assert.match(message, /^WRONGTYPE/);
  assert.deepEqual([type, kept, overwrite, changed], ['string', '{}', 'OK', 'string']);
  assertSays('`WRONGTYPE` 오류가 납니다. 값은 바뀌지 않습니다', '`SET`을 보내면 오류 없이 통째로 덮어씁니다');
});

test('필드 만료: 정한 필드에만 걸린다', async () => {
  const { answer, left, key } = await scene('fieldTtl');
  assert.deepEqual([answer, left[1], key], [[1], -1, -1]);
  assert.ok(left[0] > 50);
});

test('비트맵: 100만 명의 자리는 125KB다', () => {
  lab.cli(['SETBIT', 'bits', '999999', '1']);
  assertSays(`100만 명이 ${Number(lab.cli(['STRLEN', 'bits'])) / 1000}KB쯤입니다`);
});

test('없는 키의 개수는 0이고 TYPE은 none이다', () => {
  lab.cli(['FLUSHALL']);
  assert.deepEqual([['HLEN', 'cart:user42'], ['ZCARD', 'recent:user42'], ['SCARD', 'coupon:summer'], ['TYPE', 'cart:user42']].map((command) => lab.cli(command)), ['0', '0', '0', 'none']);
});
