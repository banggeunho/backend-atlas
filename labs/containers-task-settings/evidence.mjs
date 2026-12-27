// docker events 한 줄은 "나노초 동작 신호 종료코드"다. 신호와 종료 사이의 시간을 구한다.
export const readEvents = (raw) => raw.trim().split('\n').filter(Boolean).map((line) => {
  const [nano, action, signal, exitCode] = line.split(' ');
  return { at: Number(BigInt(nano) / 1_000_000n), action, signal, exitCode };
});

export const timeline = (events) => {
  const first = events.find((e) => e.action === 'kill' && e.signal === '15');
  const last = events.find((e) => e.action === 'die');
  return {
    signals: events.filter((e) => e.action === 'kill').map((e) => Number(e.signal)),
    oomEvent: events.some((e) => e.action === 'oom'),
    secondsAfterTerm: first && last ? (last.at - first.at) / 1000 : null,
  };
};

const parse = (line) => { try { return JSON.parse(line); } catch { return null; } };
export const lastJson = (raw) => raw.split('\n').map(parse).filter(Boolean).at(-1) ?? {};
