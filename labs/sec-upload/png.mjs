// 시험에 쓸 PNG를 만든다. 흑백 1비트라 넓이에 비해 파일이 아주 작다.
import { crc32, createDeflate, deflateSync, inflateSync } from 'node:zlib';

export const SIGN = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
};
const header = (width, height) => {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 1;
  return data;
};
const wrap = (width, height, packed) => Buffer.concat([SIGN, chunk('IHDR', header(width, height)), chunk('IDAT', packed), chunk('IEND', Buffer.alloc(0))]);

export const smallPng = (width, height) => wrap(width, height, deflateSync(Buffer.alloc((Math.ceil(width / 8) + 1) * height)));

// 펼친 것을 메모리에 두지 않고 만든다
export const widePng = async (width, height) => {
  const deflate = createDeflate({ level: 9 });
  const parts = [];
  deflate.on('data', (part) => parts.push(part));
  const line = Buffer.alloc((Math.ceil(width / 8) + 1) * 100);
  for (let row = 0; row < height; row += 100) {
    if (!deflate.write(line)) await new Promise((ok) => deflate.once('drain', ok));
  }
  await new Promise((ok) => { deflate.once('end', ok); deflate.end(); });
  return wrap(width, height, Buffer.concat(parts));
};
const pixelsOf = (png) => {
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') return png.subarray(at + 8, at + 8 + size);
    at += size + 12;
  }
  return null;
};
// 펼쳐서 얻은 픽셀만으로 새 파일을 쓴다. 적힌 넓이보다 길게 펼쳐지면 멈춘다
export const redraw = (png, { width, height }) => {
  const packed = pixelsOf(png);
  if (!packed) throw new Error('픽셀이 없음');
  const full = (Math.ceil(width / 8) + 1) * height;
  const pixels = inflateSync(packed, { maxOutputLength: full });
  if (pixels.length !== full) throw new Error('픽셀이 모자람');
  return wrap(width, height, deflateSync(pixels));
};
