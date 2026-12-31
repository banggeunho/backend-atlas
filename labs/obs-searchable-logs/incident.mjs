// 같은 요청 1,000건을 문장 로그와 끝의 한 줄로 남기고, 질문마다 센 수를 견준다.
import { seeded } from '../collect-common/random.mjs';

const COUNT = 1000;
const timeout = () => Object.assign(new Error('쿠폰 서버: 시간 초과'), { code: 'COUPON_TIMEOUT' });
const missing = () => Object.assign(new Error('DB: 연결 끊김'), { code: 'DB_CLOSED' });
const wrap = (message, cause) => new Error(message, { cause });

// words는 문장 로그의 줄, summarize는 원고의 함수
export const replay = async (summarize, words) => {
  const random = seeded(43);
  const truth = { failed: 0, timeout: 0, app: 0 };
  const attempt = () => {
    const roll = random();
    if (roll < 0.25) throw timeout();
    if (roll < 0.27) throw missing();
  };
  const lookUp = () => {
    for (let left = 1; ; left -= 1) {
      try { return attempt(); } catch (error) {
        words.push(`ERROR 쿠폰 조회 실패: ${error.message}`);
        if (left === 0 || error.code !== 'COUPON_TIMEOUT') throw error;
      }
    }
  };
  const readOrder = () => {
    try { return lookUp(); } catch (error) {
      words.push('ERROR 주문 조회 실패: 쿠폰 조회 실패');
      throw wrap('주문 조회 실패', error);
    }
  };
  for (let id = 1; id <= COUNT; id += 1) {
    const appVersion = random() < 0.3 ? '4.2' : '4.1';
    words.push(`INFO 요청 받음 앱 ${appVersion}`);
    const work = async (line) => { line.orderId = id; readOrder(); return { status: 200 }; };
    await summarize({ route: '/orders/:id', appVersion }, work).then(() => words.push('INFO 요청 끝'), (error) => {
      words.push('ERROR 주문 실패: 요청 실패');
      truth.failed += 1;
      truth.timeout += error.cause.code === 'COUPON_TIMEOUT' ? 1 : 0;
      truth.app += appVersion === '4.2' ? 1 : 0;
    });
  }
  return truth;
};
const having = (lines, ...parts) => lines.filter((line) => parts.every((part) => line.includes(part))).length;
export const askWords = (lines) => [having(lines, 'ERROR'), having(lines, '시간 초과'), having(lines, 'ERROR', '앱 4.2')];
export const askFields = (lines) => {
  const failed = lines.filter(({ status }) => status >= 500);
  return [failed.length, failed.filter(({ errorCode }) => errorCode === 'COUPON_TIMEOUT').length, failed.filter(({ appVersion }) => appVersion === '4.2').length];
};
