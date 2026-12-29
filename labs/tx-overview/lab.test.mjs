// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 결과를 다시 확인한다. LAB_IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { blocks, chapter, codeOf, experimentOf, figureOf, tableOf } from './book.mjs';
import { PRODUCTS } from './products.mjs';

let lab;
let seen;
before(async () => {
  lab = await startLab({ name: 'node-pg-tx-overview' });
  lab.sqlFile('pg-common/schema.sql', { tables: 'product,stock,orders' });
  lab.sqlFile('tx-overview/setup.sql');
  console.log('서버', lab.sql('SHOW server_version'));
  seen = await lab.run('tx-overview/scenes.mjs');
});
after(() => {
  if (!lab) return;
  console.log(`디스크 ${lab.dataMiB()}MiB`);
  lab.stop();
});

// 값은 실험에서, 말은 원고에서 온다. 어느 한쪽이 달라지면 문장을 찾지 못한다.
const says = (where, sentences) => {
  const text = JSON.stringify(where);
  for (const sentence of sentences) {
    const found = text.split(JSON.stringify(sentence).slice(1, -1)).slice(0, -1);
    assert.ok(found.some((before) => !(/^\d/.test(sentence) && /\d$/.test(before))), `원고에 없는 문장: ${sentence}`);
  }
};
const START = 10;
const [SALE, OTHER] = PRODUCTS;
const pieces = (n) => `${n}개`;
const stateOf = (figure, id) => figure.states.find((state) => state.id === id);

const CONTENT = new URL('../../content/transactions/', import.meta.url);
const files = new Map(readdirSync(CONTENT).filter((name) => /^\d\d-/.test(name)).map((name) => [Number(name.slice(0, 2)), name]));
const other = (number) => {
  const file = files.get(number);
  return file && existsSync(new URL(file, CONTENT)) ? JSON.parse(readFileSync(new URL(file, CONTENT), 'utf8')) : null;
};
// 아직 쓰지 않은 장은 견주지 않는다.
const mentions = (number, words) => {
  const found = other(number);
  if (found) for (const word of words) assert.ok(JSON.stringify(found).includes(word), `${number}장에 없음: ${word}`);
};

test('주문 하나가 보내는 SQL은 그대로 실행되고 재고를 1개 줄인다', () => {
  assert.deepEqual(seen.wholeOrder, { price: 15000, stock: START - 1, orders: 1 });
  assert.deepEqual(seen.soldOut, { changed: 0, stock: 0, orders: 0 });
  says(chapter.sections[0], [`할인 상품 ${SALE}번을 한 개 사는`, '0줄이면 재고가 모자란 것이므로 아래 대신 `ROLLBACK`']);
  const order = codeOf('1줄이 바뀌었을 때 이어 보내는 SQL').match(/VALUES \((\d+), 42,[\s\S]*'ORD-(\d+)'/);
  assert.equal(order[1], order[2]);
  assert.equal(Number(order[1]), seen.leftovers.id);
});

test('주문 하나의 시간축: 락은 재고를 줄일 때부터 COMMIT까지, 연결은 빌린 때부터 돌려줄 때까지', () => {
  const { events } = figureOf('주문 하나는 연결과 락을 언제까지 쥘까?').diagram;
  const at = (label) => events.find((event) => event.label === label);
  assert.deepEqual(events.filter((event) => event.type === 'message').map((event) => event.label), ['빌리기', 'BEGIN', '가격 읽기', '재고 줄이기', '주문 저장', 'COMMIT', '돌려주기']);
  const [lock, borrowed] = [at('재고 행의 락'), at('나간 연결')];
  assert.ok(lock.at >= at('재고 줄이기').arrive && lock.until > at('COMMIT').arrive);
  assert.ok(borrowed.at >= at('빌리기').arrive && borrowed.until >= at('돌려주기').arrive);
});

test('저장점으로 되돌아가면 뒤에 얻은 락만 풀린다', () => {
  const held = { '55P03': '쥐고 있음', ok: '풀림' };
  assert.deepEqual(seen.savepoint.before, ['55P03', '55P03']);
  assert.deepEqual(tableOf('저장점으로 되돌아가면 어느 락이 풀릴까?'), {
    columns: ['락을 얻은 때', '되돌아간 뒤'],
    rows: [[`상품 ${SALE}의 재고`, '저장점 앞', held[seen.savepoint.after[0]]], [`상품 ${OTHER}의 재고`, '저장점 뒤', held[seen.savepoint.after[1]]]],
  });
  says(figureOf('저장점으로 되돌아가면 어느 락이 풀릴까?').note, [`상품 ${SALE}의 재고를 줄이고, 저장점을 두고, 상품 ${OTHER}의 재고를 줄인 뒤`]);
});

const LOOKS = { 'idle in transaction,Client': '트랜잭션을 연 채 쉼', 'active,Lock': '락을 기다림' };
test('주문 셋이 기다리는 곳: 둘째는 락, 셋째는 풀이고 DB에는 연결이 둘뿐이다', () => {
  for (const scene of [seen.commit, seen.rollback]) {
    assert.deepEqual([scene.waitingCount, scene.connections, scene.book, scene.done, scene.reused, scene.idle], [1, 2, [true], [false, false], true, 0]);
  }
  const { rows, setup } = experimentOf(0);
  assert.deepEqual(rows, [
    ['주문', '기다리는 곳', 'DB에서 보이는 모습'],
    [`첫째, 상품 ${SALE}`, '없음', LOOKS[seen.commit.first]],
    [`둘째, 상품 ${SALE}`, '행 락', LOOKS[seen.commit.second]],
    [`셋째, 상품 ${OTHER}`, '커넥션 풀', '보이지 않음'],
  ]);
  const { dependencies } = JSON.parse(readFileSync(new URL('../tx-common/package.json', import.meta.url), 'utf8'));
  says(setup, [`최대 연결 수를 ${pieces(seen.commit.connections)}로`, `기본값 ${pieces(seen.poolDefault)}`, `\`pg\` ${dependencies.pg}을`, `재고가 ${pieces(START)}인`]);
  says(chapter.sections[1], [`풀의 연결은 ${pieces(seen.commit.connections)}이고`, `셋째는 상품 ${OTHER}의 재고를`]);
});

test('주문 셋의 시간축: 첫째가 끝나면 둘째가 락을, 셋째가 그 연결을 받는다', () => {
  const figure = figureOf('셋째 주문은 왜 다른 상품인데도 멈출까?').diagram;
  const labels = (id, actor) => stateOf(figure, id).events.filter((event) => event.actor === actor).map((event) => event.label);
  for (const [id, end] of [['commit', '커밋'], ['rollback', '롤백']]) {
    assert.deepEqual(labels(id, 'a'), ['연결 1을 빌림', `상품 ${SALE}의 락`, `${end}, 연결 반환`]);
    assert.deepEqual(labels(id, 'b'), ['연결 2를 빌림', `상품 ${SALE}의 락을 기다림`, `${pieces(seen[id].stock[0])} 남음`]);
    assert.deepEqual(labels(id, 'c'), ['풀에서 기다림', '연결 1을 빌림']);
    assert.equal(seen[id].stock[1], START - 1);
  }
});

test('커밋 전, 커밋 뒤, 롤백 뒤에 다른 요청이 얻는 결과', () => {
  const { aroundCommit: done, aroundRollback: undone } = seen;
  assert.equal(done.before, undone.before);
  assert.deepEqual(tableOf('첫째가 커밋하는 순간 다른 요청에게 무엇이 달라질까?'), {
    columns: ['커밋 전', '커밋 뒤', '롤백 뒤'],
    rows: [
      ['새로 읽기', pieces(done.before), pieces(done.after), pieces(undone.after)],
      ['1개 더 줄이기', '기다림', `${pieces(done.sold)}가 됨`, `${pieces(undone.sold)}가 됨`],
    ],
  });
  says(chapter.sections[2], [`재고를 ${pieces(START)}에서 ${pieces(done.after)}로`, `읽으면 ${pieces(done.before)}입니다`, `그때 ${pieces(START)}를 읽은 트랜잭션은 첫째가 커밋한 뒤에도 ${pieces(done.old)}를 봅니다(1장)`, `처음 재고는 ${pieces(START)}이고 첫째가 1개를`]);
});

test('자동 커밋: 문장 하나는 통째로 취소되고, 문장 사이는 묶이지 않는다', () => {
  assert.deepEqual(seen.oneStatement, { code: '23514', stock: [START, 0] });
  assert.deepEqual([seen.loose.code, seen.wrapped.code], ['23514', '23514']);
  const answers = '주문 저장이 실패하면 재고는 어떻게 될까?';
  assert.deepEqual(tableOf(answers), {
    columns: ['트랜잭션 수', '남은 재고'],
    rows: [['BEGIN 없이', '문장마다 하나', pieces(seen.loose.stock)], ['BEGIN으로 묶음', '하나', pieces(seen.wrapped.stock)]],
  });
  says(figureOf(answers).note, [`재고 ${pieces(START)}에서 1개를`]);
});

test('읽은 값에서 빼서 저장하면 둘 다 커밋되고 하나가 사라진다', () => {
  const { read, saved, ends, stock } = seen.overwrite;
  const answers = '둘 다 끝까지 성공했는데 왜 하나가 사라질까?';
  assert.deepEqual(tableOf(answers), {
    columns: ['주문 A', '주문 B'],
    rows: [['읽은 재고', ...read.map(pieces)], ['저장한 재고', ...saved.map(String)], ['트랜잭션', ...ends.map((ok) => (ok ? '커밋' : '실패'))], ['마지막 재고', pieces(stock), pieces(stock)]],
  });
  says(figureOf(answers).note, [`재고 ${pieces(START)}에서 주문 둘이 1개씩 팔았으니 ${pieces(START - 2)}가`]);
  says(chapter.sections[3], ['앱에서 1을 뺀 뒤', '`quantity - 1`을 DB의 한 문장에서', `읽은 ${read[1]}을 믿고`]);
});

test('롤백해도 남는 것', () => {
  const left = seen.leftovers;
  const { rows, setup } = experimentOf(1);
  assert.deepEqual(rows, [
    ['트랜잭션을 연 동안 한 일', '롤백한 뒤'],
    ['재고를 1개 줄임', `${pieces(left.stock)}로 돌아옴`],
    ['다른 연결로 이력을 저장', `${left.logs}줄 남음`],
    ['확인 메일을 보냄', `${left.mails}통 나감`],
    [`서버의 변수를 ${left.memory}로 바꿈`, `${left.memory} 그대로`],
    [`주문 번호 ${left.id}을 받음`, `다음 번호는 ${left.next}`],
    ['세션 단위 advisory lock을 얻음', left.held ? '아직 쥐고 있음' : '풀림'],
  ]);
  const COUNTS = ['없는', '하나는', '둘은', '셋은', '넷은', '다섯은'];
  const TIMES = ['', '한', '두'];
  const { stock, logs, mails } = seen.runTwice;
  assert.equal(stock, START - 1);
  says(chapter.sections[4], [`되돌아온 것은 첫 줄뿐입니다. 나머지 ${COUNTS[rows.length - 2]}`, `메일이 ${TIMES[mails]} 번 나가고 이력이 ${TIMES[logs]} 줄이`]);
  assert.deepEqual(seen.tableChanges, { made: null, added: 0 });
  says(chapter.sections[4], ['테이블을 만들거나 컬럼을 더한 것도 돌아옵니다']);
  says(chapter.conclusion, ['바꾼 데이터만']);
  assert.equal(left.heldByTransaction, false, '트랜잭션 단위는 롤백할 때 풀린다');
  says(setup, [`재고 ${pieces(START)}, 다음 주문 번호 ${left.id}에서`]);
});

test('시퀀스는 롤백해도 번호를 거두지 않고, 앞의 트랜잭션을 기다리지 않는다', () => {
  assert.equal(seen.sequenceDoesNotWait, true);
  assert.deepEqual(codeOf('롤백하면 번호가 하나 빈다').match(/-- (\d+)/g).map((x) => Number(x.slice(3))), seen.bookSequence);
});

test('롤백해도 남는 다섯 가지는 그 장에서 다룬다', () => {
  assert.deepEqual(tableOf('롤백해도 남는 것은 왜 남고 어디에서 다룰까?'), {
    columns: ['남는 까닭', '장'],
    rows: [
      ['다른 연결의 문장', '따로 커밋됨', '11'],
      ['결제, 메일, 밖의 작업', 'DB 밖의 일', '13'],
      ['서버의 변수, 객체', 'DB가 모르는 값', '4·12'],
      ['시퀀스의 번호', '바로 내주려고', '이 장'],
      ['세션 단위 advisory lock', '연결에 걸린 락', '7·15'],
    ],
  });
  mentions(11, ['다른 연결']);
  mentions(13, ['결제', '롤백']);
  mentions(4, ['엔티티']);
  mentions(12, ['롤백', '엔티티']);
  mentions(7, ['advisory lock', '세션']);
  mentions(15, ['advisory lock']);
});

test('상황의 숫자는 2장과 같고, 읽고 나서 쓰는 순서가 원인이다', () => {
  const FACTS = [['놓은 상품', '100개'], ['성공한 주문', '200건'], ['남은 재고', '90개쯤'], ['실패한 주문', '확인 메일이 나감']];
  assert.deepEqual(chapter.situation.facts.map((fact) => [fact.label, fact.value]), FACTS);
  mentions(2, ['100개', '200개', '90개쯤']);
  says(chapter.situation.story, ['100개를 놓고 팔았는데 주문 200건이 성공했고 재고는 90개쯤']);
  says(chapter.sections, ['주문 200건 사이에서 되풀이돼', '재고는 10개쯤만 줄었습니다', '정확히 100건만']);
});

test('애니메이션과 확인 문제는 실험과 같다', () => {
  const { nodes, states } = chapter.animation;
  const [one, lock, pool] = states;
  const left = pieces(seen.wholeOrder.stock);
  assert.deepEqual(nodes.map((node) => node.label), ['서버 1', '서버 2', '커넥션 풀 1', '커넥션 풀 2', '연결 중계', '트랜잭션', '락', '행·테이블']);
  assert.deepEqual([nodes.at(-1).sub, one.nodes.r.sub], [`재고 ${pieces(START)}`, `재고 ${left}`]);
  says(one.captions, ['서버 1이 주문을', `재고를 ${left}로`]);
  says(lock.captions, ['서버 1의 주문이 재고 행의 락을', '서버 2도 같은', '커넥션 풀 2에 빈 연결이', '서버 1의 주문이 커밋하거나']);
  assert.equal(lock.nodes.l.sub, '서버 1이 쥠');
  says(pool.captions, ['서버 1의 연결이 모두', '커넥션 풀 1에서 기다립니다']);
  assert.equal(chapter.predict.options.find((option) => option.correct).text, '재고 행의 락에서 기다린다');
});

const PARTS = [['값을 지키기', 1, 4, '무엇을 믿고 고칠까', '트랜잭션, 행·테이블'], ['기다림', 5, 10, '누가 누구를 막나', '락, 행·테이블'], ['범위와 연결', 11, 15, '어디까지 한 묶음인가', '커넥션 풀, 트랜잭션'], ['진단과 설계', 16, 17, '무엇부터 볼까', '전체']];
test('네 묶음은 1장부터 17장까지 빠짐없이 나눈다', () => {
  const rows = PARTS.map(([name, from, to, ask, where]) => [`${name}, ${from}${to - from === 1 ? '·' : '~'}${to}장`, ask, where]);
  assert.deepEqual(tableOf('이 책의 장들은 무엇을 맡을까?'), { columns: ['묻는 것', '주로 보는 구간'], rows });
  PARTS.forEach(([, from], i) => assert.equal(from, i ? PARTS[i - 1][2] + 1 : 1));
  assert.ok(Math.max(...files.keys()) <= PARTS.at(-1)[2]);
  says(figureOf('이 책의 장들은 무엇을 맡을까?').note, ['7·8·10·11장은 새 장면에서']);
});

// 증상의 말, 먼저 볼 구간, 그 장의 제목이나 증상에 있는 말
const SYMPTOMS = [
  ['목록과 합계가 다름', '트랜잭션', '합계'], ['다 팔렸는데 재고가 남음', '행·테이블', '남아'], ['구매 한도를 넘김', '행·테이블', '2개까지'],
  ['규칙을 지켜도 40001', '트랜잭션', '40001'], ['상관없는 저장이 멈춤', '락', '상관없는'], ['서로 기다리다 40P01', '락', '40P01'],
  ['한 번 눌렀는데 두 건', '행·테이블', '한 번 눌렀는데'], ['주문만 있고 작업 없음', '트랜잭션', '메일 작업'], ['인기 상품만 밀림', '락', '인기 상품'],
  ['컬럼 더하다 조회 멈춤', '락', '컬럼 하나를'], ['취소됐는데 재고 줄어듦', '트랜잭션', '취소됐는데'], ['남의 수정이 사라짐', '서버', '수정이 사라'],
  ['결제사가 느리면 다 멈춤', '커넥션 풀', '결제사가 느린'], ['배포 때 DB에 못 붙음', '커넥션 풀', '배포 때 DB에'], ['남의 시간 제한에 걸림', '커넥션 풀', '남의 시간 제한'],
];
test('증상 표는 그 장의 증상, 구간과 맞는다', () => {
  assert.deepEqual(tableOf('이 증상은 몇 장에서 다룰까?'), { columns: ['먼저 볼 구간', '장'], rows: SYMPTOMS.map(([label, where], i) => [label, where, String(i + 1)]) });
  SYMPTOMS.forEach(([label, where, word], i) => {
    const found = other(i + 1);
    if (!found) return;
    assert.ok(found.place.includes(where), `${label}: ${i + 1}장의 구간은 ${found.place}`);
    assert.ok(`${found.title} ${found.symptom}`.includes(word), `${label}: ${i + 1}장의 증상에 없음`);
  });
  says(figureOf('이 증상은 몇 장에서 다룰까?').note, ['기다리는 까닭이 섞였으면 16장의 순서로', '17장은 모두']);
});

test('진단 순서의 오류 코드와 장은 그 장의 내용과 맞는다', () => {
  const [values, errors, slow] = blocks.find((block) => block.steps).steps.map((step) => step.judge);
  says(values, ['사라졌으면 2·12장', '넘었으면 3장', '두 건이면 7장', '남았으면 11·13장', '없으면 8장']);
  says(errors, ['`40001`은 4장', '`40P01`은 6장', '`55P03`은 5·6·10장', '`53300`은 14장']);
  says(slow, ['있으면 11·13·14장', '몰렸으면 9장', '멈췄으면 5장', '모두 멈췄으면 10장']);
  for (const [number, code] of [[4, '40001'], [6, '40P01'], [5, '55P03'], [6, '55P03'], [10, '55P03'], [14, '53300']]) mentions(number, [code]);
  says(blocks.find((block) => block.steps).steps.map((step) => step.symptom), ['1. 값이', '2. 오류로', '3. 느리면']);
});

test('본문이 가리키는 장은 그 내용을 다룬다', () => {
  const POINTERS = [
    [0, '이어 쓸 때 씁니다(7장)', 7, 'SAVEPOINT'], [0, '구간에 넣습니다(15장)', 15, 'PgBouncer'], [2, '10개를 봅니다(1장)', 1, 'REPEATABLE READ'],
    [2, '함께 기다립니다(9장)', 9, '디스크'], [3, '비교는 2장에', 2, 'FOR UPDATE'], [3, '경우는 3장에', 3, '서로 다른 행'],
    [4, '차례로 기다립니다(9장)', 9, '차례'], [5, '나가지 않았습니다(8·13장)', 8, '커밋'], [5, '나가지 않았습니다(8·13장)', 13, '커밋'], [5, '줄이기로 했습니다(9장)', 9, '락'], [5, '일을 1장에서', 1, '합계'],
  ];
  for (const [section, sentence, number, word] of POINTERS) {
    says(chapter.sections[section], [sentence]);
    mentions(number, [word]);
  }
  const wal = JSON.parse(readFileSync(new URL('../../content/postgresql/' + readdirSync(new URL('../../content/postgresql/', import.meta.url)).find((name) => name.startsWith('09-')), import.meta.url), 'utf8'));
  says(chapter.sections[2], ['PostgreSQL 권 9장에']);
  assert.match(JSON.stringify(wal), /커밋/);
});

test('연습 문제가 가리키는 장', () => {
  assert.deepEqual(chapter.practice.options.map((option) => option.label), ['커넥션 풀(11·13·14장)', '행 락(5·6·9장)', '트랜잭션의 범위(11·13장)', '읽고 저장한 값(2·3장)']);
  assert.deepEqual(chapter.practice.cases.map((item) => Object.keys(item.judge).find((id) => item.judge[id].fit === 'best')), ['pool', 'lock', 'scope', 'value']);
});

test('다섯 구간의 표는 이 책의 길, 애니메이션의 칸과 같은 이름을 쓴다', () => {
  const { path } = JSON.parse(readFileSync(new URL('book.json', CONTENT), 'utf8'));
  const WATCH = ['앱의 코드와 메모리에 든 값', '연결을 빌리고 돌려주는 때', '한 묶음의 범위, 읽는 값의 시점', '누가 누구를 기다리는지', '저장된 값과 제약'];
  assert.deepEqual(tableOf('다섯 구간에서는 저마다 무엇을 볼까?'), { columns: ['보는 것'], rows: path.map((name, i) => [name, WATCH[i]]) });
  const nodes = chapter.animation.nodes.map((node) => node.label.replace(/ \d$/, '')).filter((name) => name !== '연결 중계');
  assert.deepEqual([...new Set(nodes)], path);
});
