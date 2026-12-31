// 사진 한 장을 줄이는 일을 흉내 낸다. 파일을 읽고 푸는 대신 픽셀을 지어내고, 세 크기로 줄이는 계산은 실제로 한다.
const CHANNELS = 4;
const WIDTHS = [1_600, 800, 320];
const ROUNDS = Number(process.env.ROUNDS ?? 1);

export const bytesOf = ({ width, height }) => width * height * CHANNELS;

const decode = (pixels, seed) => {
  const words = new Uint32Array(pixels.buffer);
  for (let i = 0; i < words.length; i += 1) words[i] = (i * 2_654_435_761 + seed) >>> 0;
};

const averageAt = (pixels, width, left, top, step) => {
  let sum = 0;
  for (let y = top; y < top + step; y += 1) {
    const row = y * width;
    for (let x = left; x < left + step; x += 1) sum += pixels[(row + x) * CHANNELS];
  }
  return sum / (step * step);
};

const shrink = (pixels, { width, height }, target) => {
  const step = Math.max(Math.floor(width / target), 1);
  const columns = Math.floor(width / step);
  const rows = Math.floor(height / step);
  const small = new Uint8Array(columns * rows);
  for (let i = 0; i < small.length; i += 1) {
    small[i] = averageAt(pixels, width, (i % columns) * step, Math.floor(i / columns) * step, step);
  }
  return small;
};

// 픽셀을 담을 메모리는 스레드마다 하나를 두고 다시 쓴다. 더 큰 사진이 오면 새로 잡는다.
export const createConverter = (rounds = ROUNDS) => {
  let pixels = new Uint8Array(0);
  return ({ id, width, height }) => {
    const size = bytesOf({ width, height });
    if (pixels.length !== size) pixels = new Uint8Array(size);
    decode(pixels, id);
    const made = [];
    for (let i = 0; i < rounds; i += 1) made.splice(0, Infinity, ...WIDTHS.map((target) => shrink(pixels, { width, height }, target)));
    return { id, sizes: made.map(({ length }) => length) };
  };
};
