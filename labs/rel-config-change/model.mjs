// 서버 40대가 설정을 5초마다 받아 가는 동안 틀린 설정 하나를 내보내는 모형. 시각의 단위는 초다.
const SERVERS = 40;
const POLL = 5;
const PER_SERVER = 2.5;
const FIXED_AT = 600;

export const GOOD = { no: 41, waitMs: 3000, payUrl: 'https://pay.example' };
export const BAD = {
  broken: '{"no": 42, "waitMs": 3000, "payUrl"',
  absurd: JSON.stringify({ ...GOOD, no: 42, waitMs: 3 }),
  plausible: JSON.stringify({ ...GOOD, no: 42, payUrl: 'https://old-pay.example' }),
};
const works = (settings) => settings !== null && settings.waitMs >= 100 && settings.payUrl === GOOD.payUrl;

// 받은 대로 바꾸는 서버. 읽지 못하면 멈춘다.
export const trusting = () => {
  let now = GOOD;
  const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
  return { take: (text) => { now = parse(text); }, get: () => now };
};

const everyone = { reach: () => SERVERS, stopsItself: false };
// 한 대, 네 대, 모두의 차례로 5분씩. 받은 서버가 30초 이어서 실패하면 스스로 되돌린다.
const slowly = { reach: (second) => (second < 300 ? 1 : second < 600 ? 4 : SERVERS), stopsItself: true };
export const WAYS = { everyone, slowly };

export const spread = ({ reach, stopsItself }, makeServer, bad) => {
  const servers = Array.from({ length: SERVERS }, makeServer);
  // 되돌릴 때는 옛 내용을 새 번호로 보낸다.
  const [good, undo] = [41, 43].map((no) => JSON.stringify({ ...GOOD, no }));
  const letter = (i, second) => {
    if (stopped) return undo;
    return i < reach(second) ? bad : good;
  };
  let [failed, failing, stopped] = [0, 0, false];
  for (let second = 0; second < FIXED_AT; second += 1) {
    const send = (server, i) => ((second + i) % POLL === 0 ? server.take(letter(i, second)) : undefined);
    servers.forEach(send);
    const broken = servers.filter((server) => !works(server.get())).length;
    failed += broken * PER_SERVER;
    failing = broken ? failing + 1 : 0;
    stopped ||= stopsItself && failing >= 30;
  }
  return failed;
};
export const TOTAL = SERVERS * PER_SERVER * FIXED_AT;
