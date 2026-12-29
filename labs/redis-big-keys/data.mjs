// 판매자 한 명의 상품 목록. 정한 씨앗의 난수로 만들어 같은 글자가 되풀이되지 않게 한다.
const CHUNK = 1_000;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

export const OLD = 'products:seller7';
export const range = (n, from = 0) => Array.from({ length: n }, (_, i) => from + i);

export const randomOf = (seed) => {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
};
const wordOf = (random, length) => range(length).map(() => LETTERS[Math.floor(random() * LETTERS.length)]).join('');

// 60바이트짜리 JSON. 값이 64바이트를 넘지 않는다.
export const productOf = (random) => {
  const price = 10_000 + Math.floor(random() * 90_000);
  return `{"name":"${wordOf(random, 24)}","price":${price},"stock":${10 + Math.floor(random() * 90)}}`;
};

export const fill = async (client, key, count, seed = 7) => {
  const random = randomOf(seed);
  for (const chunk of range(Math.ceil(count / CHUNK))) {
    const size = Math.min(CHUNK, count - chunk * CHUNK);
    await client.hSet(key, range(size, chunk * CHUNK).flatMap((no) => [String(no), productOf(random)]));
  }
};
// 64바이트를 넘는 값을 넣어, 필드가 적어도 해시 테이블이 되게 한다.
export const fillWide = (client, key, count) => {
  const random = randomOf(11);
  return client.hSet(key, range(count).flatMap((no) => [String(no), wordOf(random, 80)]));
};
// 배열로 한꺼번에 만들면 Node.js 컨테이너의 메모리를 넘으므로 나눠 잇는다.
export const textOf = (length, seed = 13) => {
  const random = randomOf(seed);
  return range(Math.ceil(length / 10_000)).map((at) => wordOf(random, Math.min(10_000, length - at * 10_000))).join('');
};
