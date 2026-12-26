// 모두 가상의 쇼핑몰을 위한 가정이다. 명령에서 이름=값으로 바꿔 다시 계산한다.
export const DEFAULTS = {
  kr: 400, // 나라별 최대 상품 화면 요청(초당)
  jp: 80,
  us: 20,
  usCaches: 3, // 미국의 요청을 나눠 받는 캐시 수
  ttl: 60, // 상품 화면을 저장하는 시간(초)
  api: 150, // 저장하지 않는 회원·주문 요청(초당)
  perServer: 50, // 서버 한 대가 처리하는 요청(초당)
  zones: 3,
  pay: 12, // 결제 호출(초당)
  payTime: 1.5, // 결제 응답(초)
  payIdle: 300, // 다시 쓰지 않은 연결이 남는 시간(초)
  prices: 100, // 하루에 가격이 바뀌는 상품
};

// 요청의 80%가 인기 상품 2,000개에, 20%가 나머지 18,000개에 고르게 온다.
export const GROUPS = [
  { products: 2_000, share: 0.8 },
  { products: 18_000, share: 0.2 },
];

// caches는 그 나라의 요청을 나눠 받는 캐시 수, rtt는 서울까지의 왕복 시간(ms)이다.
export const COUNTRIES = [
  { id: 'kr', name: '한국', caches: 1, rtt: 10 },
  { id: 'jp', name: '일본', caches: 1, rtt: 40 },
  { id: 'us', name: '미국', caches: DEFAULTS.usCaches, rtt: 180 },
];
export const EDGE_RTT = 20;
export const RENDER_MS = 60;

// 영역 하나가 멈추는 경우를 계산하므로 영역은 둘 이상이어야 한다.
const SMALLEST_COUNT = { zones: 2, usCaches: 1 };

const isAllowed = (name, value) => {
  if (!Object.hasOwn(DEFAULTS, name)) return false;
  if (!Object.hasOwn(SMALLEST_COUNT, name)) return Number.isFinite(value) && value > 0;
  return Number.isInteger(value) && value >= SMALLEST_COUNT[name];
};

const readPair = (arg) => {
  const [name, value, ...rest] = arg.split('=');
  if (rest.length === 0 && isAllowed(name, Number(value))) return [name, Number(value)];
  throw new Error(`${arg}: 이름은 ${Object.keys(DEFAULTS).join(', ')}이고 값은 0보다 큰 수입니다. zones는 2 이상의 정수, usCaches는 1 이상의 정수입니다`);
};

export const readAssumptions = (args) => {
  const pairs = args.map(readPair);
  return { ...DEFAULTS, ...Object.fromEntries(pairs) };
};
