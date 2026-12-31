// 원고의 SQL을 읽어 설계 전체를 실행하고, 표의 이름과 숫자를 견준다. LAB_IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { chapter, codeOf, experimentTable, figureOf, text } from './book.mjs';

let lab;
const scene = (name, ...args) => lab.run('tx-design-practice/scenes.mjs', name, ...args);
const makeTotals = () => { lab.sql('DROP TABLE IF EXISTS purchase_total'); lab.sql(codeOf('회원과 상품마다 합계 한 행', 3)); };
const plain = (cell) => cell.text ?? cell;

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-design-practice' });
  lab.sqlFile('pg-common/schema.sql', { tables: 'stock,orders,order_item' });
  lab.sqlFile('tx-design-practice/setup.sql');
  lab.sql(codeOf('작업 테이블', 8));
  lab.sql(codeOf('결제 상태를 담는 테이블', 13));
  lab.sql('CREATE TABLE customer_point (customer_id bigint PRIMARY KEY, amount integer NOT NULL); INSERT INTO customer_point VALUES (42, 0)');
  makeTotals();
});
after(() => {
  if (!lab) return;
  console.log('데이터 디렉터리(MiB)', lab.dataMiB());
  lab.stop();
});

const verdict = ({ stock, held, totals, different, over, twice }) =>
  [stock + held === 100 ? '맞음' : '어긋남', held === totals && different === 0 ? '맞음' : '어긋남', `${over}명`, `${twice}건`];

test('기본 설계: 섞어 보낸 요청의 결과가 원고의 표와 줄마다 같다', async () => {
  const seen = await scene('mixed');
  const [head, ...lines] = experimentTable(0);
  assert.deepEqual(head, ['보낸 것', '요청', '남음', '결제사 호출']);
  const rows = Object.fromEntries(lines.map(([label, ...cells]) => [label, cells]));
  assert.deepEqual(Object.fromEntries(Object.entries(seen.rows).map(([label, cells]) => [label, cells.slice(0, 3)])),
    rows);
  const said = (label) => seen.rows[label][3].toSorted();
  // 첫 요청이 결제를 시작하기 전에 조회하면 pending, 시작한 뒤면 requesting이다. 답은 둘 다 '처리 중'이다.
  const ANSWERS = { pending: '처리 중', requesting: '처리 중', paid: '완료' };
  assert.deepEqual(said('같은 키').map((state) => ANSWERS[state]).toSorted(), ['완료', '처리 중', '처리 중', '처리 중', '처리 중']);
  assert.deepEqual(said('첫 구매 1개씩, 다른 키'), ['paid', 'paid', '한도 초과', '한도 초과', '한도 초과']);
  assert.deepEqual([said('첫 구매 3개'), said('결제 거절'), said('결제사의 답이 없음')], [['한도 초과'], ['failed'], ['requesting']]);
  assert.equal(said('남은 55개에 1개씩').filter((s) => s === '품절').length, 20);
  assert.equal(seen.ordinary, 40);
  assert.deepEqual(seen.expired, [false, true, false], '결제 대기만 풀린다');
  assert.deepEqual(seen.audited, { stock: 0, held: 100, totals: 100, different: 0, over: 0, twice: 0, keyless: 0 });
  assert.deepEqual([seen.states, seen.resent], [['paid', 'failed', 'requesting', 'expired', 'requesting'], 0]);
  assert.deepEqual(seen.jobs, [{ kind: 'order-mail', n: seen.paid }, { kind: 'order-received', n: 102 }]);
  assert.equal(seen.paid, 98);
  assert.deepEqual(seen.rebuy, ['paid', 'paid'], '거절되거나 만료된 회원은 다시 살 수 있다');
  const kept = lines.reduce((sum, [, , left]) => sum + Number.parseInt(left, 10), 0);
  assert.match(text, new RegExp(`다른 회원 ${seen.ordinary}명이 1개씩`));
  assert.match(text, new RegExp(`앞의 ${seen.ordinary}건에 표의 \`남음\` ${kept}건을 더하면 ${kept + seen.ordinary}건`));
});

test('틀린 설계는 저마다 다른 칸에서만 드러난다', async () => {
  const [head, ...rows] = experimentTable(1);
  assert.deepEqual(head, ['설계', '재고', '합계', '한도 초과', '중복 호출']);
  assert.deepEqual(rows.map(([design]) => design), ['기본 설계', '결제를 다시 부름', 'WHERE로만 한도', '풀 때 합계를 빠뜨림']);
  for (const [design, ...expected] of rows) {
    makeTotals();
    const seen = await scene('mixed', ...(design === '기본 설계' ? [] : [design]));
    assert.deepEqual(verdict(seen.audited), expected, design);
    if (design === '풀 때 합계를 빠뜨림') assert.deepEqual(seen.rebuy, ['한도 초과', '한도 초과']);
    if (design === 'WHERE로만 한도') assert.equal(seen.rows['첫 구매 3개'][1], '1건');
  }
  makeTotals();
});

test('결제 호출이 시간 제한에 걸리면 같은 키로 다시 와도 결제는 한 번이고, 예약은 풀리지 않는다', async () => {
  assert.deepEqual(await scene('timedOut'), { states: ['requesting', 'requesting', 'requesting'], charges: 1,
    logged: [{ orderId: 1, code: 'ETIMEDOUT' }], expired: false, stock: 99, held: 1, totals: 1 });
});

test('판매 중에 되풀이해 물어도, 기록이 없다는 답에 풀지 않으면 돈만 나간 주문이 없다', async () => {
  const wait = await scene('settle', 'wait');
  assert.ok(wait.answers.없음 > 0 && wait.answers.거절 > 0 && wait.answers.승인 > 0, JSON.stringify(wait.answers));
  assert.deepEqual([wait.unpaid, wait.waiting], [0, [0]], '닿지 못한 주문만 결제 요청 중에 남는다');
  const refuse = await scene('settle', 'refuse');
  assert.ok(refuse.unpaid > 0, JSON.stringify(refuse));
  for (const { audited } of [wait, refuse]) assert.deepEqual(verdict(audited), ['맞음', '맞음', '0명', '0건'], '두 설계 모두 DB의 숫자는 맞다');
  console.log('기록 없음에 풀면 돈만 나감', refuse.unpaid, '/', refuse.charged, wait.answers);
});

test('결제를 시작하지 못한 주문에 같은 키가 겹쳐 와도 결제는 한 번이다', async () => {
  const { states, charges, audited } = await scene('resume');
  assert.ok(states.includes('paid') && states.every((state) => ['paid', 'requesting'].includes(state)), states.join());
  assert.deepEqual([charges, audited.stock, audited.held], [1, 98, 2]);
});

test('결제사 기록과 견줄 때는 승인된 지 오래된 것만 보고, 상태로 할 일을 나눈다', async () => {
  assert.deepEqual(await scene('compare'), { during: { any: 5, old: 0 }, stuck: [{ id: 1, state: 'requesting' }, { id: 2, state: 'failed' }] });
  const judge = chapter.sections.flatMap((s) => s.blocks).find((b) => b.steps).steps[2].judge;
  assert.match(judge, /몇 분이 지났는데도 결제 요청 중이면[^.]*완료로 바꿉니다\. 이미 실패로 풀린 주문이면[^.]*환불/);
});

test('옛 코드의 예약을 합계로 옮기지 않으면 한도가 새고 만료가 23514로 실패한다', async () => {
  assert.deepEqual(await scene('oldCode'), { said: '예약됨', over: 1, expired: '23514', stock: 97, held: 3, totals: 1 });
  assert.deepEqual(await scene('noTotal'), { said: null, over: 0, expired: false, stock: 98, held: 2, totals: 0 });
  assert.deepEqual(await scene('enoughTotal'), { said: '예약됨', over: 1, expired: true, stock: 98, held: 2, totals: 0 }, '새 주문은 남았는데 그 합계가 사라진다');
  assert.deepEqual(await scene('oldCode', 'moved'), { said: '한도 초과', over: 0, expired: true, stock: 100, held: 0, totals: 0 });
});

test('직원이 실패로 정리한 뒤 승인이 오면 예약은 풀린 채이고 확인할 작업이 남는다', async () => {
  assert.deepEqual(await scene('lateApproval'), { state: '처리 중', stock: 100, held: 0, totals: 0, taken: [1, 0], left: ['payment-check'], kinds: ['order-received', 'payment-check'] });
});

test('만료와 결제 시작이 겹쳐도 재고, 합계, 주문이 함께 움직인다', async () => {
  assert.deepEqual(await scene('race', 'start', 'COMMIT'), [1, 0, 'requesting', 98, 2, 2]);
  assert.deepEqual(await scene('race', 'expire', 'COMMIT'), [1, 0, 'expired', 100, 0, 0]);
  assert.deepEqual(await scene('race', 'start', 'ROLLBACK'), [1, 1, 'expired', 100, 0, 0]);
  assert.deepEqual(await scene('race', 'expire', 'ROLLBACK'), [1, 1, 'requesting', 98, 2, 2]);
});

test('만료 작업이 재고부터 되돌리면 40P01, 합계부터면 둘 다 끝난다', async () => {
  const cross = await scene('lockOrder', 'cross');
  assert.deepEqual(cross.codes.toSorted(), ['40P01', '성공']);
  const crossed = figureOf('만료 작업이 재고부터 되돌리면 어떻게 될까?').states.find(({ id }) => id === 'cross');
  assert.equal(crossed.events.find(({ type }) => type === 'mark').label, '40P01');
  assert.match(crossed.note, /하나를 `40P01`로 끝냅니다/);
  const same = await scene('lockOrder', 'same');
  assert.deepEqual(same.codes, ['성공', '성공', '성공', '성공']);
  assert.deepEqual([same.audited.stock, same.audited.held, same.audited.totals], [99, 1, 1]);
});

test('한도의 두 조건이 막는 주문이 그림의 표와 같다', async () => {
  const [check, where] = [await scene('limit', 'check'), await scene('limit', 'noCheck')];
  makeTotals();
  const { columns, rows } = figureOf('한도의 조건을 WHERE에만 두면 무엇이 새어 나갈까?');
  assert.deepEqual(columns, ['WHERE만', 'CHECK도']);
  assert.deepEqual(rows.map((row) => row.label), ['처음에 3개', '1개 산 뒤 2개', '1개 산 뒤 1개']);
  assert.deepEqual(rows.map((row) => row.cells.map(plain)), where.map((cell, i) => [cell, check[i]]));
  assert.ok(text.includes(`한 번에 3개 이상이면 \`CHECK\`의 \`${check[0]}\`, 이미 산 것과 합쳐 넘으면 ${check[1]}`));
});

test('SERIALIZABLE에서는 규칙을 지킨 다른 회원도 40001', async () => {
  const code = await scene('serializable');
  assert.equal(code, '40001');
  assert.ok(text.includes(`규칙을 지킨 둘째가 \`${code}\`로 끝났습니다`));
});

test('바뀐 조건: 묶음은 번호순이면 끝나고, 조각은 모두 팔린다', async () => {
  const cross = await scene('bundle', 'cart');
  assert.ok(cross.codes.includes('40P01'), cross.codes.join());
  assert.deepEqual(await scene('bundle', 'sorted'), { codes: ['성공', '성공', '성공'], left: [99, 99] });
  assert.deepEqual(await scene('shards'), { summed: 100, first: 100, afterReturn: 5, left: 0 });
});

test('알림 작업은 기한을 적고 가져가며, 0줄이면 롤백해 결과가 한 번만 남는다', async () => {
  assert.deepEqual(await scene('notice'), { leased: true, counts: [0, 1], amount: 100 });
});

test('판매 중에 맞춰 봐도 늘 맞는다', async () => {
  const { looked, kinds } = await scene('duringSale');
  assert.ok(looked >= 5, `판매 중에 ${looked}번 봄`);
  assert.deepEqual(kinds, ['100,0,0']);
});

test('계산: 한 행의 상한, 기다리는 시간, 연결 수', async () => {
  const PAY = 500; const LOCK = 3; const HOLD = 20; const RATE = 200; const WORKERS = 10;
  const { max, reserved } = await scene('settings');
  assert.deepEqual([max, reserved], [100, 3]);
  // 막대의 길이와 막대에 적힌 숫자가 같은지도 본다.
  const values = (diagram) => Object.fromEntries(diagram.rows.map((row) => {
    assert.equal(Number(row.display.match(/\d+/)[0]), row.value, row.label);
    return [row.label, row.value];
  }));
  const limitOf = (ms) => Math.floor(1000 / ms);
  const limits = [limitOf(LOCK), RATE, Math.round(1000 / (PAY + LOCK))];
  assert.deepEqual(Object.values(values(figureOf('재고 행 하나가 초당 200건을 감당할까?'))), limits);
  assert.match(text, new RegExp(`\\*\\*${Math.floor(1000 * (PAY + LOCK) / 60_000)}분이 넘습니다`));
  const [, minutes] = codeOf('첫 트랜잭션: 주문과 재고').match(/interval '(\d+) min'/);
  assert.match(text, new RegExp(`늦어도 약 ${Number(minutes) + 1}분 뒤`));
  assert.match(text, new RegExp(`평균 \\*\\*${RATE * HOLD / 1000}개`));
  assert.match(text, new RegExp(`40개가 모두 줄을 서면, 마지막 주문은 3ms씩 약 ${8 * 5 * LOCK}ms`));
  const total = (servers, pool) => servers * pool + WORKERS;
  for (const state of figureOf('배포 중에도 DB에 모두 붙을 수 있을까?').states) {
    const servers = { usual: 8, deploy: 16 }[state.id];
    assert.deepEqual(values(state), { '서버마다 10개': total(servers, 10), '받을 수 있는 연결': max - reserved, '서버마다 5개': total(servers, 5) });
  }
  assert.match(text, new RegExp(`배포 중에 ${total(16, 10)}개라 넘칩니다`));
  assert.match(text, new RegExp(`배포 중에도 ${total(16, 5)}개입니다`));
  const many = chapter.animation.states.find(({ id }) => id === 'many');
  assert.equal(many.nodes.pool.sub, `최대 ${total(48, 5)}개`);
  assert.match(many.captions[1], new RegExp(`연결이 ${total(48, 5)}개까지`));
  assert.match(text, new RegExp(`배포 중의 연결이 ${total(48, 5)}개`));
  assert.match(text, new RegExp(`2개로 줄여도 ${total(48, 2)}개라 넘고`));
  assert.ok(total(48, 2) > max - reserved);
  assert.ok(total(16, 5) <= max - reserved && total(18, 5) > max - reserved);
  assert.match(text, new RegExp(`서버가 9대면 배포 중에 ${total(18, 5)}개라`));
  assert.match(JSON.stringify(chapter.practice), new RegExp(`${limitOf(2)}건이 상한`));
});

test('상태마다 되돌리는지가 실습과 같다', async () => {
  const card = chapter.sections.flatMap((s) => s.blocks).find((b) => b.card?.term === '결과를 모르는 결제').card;
  const seen = await scene('endings');
  assert.deepEqual(Object.fromEntries(card.figure.diagram.rows.map(({ label, cells }) => [label, plain(cells[1])])), seen);
});
