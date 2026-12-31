// 원고의 진단 순서를 코드로 옮긴 것. 장면의 이름은 모른 채 두 번 본 값만으로 원인을 정한다.
const byStage = (stage) => {
  if (stage === '응답') return '닫지 않음(11장)';
  return stage === '결제사 호출' ? '결제 대기(13장)' : null;
};
const onlyOne = (values) => (new Set(values).size === 1 ? values[0] : undefined);

const ABORTED = 'idle in transaction (aborted)';
// 두 번 봐도 그 자리에 있는 세션만 멈춘 것이다. 오류 뒤에는 요청 번호가 사라지므로 상태가 바뀐 때도 함께 견준다.
const stuck = (first, later) => first.sessions.filter((s) => later.sessions.some((x) => x.request === s.request && x.state === s.state && x.state_change === s.state_change));

const withoutLock = (first, later) => {
  const sessions = stuck(first, later);
  if (!sessions.length) return '정상(바쁨)';
  const state = onlyOne(sessions.map((s) => s.state));
  if (state === ABORTED) return '닫지 않음(11장)';
  if (state === 'idle') return '반환하지 않음(11장)';
  if (state !== 'idle in transaction') return '모름';
  return byStage(onlyOne(sessions.map((s) => s.stage))) ?? '연결을 둘씩(14장)';
};
// 풀의 연결은 다시 쓰이므로 pid와 트랜잭션을 연 때가 모두 같아야 같은 맨 앞이다.
const same = (h) => (x) => x.pid === h.pid && x.xact_start === h.xact_start;
const line = (heads, later) => {
  const table = heads.find((h) => h.locks.includes('relation'));
  if (table) return { cause: '테이블 락(10장)' };
  const head = heads.find((h) => later.some(same(h)));
  if (head) return { head };
  return { cause: later.length ? '한 행에 몰림(9장)' : '정상(줄이 풀림)' };
};
const withLock = (heads, later) => {
  if (!heads.length) return '모름';
  const { head, cause } = line(heads, later);
  if (cause) return cause;
  if (head.state === 'active') return '큰 배치(9장)';
  return byStage(head.stage) ?? '연결을 둘씩(14장)';
};

export const diagnose = ([first, later]) => {
  if (first.pool.waiting === 0 && first.locks === 0) return '정상';
  return first.locks ? withLock(first.heads, later.heads) : withoutLock(first, later);
};

// 준비가 없는 서버. 이름과 기록 대신, 그때를 품은 이미 응답한 주문(ended)이 하나로 좁혀지는지만 본다. 못 가르면 null이다.
const oneEnded = (rows) => (rows.every((r) => r.ended === 1) ? '닫지 않음(11장)' : null);
export const diagnoseUnprepared = ([first, later], { accessLog }) => {
  const { head, cause } = first.heads.length ? line(first.heads, later.heads) : {};
  if (cause) return cause;
  const resting = head ? [head] : stuck(first, later);
  if (!resting.length) return '정상(바쁨)';
  if (resting.every((r) => r.state === ABORTED)) return '닫지 않음(11장)';
  const allRest = resting.every((r) => r.state === 'idle in transaction');
  return accessLog && allRest ? oneEnded(resting) : null;
};
