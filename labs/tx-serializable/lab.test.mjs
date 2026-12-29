// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 결과를 다시 확인한다. LAB_IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { FAR, NEAR, OLD_ROWS } from './buyers.mjs';
import { blocks, bookRunner, bookText, chapter, codeOf, experimentRows } from './book.mjs';

let lab;
let seen;
let again;

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-serializable' });
  lab.sqlFile('pg-common/schema.sql', { tables: 'orders,order_item' });
  lab.sqlFile('tx-serializable/setup.sql');
  console.log('서버', lab.sql('SHOW server_version'));
  seen = await lab.run('tx-serializable/scenes.mjs');
  again = await lab.run('tx-serializable/again.mjs');
});
after(() => {
  if (!lab) return;
  console.log(`디스크 ${lab.dataMiB()}MiB`);
  lab.stop();
});

const headerOf = (index) => blocks.filter((x) => x.experiment)[index].experiment.output.split('\n')[0].split('\t');
const ENDS = { ok: '성공', 40001: '40001' };
const second = (scene) => ENDS[scene.ends.B];
const places = ({ locks }) => locks.filter(([, kind]) => kind !== 'tuple').map(([rel, kind, page]) => `${rel} ${kind} ${page ?? ''}`.trim());
const shared = ({ seen: [a, b] }) => places(a).filter((place) => places(b).includes(place));
const figureOf = (answers) => blocks.find((x) => x.figure?.answers === answers).figure;
const stateOf = (figure, id) => figure.diagram.states.find((x) => x.id === id);

test('실습의 세는 문장은 원고와 같고, 인덱스를 쓴다', () => {
  const flat = (sql) => sql.replace(/::int AS n|;.*/gs, '').replace(/\s+/g, ' ').trim();
  assert.equal(flat(codeOf('격리 수준만').split(';\n')[1].replace('5001', '$1')), flat(seen.count));
  for (const name of ['same', 'samePage', 'far', 'readOnlyNeighbor']) assert.match(seen[name].plan.join(), /Index/, name);
  assert.match(seen.noIndex.plan.join(), /Seq Scan on purchase/);
  for (const name of ['sameCustomer', 'joinSamePage', 'joinFar', 'joinOld', 'joinRecent']) {
    assert.match(seen[name].plan.join(), /orders_customer.*order_item_order/, name);
    assert.doesNotMatch(seen[name].plan.join(), /Seq Scan/, name);
  }
});

const ONE_TABLE = ['같은 회원', '가까운 회원', '가까운 회원, 한쪽은 세기만', '먼 회원', '먼 회원, 인덱스 없음'];
const JOINED = ['가까운 회원, 첫 구매', '먼 회원, 첫 구매', '먼 회원, 옛 주문 있음', '먼 회원, 조금 전에 주문'];
const kindOf = (scene) => {
  const [place] = shared(scene);
  if (!place) return '다른 잎 페이지';
  return place.includes('page') ? '같은 잎 페이지' : '테이블 전체';
};
test('원고의 첫 표: 한 테이블에서 기억한 자리와 둘째의 커밋', () => {
  const rows = ['same', 'samePage', 'readOnlyNeighborB', 'far', 'noIndex'].map((name) => [kindOf(seen[name]), second(seen[name])]);
  assert.deepEqual(rows.map((row, i) => [ONE_TABLE[i], ...row]), experimentRows(0));
  assert.deepEqual(headerOf(0), ['두 주문', '기억한 자리', '둘째 커밋']);
  assert.equal(second(seen.readOnlyNeighbor), '성공', '어느 쪽이 넣지 않아도 성공한다');
});

const SHARED = { 'orders_customer page': '회원 인덱스의 한 페이지', 'order_item_order page': '주문 번호의 끝 페이지' };
const joined = (scene) => {
  const names = shared(scene).map((place) => SHARED[place.replace(/ \d+$/, '')] ?? place);
  return names.join(', ') || '없음';
};
test('원고의 둘째 표: 조인에서 함께 기억한 자리와 둘째의 커밋', () => {
  const rows = ['joinSamePage', 'joinFar', 'joinOld', 'joinRecent'].map((name) => [joined(seen[name]), second(seen[name])]);
  assert.deepEqual(rows.map((row, i) => [JOINED[i], ...row]), experimentRows(1));
  assert.deepEqual(headerOf(1), ['두 주문', '함께 기억한 자리', '둘째 커밋']);
  assert.equal(second(seen.joinRecentKey), '40001');
});

test('두 회원의 그림: 페이지 번호가 실험과 같다', () => {
  const page = (scene, index) => `페이지 ${scene.seen[index].locks.find(([, kind]) => kind === 'page')[2]}`;
  const { diagram } = figureOf('두 회원은 어느 자리에서 겹칠까?');
  const label = (id) => diagram.nodes.find((x) => x.id === id).label;
  assert.deepEqual([label('l1'), label('l1'), label('l2')], [page(seen.samePage, 0), page(seen.samePage, 1), page(seen.far, 1)]);
});

test('조금 전 주문이 있으면 함께 기억한 자리가 주문 번호 인덱스의 맨 끝이다', () => {
  const [place] = shared(seen.joinRecent);
  const page = Number(place.split(' ').at(-1));
  assert.equal(page, seen.lastPage);
});

test('먼 회원 셋: 외래 키가 있고 셋째가 먼저 커밋할 때만 가운데가 40001이다', () => {
  assert.deepEqual(seen.threeFirst.ends, { A: 'ok', B: '40001', C: 'ok' });
  assert.deepEqual([seen.threeLast.ends, seen.threeNoKey.ends], Array(2).fill({ A: 'ok', B: 'ok', C: 'ok' }));
  const [a, b, c] = seen.threeFirst.seen.map(places);
  assert.equal(new Set([...a, ...b, ...c]).size, a.length + b.length + c.length, '셀 때 읽은 자리는 겹치지 않는다');
  for (const locks of seen.threeFirst.inserted) assert.ok(locks.some(([rel]) => rel === 'orders_pkey'));
  assert.equal(stateOf(figureOf('어떤 모양이 되면 하나를 끝낼까?'), 'chain').nodes.b.tone, 'bad');
});

test('모두 SERIALIZABLE일 때만 2개로 지켜지고, 기억은 다른 요청을 막지 않는다', () => {
  assert.deepEqual(seen.bothSer, { ends: ['ok', '40001'], total: 2 });
  for (const mixed of [seen.oneLow, seen.oneRr]) assert.deepEqual(mixed, { ends: ['ok', 'ok'], total: 4 });
  assert.ok(bookText.includes('둘 다 커밋되고 다시 4개가 팔렸습니다'));
  assert.equal(seen.doNotBlock, 'ok');
});

test('같은 재고 행의 충돌은 UPDATE에서 나고 메시지의 끝이 다르다', () => {
  const [byRow, byDelete, byRead] = blocks.find((x) => x.steps).steps[0].look.match(/`[a-z/ ]+`/g).map((x) => x.slice(1, -1));
  for (const r of [seen.stockSer, seen.stockRr]) {
    assert.deepEqual([r.first, r.update], ['ok', '40001']);
    assert.ok(r.message.endsWith(byRow), r.message);
  }
  assert.deepEqual([seen.rowDeleted.first, seen.rowDeleted.code], ['ok', '40001']);
  assert.ok(seen.rowDeleted.message.endsWith(byDelete), seen.rowDeleted.message);
  assert.ok(again.numberSer.message.endsWith(byRead), again.numberSer.message);
});

test('원고의 다시 실행하기: 다른 회원은 두 번째에 성공하고, 같은 회원은 2개를 보고 멈춘다', () => {
  const { neighbor, mine } = again;
  assert.deepEqual([neighbor.ends, neighbor.tries, neighbor.totals], [['ok', 'ok'], { A: [0], B: [0, 0] }, [1, 1]]);
  assert.deepEqual([mine.ends, mine.tries, mine.totals], [['ok', 'OverLimit'], { A: [0], B: [0, 2] }, [2, 2]]);
  for (const r of [neighbor, mine]) assert.deepEqual([r.failed, r.begins], [[['COMMIT', '40001']], 3]);
});

test('횟수를 다 쓰면 40001을 던지고 아무것도 남기지 않는다', () => {
  assert.deepEqual([again.stop.end, again.stop.tries, again.stop.sold], ['40001', 3, 0]);
  const limit = Number(codeOf('트랜잭션 전체를').match(/limit = (\d+)/)[1]);
  assert.deepEqual([again.stopDefault.end, again.stopDefault.tries], ['40001', limit]);
  assert.ok(bookText.includes(`횟수 ${limit}번`));
});

test('상대가 커밋한 뒤에 넣으면 INSERT에서 40001이 난다', () => {
  assert.deepEqual(again.late, { end: '40001', failed: [['INSERT', '40001']] });
});

test('제약을 어긴 오류는 다시 실행하지 않고, 데드락은 다시 실행한다', () => {
  assert.deepEqual([again.unique, again.check], [{ end: '23505', tries: 1 }, { end: '23514', tries: 1 }]);
  for (const r of [again.deadlock, again.deadlockRc]) assert.deepEqual(r, { end: 'ok', tries: 2 });
  assert.deepEqual(again.repeatableRead, { end: 'ok', tries: 2, failed: [['UPDATE', '40001']], left: 98 });
  const { rows } = figureOf('어떤 오류를 다시 실행해야 할까?').diagram;
  assert.deepEqual(rows.map((row) => row.cells[1].text), ['다시 실행', '다시 실행', '그대로 답함', '그대로 답함', '다시 하지 않음']);
});

test('콜백 밖에서 센 값을 넘기면 SERIALIZABLE에서도 4개가 팔린다', () => {
  const { seen: counted, ends, sold, failed } = again.countedOutside;
  assert.deepEqual([counted, ends, sold, failed], [[0, 0], ['ok', 'ok'], 4, []]);
  assert.ok(bookText.includes(`SERIALIZABLE인데도 ${sold}개가 팔렸습니다`));
});

test('안쪽 transaction()은 SAVEPOINT라 두 번 모두 40001이고, 안쪽의 격리 수준은 무시된다', () => {
  for (const r of [again.innerInsert, again.innerUpdate])
    assert.deepEqual(r, { codes: ['40001', '40001'], outer: 'OverLimit', savepoints: 2, begins: 1 });
  assert.equal(again.innerLevel, 'read committed');
});

test('앞 시도의 엔티티를 저장하면 다른 요청의 값이 옛 값으로 돌아간다', () => {
  assert.deepEqual([again.entityKept, again.entityRead], [100, 200].map((price) => ({ tries: 2, title: '새 이름', price })));
});

test('읽은 값으로 키를 만들면 READ COMMITTED는 23505, SERIALIZABLE은 40001이다', () => {
  assert.deepEqual([again.numberRc.code, again.numberSer.code], ['23505', '40001']);
});

test('READ ONLY는 바로 읽고, DEFERRABLE은 쓰는 트랜잭션의 끝을 기다린 뒤 기억하지 않는다', () => {
  assert.deepEqual([again.readOnly.state, again.readOnly.ok], ['read', true]);
  assert.deepEqual(again.deferrable, { state: 'waiting', ok: true, locks: 0 });
});

test('진단 조회: 열린 트랜잭션이 없으면 0줄, 인덱스가 없으면 relation이 보인다. 다른 요청의 기억은 pid로 나뉜다', () => {
  const { none, lingering, indexed, scanned } = again.diagnose;
  assert.deepEqual(lingering, { vxids: 2, latestIsCurrent: true });
  assert.equal(none, 0);
  assert.ok(indexed.order.length > 0 && indexed.order.every(([, kind]) => kind !== 'relation'));
  for (const { noise } of [indexed, scanned]) assert.ok(noise.some(([rel, kind]) => rel === 'order_item' && kind === 'relation'));
  assert.ok(scanned.order.some(([rel, kind]) => rel === 'orders' && kind === 'relation'));
});

// 값은 실험에서, 말은 원고에서 온다. 어느 한쪽이 달라지면 문장을 찾지 못한다.
const says = (where, sentences) => {
  const text = JSON.stringify(where);
  for (const sentence of sentences) {
    const found = text.split(JSON.stringify(sentence).slice(1, -1)).slice(0, -1);
    assert.ok(found.some((before) => !(/^\d/.test(sentence) && /\d$/.test(before))), `원고에 없는 문장: ${sentence}`);
  }
};
const [NEAR_A, NEAR_B] = NEAR;
const code = () => seen.same.ends.B;

test('상황과 미리 알아둘 것의 숫자는 실험과 같다', () => {
  const counted = seen.oneLow.total;
  assert.deepEqual(chapter.situation.facts.map((x) => x.value), [`회원마다 ${seen.bothSer.total}개`, `다른 회원, ${again.neighbor.totals[0]}개씩`, 'SERIALIZABLE', code()]);
  says(chapter.symptom, [`${again.neighbor.totals[0]}개씩 산 주문도 가끔 ${code()}로`]);
  says(chapter.situation.story, [`한정 상품을 ${seen.bothSer.total}개까지만`, `둘 다 ${seen.sameCustomer.seen[1].n}개를 세고 저장해 ${counted}개가 팔리는`, `오류 \`${code()}\`로 끝나`]);
  says(chapter.concepts, [`모두 ${seen.sameCustomer.seen[0].n}개를 세고`, `코드는 \`${code()}\`입니다`]);
  says(chapter.sections[0], [`3장에서 ${counted}개가 팔린 순서`, `둘 다 ${seen.sameCustomer.seen[0].n}개를 세고`, `둘째의 커밋이 \`${code()}\`로 끝나고 ${seen.bothSer.total}개만 팔립니다`]);
});

test('애니메이션의 숫자는 실험과 같다', () => {
  const [same, near, retry] = chapter.animation.states;
  const labels = (state) => state.events.map((x) => x.label);
  const [zero] = again.mine.tries.B;
  const two = seen.bothSer.total;
  says(same.captions, [`A가 회원 ${NEAR_A}의 구매를 셉니다. ${zero}개입니다`, `구매를 셉니다. ${zero}개이고`, `A가 ${two}개를 주문해 넣습니다`, `B도 ${two}개를 넣습니다`, `B의 커밋은 ${code()}로`]);
  assert.deepEqual(labels(same), ['세기', `${zero}개`, 'A가 읽은 자리', '세기', `${zero}개`, 'B도 읽은 자리', `${two}개 주문`, `${two}개 주문`, '커밋', '커밋', code(), `${two}개 팔림`]);
  const [first, again2] = again.neighbor.tries.B;
  const one = again.neighbor.totals[1];
  says(near.captions, [`A는 회원 ${NEAR_A}, B는 회원 ${NEAR_B}의 구매를 셉니다. 둘 다 ${first}개`, `저마다 ${one}개를`, `B는 ${code()}로`]);
  assert.deepEqual(labels(near), [`${NEAR_A} 세기`, `${NEAR_B} 세기`, '같은 잎 페이지', `${one}개 주문`, `${one}개 주문`, '커밋', '커밋', code()]);
  says(retry.captions, [`B가 ${code()}을`, `회원 ${NEAR_B}의 구매를 다시`, `역시 ${again2}개라 ${one}개를`]);
  assert.deepEqual(labels(retry), [code(), 'BEGIN, 다시 세기', `${again2}개`, `${one}개 주문`, '커밋', '성공']);
});

test('본문의 회원 번호, 행의 수, 오류 코드는 실험과 같다', () => {
  const rows = `${OLD_ROWS / 10_000}만 건`;
  assert.deepEqual(seen.sizes, [OLD_ROWS, OLD_ROWS]);
  const [one, two] = blocks.filter((x) => x.experiment).map((x) => x.experiment);
  says(one, [`구매 ${rows}이`, `모두 ${again.neighbor.totals[0]}개씩 넣고`, `가까운 회원은 ${NEAR.join('과 ')}, 먼 회원은 ${FAR.join('과 ')}`]);
  says(two, [`주문 ${rows}을 두고`, '두 회원의 주문을 하나씩 더한', `주문을 ${again.neighbor.totals[0]}개씩`, `${rows}의 앞쪽과`, `두 회원은 ${FAR.join('과 ')}로`]);
  says(chapter.sections[1], [`회원 ${NEAR_A}은 자기 구매만 셌고, ${NEAR_B}도`, `'회원 ${NEAR_A}의 구매'`, `자기 회원의 구매를 세고 ${again.neighbor.totals[0]}개를`]);
  const { diagram } = figureOf('두 회원은 어느 자리에서 겹칠까?');
  assert.deepEqual(diagram.nodes.slice(0, 4).map((x) => x.sub), [`회원 ${NEAR_A}`, `회원 ${NEAR_B}`, `${NEAR.join(', ')} 근처`, `${FAR[1]} 근처`]);
  assert.deepEqual(diagram.states.slice(1).map((x) => x.nodes.y.sub), Array(2).fill(`회원 ${FAR[1]}`));
  says(chapter.sections[0], [`늦게 커밋한 쪽이 ${seen.sameCustomer.ends.B}로`, `가운데의 B가 ${seen.threeFirst.ends.B}로`]);
  says(chapter.sections[2], [`주문 ${rows}이`, `가운데 주문이 \`${seen.threeFirst.ends.B}\`로`, `공식 문서도 \`${code()}\`을`]);
});

test('다시 실행하기의 설명은 실험과 같다', () => {
  const [, twice] = again.mine.tries.B;
  says(chapter.sections[3], [`\`${code()}\`을 받으면`, `앱이 ${again.mine.tries.B[0]}개를 보고`, `${code()}을 받은 주문은`, `다시 세어도 ${again.neighbor.tries.B[1]}개라`, `먼저 커밋한 ${twice}개가`,
    `두 번 모두 \`${again.innerInsert.codes[1]}\``, `\`${code()}\`이 나면 실패한 문장`]);
  const base = codeOf('트랜잭션 전체를').match(/Math\.random\(\) \* (\d+)/)[1];
  const { typeorm } = JSON.parse(readFileSync(new URL('../tx-common/package.json', import.meta.url), 'utf8')).dependencies;
  says(chapter.sections[3], [`번과 ${base}ms는`, `(TypeORM ${typeorm})`]);
  says(chapter.sections[5], [`같은 회원이 ${again.mine.totals[0]}개씩 겹친 주문은 두 번째 시도에서 이미 산 ${twice}개를`, `회원이 \`${again.stop.end}\`을 볼 일은`, `팀은 \`${code()}\`이`]);
  says(blocks.find((x) => x.steps).steps, [`\`${again.numberSer.code}\`의 메시지가`, `${again.diagnose.none}줄이면`]);
  says(chapter.explain.prompt, [`왜 ${code()}이`]);
  says(chapter.practice, [`다른 회원끼리도 \`${seen.joinRecent.ends.B}\``]);
});

test('오류 코드의 뜻과 할 일은 실험과 표가 같다', () => {
  const { unique, check, numberRc, numberSer, mine } = again;
  says(chapter.sections[4], [`\`${code()}\`과 데드락인 \`40P01\``, `어긴 \`${unique.end}\`나`, `어긴 \`${check.end}\`는`, `1을 더해`, `겹쳤을 때 \`${numberRc.code}\`가`, `보내면 \`${numberSer.code}\`이`]);
  const { rows } = figureOf('어떤 오류를 다시 실행해야 할까?').diagram;
  assert.equal(mine.ends[1], 'OverLimit');
  assert.deepEqual(rows.map((row) => [row.label, row.cells[0]]), [[code(), '직렬화 실패'], ['40P01', '데드락'], [`${unique.end}, ${check.end}`, '제약을 어김'], ['한도 초과', '규칙대로 거절'], ['그 밖의 오류', '시간 제한, 연결 끊김']]);
});

test('읽기 전용 표: 시작할 때는 실험과, 읽는 도중은 문서와 같다', () => {
  const starts = { read: '바로 시작', waiting: '기다릴 수 있음' };
  const { rows } = blocks.find((x) => x.card?.term === '읽기만 하는 트랜잭션').card.figure.diagram;
  assert.deepEqual(rows.map((row) => [row.label, ...row.cells.map((x) => x.text)]), [
    ['READ ONLY', starts[again.readOnly.state], '실패할 수 있음'], ['DEFERRABLE 더함', starts[again.deferrable.state], '40001 없음']]);
});

test('확인 문제와 애니메이션은 실험과 같다', () => {
  says(chapter.predict.question, [`${NEAR.join('과 ')}이 처음으로 ${again.neighbor.totals[0]}개씩`]);
  assert.equal(second(seen.joinSamePage), '40001');
  assert.match(chapter.predict.options.find((x) => x.correct).text, /40001/);
  assert.match(chapter.animation.states[0].captions.at(-1), new RegExp(`팔린 것은 ${seen.bothSer.total}개`));
});

test('기억할 자리가 많아지면 페이지, 테이블로 합친다', () => {
  const { two, three, apart31, apart32 } = again.merged;
  assert.deepEqual([two, three, apart31, apart32], [[['tuple', 2]], [['page', 1]], [['tuple', 31]], [['relation', 1]]]);
  says(blocks, ['한 페이지의 세 번째 행을 읽자 그 페이지 하나로', '흩어진 32행을 읽자 테이블 전체로']);
  const { note, diagram } = blocks.find((x) => x.card?.term === '기억할 자리가 너무 많아지면').card.figure;
  assert.match(note, /^기본 설정에서/);
  assert.deepEqual(diagram.rows.map((row) => [row.label, ...row.cells.map((cell) => cell.text ?? cell)]), [
    ['몇 행', '행과 잎 페이지', '그 자리의 변경'], ['한 페이지에 많이', '페이지', '같은 페이지'], ['테이블에서 많이', '테이블 전체', '모든 변경']]);
});

test('앞뒤로 가리키는 장', () => {
  says(chapter.situation.story, ['사고가 있었습니다(3장)', '3장처럼 재고 차감은 뺐습니다']);
  says(chapter.sections, ['3장에서 4개가 팔린', '3장에서 순서를 놓아', '기다리게 하는 방법(3장)', '3장의 합계 행', '5장이 거기에서 시작']);
});

test('콜백 안에서 40001을 삼키면 저장은 없는데 성공으로 돌아온다', () => {
  assert.deepEqual(again.swallowed, { end: 'ok', tries: 1, caught: '40001', sold: 0 });
  assert.equal(again.swallowedChecked.end, '25P02', '콜백의 끝에서 문장을 하나 더 보내면 드러난다');
  says(chapter.sections[3], ['`40001`을 잡았다면 **반드시 다시 던집니다.** 잡고 넘어가면 저장된 주문이 없는데도 성공으로']);
});

test('콜백 안에서 runAgain을 또 부르면 바깥이 롤백해도 안쪽의 주문이 남는다', () => {
  assert.deepEqual(again.nestedRun, { end: 'OverLimit', sold: 1, begins: 2 });
  says(chapter.sections[3], ['바깥을 롤백하자 그 주문은 커밋된 채 남았습니다(11장)']);
});

test('시간 제한과 끊긴 연결은 다시 실행하지 않는다. 커밋된 줄 모르고 다시 보내면 주문이 둘이다', () => {
  assert.deepEqual(again.timedOut, { end: '57014', tries: 1, sold: 0 });
  assert.deepEqual([again.cutOff.tries, again.cutOff.sold], [1, 0]);
  assert.deepEqual(again.lostReply, { first: { end: 'Error', sent: 1, sold: 1 }, twice: 2 });
  says(chapter.sections[4], [`시간 제한에 걸린 \`${again.timedOut.end}\`도`, '이미 저장된 주문을 다시 실행하면 둘이 됩니다', '다시 보낼 수 있습니다(7장)']);
});

test('쉬는 시간의 상한은 시도할 때마다 두 배로 늘고, 형은 원고가 말한 곳에 있다', async () => {
  const waits = [];
  const run = bookRunner({ setTimeout: (done, ms) => { waits.push(ms); done(); }, Math: { random: () => 1 } });
  const db = { transaction: async () => { throw Object.assign(new Error(), { code: '40001' }); } };
  await assert.rejects(run(db, 'SERIALIZABLE', () => {}), { code: '40001' });
  assert.deepEqual(waits, [40, 80, 160, 320]);
  const type = '../tx-common/node_modules/typeorm/driver/types/IsolationLevel';
  assert.match(readFileSync(new URL(`${type}.d.ts`, import.meta.url), 'utf8'), /export type IsolationLevel\b/);
  says(chapter.sections[3], ['`typeorm/driver/types/IsolationLevel.js`에']);
  says(chapter.sections[3], ['무작위로 고르고 상한을 차츰 늘립니다']);
});

test('순서를 말하는 문장은 실험과 같다', () => {
  assert.deepEqual([again.neighbor.failed[0][0], again.late.failed[0][0]], ['COMMIT', 'INSERT']);
  says(chapter.sections[3], ['둘 다 넣은 뒤에 커밋하면 오류는 `COMMIT`에서', '상대가 먼저 커밋한 뒤에 넣으면 `INSERT`에서', 'READ COMMITTED에서 난 데드락(6장)이나 REPEATABLE READ의 `40001`도']);
  says(chapter.sections[2], ['맨 나중에 넣은 주문을 가장 먼저 커밋하자, 가운데 주문이', '외래 키를 빼거나 그 주문을 마지막에 커밋하면 셋 다 성공', "1절 그림의 '셋이 이어짐'"]);
  says(blocks.find((x) => x.steps).steps[0].look, ['`concurrent update`나 `concurrent delete`로 끝나는지, `read/write dependencies among transactions`로 끝나는지']);
  assert.ok(again.numberRc.message.includes('receipt_pkey'), '오류에 제약의 이름이 있다');
  says(chapter.sections[4], [`같은 \`${again.numberRc.code}\`라도 둘은 오류에 적힌 **제약의 이름**으로`, `\`${again.stop.end}\`과 \`40P01\`은 DB가 트랜잭션을 취소했다고`]);
});
