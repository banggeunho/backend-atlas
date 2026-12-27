import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkChapter, findPrivateWords } from '../src/schema.mjs';

const chapter = () => JSON.parse(readFileSync('content/network/04-idle-timeout-502.json', 'utf8'));
const broken = (change) => {
  const value = chapter();
  change(value);
  return checkChapter(value).join('\n');
};

test('시범 장은 형식을 지킨다', () => assert.deepEqual(checkChapter(chapter()), []));

test('빠진 항목과 넘친 글자 수를 알려 준다', () => {
  assert.match(broken((c) => { c.conclusion = ''; }), /conclusion: 비어 있음/);
  assert.match(broken((c) => { c.sections[0].blocks[1].figure.note = '가'.repeat(171); }), /상한 170자/);
  assert.match(broken((c) => { c.sections = c.sections.slice(0, 2); }), /sections: 2개/);
});

test('없는 노드를 잇는 선과 없는 참여자를 찾아낸다', () => {
  assert.match(broken((c) => { c.sections[0].blocks[1].figure.diagram.edges[0].to = 'ghost'; }), /없는 노드 ghost/);
  assert.match(broken((c) => { c.animation.states[0].events[0].to = 'ghost'; }), /없는 참여자 ghost/);
});

test('개념 카드는 두 장부터 받고 한 장이면 거절한다', () => {
  const keepCards = (limit) => (c) => {
    let kept = 0;
    c.sections.forEach((s) => { s.blocks = s.blocks.filter((b) => !b.card || (kept += 1) <= limit); });
  };
  assert.doesNotMatch(broken(keepCards(2)), /개념 카드/);
  assert.match(broken(keepCards(1)), /개념 카드: 1개/);
});

test('화살표가 사라지는 상태 id를 거절한다', () => {
  assert.match(broken((c) => { c.animation.states[0].id = '502 배포'; }), /공백이 있음 "502 배포"/);
  assert.match(broken((c) => { delete c.animation.states[0].id; }), /상태 id가 비었거나/);
});

test('같은 질문에 답하는 그림을 거절한다', () => {
  assert.match(broken((c) => { c.sections[2].blocks[1].figure.answers = c.sections[0].blocks[1].figure.answers; }), /같은 질문/);
});

test('비공개 낱말은 대소문자와 관계없이 찾는다', () => {
  assert.equal(findPrivateWords('hello ACME', ['acme']).length, 1);
});

test('비교 표의 빠진 칸을 찾아낸다', () => {
  const table = { type: 'table', label: '비교', columns: ['하나', '둘'], rows: [{ label: '방법', cells: ['값'] }] };
  assert.match(broken((c) => { c.sections[0].blocks[1].figure.diagram = table; }), /칸 수가 열 수와 다름/);
});

test('선택 연습은 상황마다 모든 선택지를 판정하고 가장 알맞은 답은 하나다', () => {
  assert.match(broken((c) => { delete c.practice.cases[0].judge.off; }), /off의 판정이 없음/);
  assert.match(broken((c) => { c.practice.cases[0].judge.off.fit = 'best'; }), /가장 알맞은 선택은 하나/);
});

test('장의 위치는 책의 경로 안에 있어야 한다', () => {
  assert.match(checkChapter({ ...chapter(), place: ['달'] }, { path: ['서버'] }).join('\n'), /경로에 없는 위치 달/);
});
