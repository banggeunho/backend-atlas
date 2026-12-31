// Chrome에서 본 결과(result.json)를 표의 줄로 바꾼다
import { readFileSync } from 'node:fs';

const { slots, csp } = JSON.parse(readFileSync(new URL('./result.json', import.meta.url), 'utf8'));
const short = { '실행 안 됨, 글이 바뀜': '글이 바뀜' };
const line = (label, cells) => [label, ...cells.map((cell) => short[cell] ?? cell)];
export const T1 = () => [
  line('화면의 글', slots.text),
  line('입력 칸의 값', slots.attribute),
  line('링크의 주소', slots.link.map((cell, at) => (at === 2 ? '갈 곳 없는 링크' : cell))),
  line('스크립트 안의 데이터', slots.script),
];
export const T2 = () => [
  line('글에 끼어든 이벤트 코드', csp.handler),
  line('끼어든 다른 서버의 스크립트', csp.foreign),
  line('우리가 넣은 스크립트', csp.ours),
];
