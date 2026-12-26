// docker events의 한 줄: <나노초> <동작> <signal> <exitCode>. 없는 값은 -로 적는다.
export const parseEvents = (lines) => {
  const events = lines.map((line) => line.split(' ')).map(([nano, action, signal, code]) => ({ at: Number(BigInt(nano) / 1_000_000n), action, signal, code }));
  const killed = (number) => events.find(({ action, signal }) => action === 'kill' && signal === number);
  const died = events.find(({ action }) => action === 'die');
  if (!killed('15') || !died) throw new Error(`SIGTERM이나 종료 기록이 없음: ${lines.join(' | ')}`);
  return { termAt: killed('15').at, killAt: killed('9')?.at ?? null, diedAt: died.at, code: Number(died.code) };
};

export const parseRequests = (lines) =>
  lines
    .filter((line) => line.startsWith('request '))
    .map((line) => line.split(' '))
    .map(([, startedAt, endedAt, result]) => ({ startedAt: Number(startedAt), endedAt: Number(endedAt), result }));

const RESULTS = ['ok', 'cut', 'refused'];

export const summarize = ({ termAt, diedAt, killAt, code }, requests) => {
  const unknown = requests.filter(({ result }) => !RESULTS.includes(result));
  if (!requests.length || unknown.length) throw new Error(`예상하지 못한 요청 결과: ${JSON.stringify(unknown)}`);
  const count = (result) => requests.filter((request) => request.result === result).length;
  return {
    seconds: (diedAt - termAt) / 1_000,
    code,
    forced: killAt !== null,
    after: requests.filter(({ startedAt, result }) => startedAt > termAt && result !== 'refused').length,
    ok: count('ok'),
    cut: count('cut'),
  };
};

// 요청이 하나뿐인 실험. 서버에 닿지 못했으면 아무것도 확인하지 못한 것이다.
export const onlyResult = (requests) => {
  const [request] = requests;
  if (requests.length !== 1 || !['ok', 'cut'].includes(request.result)) throw new Error(`요청 하나가 끝나거나 끊긴 기록이 아님: ${JSON.stringify(requests)}`);
  return request.result === 'ok' ? '끝남' : '끊김';
};
