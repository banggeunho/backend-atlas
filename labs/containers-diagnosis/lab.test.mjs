import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { EVENTS, cutAt, cutPerTask } from './cut.mjs';

const traffic = { requestSeconds: 25, delaySeconds: 10, perMinute: 6 };

describe('빠지는 태스크에서 끊기는 요청', () => {
  test('태스크 하나에서 평균 1.5건이 끊긴다', () => assert.equal(cutPerTask(traffic), 1.5));
  test('네 번의 502 건수와 합계', () => {
    const cuts = EVENTS.map((e) => cutAt(e, traffic));
    assert.deepEqual(cuts, [12, 3, 3, 6]);
    assert.equal(cuts.reduce((a, b) => a + b), 24);
  });
  test('지연이 요청보다 길면 끊기지 않는다', () => assert.equal(cutPerTask({ ...traffic, delaySeconds: 30 }), 0));
  test('축소 뒤 네 개가 남아 되돌리기에서 넷이 빠진다', () => assert.equal(8 - EVENTS[1].leaving - EVENTS[2].leaving, EVENTS[3].leaving));
});

// 아래부터는 원고의 숫자가 위의 계산과 같은지 본다. 원고만 고쳐도 실패해야 한다.
const chapter = JSON.parse(readFileSync(new URL('../../content/containers/10-diagnosis.json', import.meta.url)));
const blocks = chapter.sections.flatMap((section) => section.blocks);
const prose = JSON.stringify(chapter);
const has = (...phrases) => phrases.forEach((phrase) => assert.ok(prose.includes(phrase), `원고에 없음: ${phrase}`));
const VERSION = { old: '옛 버전', new: '새 버전' };
const clock = (at) => at.replace(/^14:0?(\d+)$/, '2시 $1분');

describe('원고와 대조', () => {
  const cuts = EVENTS.map((e) => cutAt(e, traffic));

  test('네 번의 기록을 모은 표', () => {
    const { output } = blocks.find((b) => b.experiment).experiment;
    const expected = EVENTS.map((e, i) =>
      [e.at, e.what, `${VERSION[e.version]} ${e.leaving}개`, `${cuts[i]}건`, `${cuts[i] / e.leaving}건`]);
    assert.deepEqual(output.split('\n').slice(1).map((line) => line.split('\t')), expected);
  });
  test('상황의 시각과 건수', () => {
    const story = chapter.situation.story.join(' ');
    const [first, second, third, last] = EVENTS.map((e) => clock(e.at));
    [`${first}에 502 응답이 ${cuts[0]}건`, `${second}과 ${third}에 ${cuts[1]}건씩`, `${last}에 502가 ${cuts[3]}건 더`]
      .forEach((phrase) => assert.ok(story.includes(phrase), phrase));
    ['2시 4분에 완료됐습니다', '2시 45분에 이전 버전으로'].forEach((phrase) => assert.ok(story.includes(phrase), phrase));
    has('14시 시작, 14시 4분 완료', `2시 20분과 36분에도 났습니다`, '새 코드 탓이라면 14시 3분이');
    const facts = Object.fromEntries(chapter.situation.facts.map((f) => [f.label, f.value]));
    assert.equal(facts['502 응답'], `네 번에 걸쳐 ${cuts.reduce((a, b) => a + b)}건`);
    assert.equal(facts['되돌린 뒤'], `${cuts[3]}건이 또 남`);
  });
  test('6절의 설명', () => {
    const total = cuts.reduce((a, b) => a + b);
    has(`지표를 보니 ${total}건 모두`, `이 팀은 미리 켜 두었고 ${total}건이`, `맞춰 보니, ${total}건은 모두`, `${clock(EVENTS[0].at)}의 ${cuts[0]}건은 옛 버전`);
    has(`평소에는 **${traffic.requestSeconds}초**쯤`, `**${traffic.delaySeconds}초**로 줄여 두었습니다`);
    has(`${traffic.requestSeconds} − ${traffic.delaySeconds} = ${traffic.requestSeconds - traffic.delaySeconds}초`, `평균 **${cutPerTask(traffic)}건**`);
    has(`최대 ${30 - traffic.delaySeconds}초를 더`, `${traffic.requestSeconds}초 걸리는 요청을 등록 취소 지연 ${traffic.delaySeconds}초가`, `${cuts[3]}건이 더 났습니다`);
    has(`옛 버전이 빠질 때 난 ${cuts[0]}건`);
  });
  test('지연 10초와 30초의 막대', () => {
    const { states } = blocks.map((b) => b.figure?.diagram).find((d) => d?.label.startsWith('등록 취소 지연과'));
    assert.deepEqual(states.map((s) => s.rows.map((r) => r.value)), [[20, traffic.delaySeconds], [20, 30]]);
    assert.deepEqual(states.map((s) => s.rows.map((r) => r.display)), [['20초', '10초'], ['20초', '30초']]);
  });
  test('건수로 적힌 숫자는 모두 이 기록에서 나온 값', () => {
    const known = [...cuts, 0, 1.5, 24];
    const found = [...prose.matchAll(/([\d.]*\d)건/g)].map(([, value]) => Number(value));
    assert.deepEqual(found.filter((value) => !known.includes(value)), []);
  });
});
