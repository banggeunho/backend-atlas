// boot.sh가 켠 컨테이너 안에서 정산 프로그램이 몇 번 시작했고 어떻게 됐는지 한 줄로 낸다.
import { pathToFileURL } from 'node:url';
import { journal, show } from './systemd.mjs';

// systemd가 "시작을 마침"을 적을 때 붙이는 번호(sd-messages.h의 SD_MESSAGE_UNIT_STARTED)
export const STARTED = '39f53479d3a045ac8e11786248231fbf';

const NAMES = {
  'as-is': '그대로',
  'no-limit': '횟수 제한 끔',
  interval: '간격 5초',
  notify: 'DB가 준비를 알림',
  retry: '프로그램이 재시도',
  final: '팀이 고른 설정',
  'fast-db': 'DB가 1초 만에 준비',
  'slow-fail': '2.5초 뒤에 실패',
};
const seconds = (value) => (value === undefined ? '-' : `${value.toFixed(1)}초`);

// zero는 systemd가 DB를 띄우기 시작한 때다.
export const summarize = (settle, zero, active) => {
  if (!(zero > 0)) throw new Error('DB를 띄운 기록이 없음');
  const starts = settle.filter((e) => e.id === STARTED).map((e) => e.at - zero);
  const connected = settle.find((e) => e.text === 'DB에 연결됨');
  return {
    starts: starts.length,
    last: starts.at(-1),
    connected: connected && connected.at - zero,
    state: active === 'active' ? '실행 중' : `꺼짐(${active})`,
  };
};

const main = (name) => {
  const settle = journal('settle');
  const { ActiveState } = show('settle', 'ActiveState');
  const { InactiveExitTimestampMonotonic: zero } = show('db', 'InactiveExitTimestampMonotonic');
  const row = summarize(settle, Number(zero) / 1e6, ActiveState);
  console.log([NAMES[name] ?? name, `${row.starts}번`, seconds(row.last), row.state, seconds(row.connected)].join('\t'));
  if (process.env.DETAIL) for (const e of settle) console.log(`  ${e.at.toFixed(3)} ${e.text}`);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv[2]);
