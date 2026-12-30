// 네 파일을 네 가지로 확인한다. ‘다시 만듦’은 픽셀을 펼쳐 새 파일로 쓴다.
import { redraw, SIGN, smallPng } from './png.mjs';

const page = Buffer.from('<!doctype html><script>run()</script>');
const wide = smallPng(8, 8);
wide.writeUInt32BE(50_000, 16);
wide.writeUInt32BE(50_000, 20);
export const files = {
  '진짜 사진': { name: 'a.png', type: 'image/png', body: smallPng(640, 480) },
  '이름만 바꾼 HTML': { name: 'a.png', type: 'image/png', body: page },
  '사진 뒤에 HTML을 붙임': { name: 'a.png', type: 'image/png', body: Buffer.concat([smallPng(640, 480), page]) },
  '5만 × 5만 화소': { name: 'a.png', type: 'image/png', body: wide },
};
const word = (ok) => (ok ? '통과' : '거절');
export const remake = (body, { sizeOf, fits }) => {
  const size = sizeOf(body);
  if (!fits(size)) throw new Error('너무 넓음');
  return redraw(body, size);
};
export const T1 = (tools) => Object.entries(files).map(([label, { name, type, body }]) => {
  const made = (() => { try { return remake(body, tools); } catch { return null; } })();
  return [label, word(name.endsWith('.png')), word(type === 'image/png'), word(body.subarray(0, 8).equals(SIGN)),
    made === null ? '거절' : made.length === body.length ? '통과' : '사진만 남음'];
});
