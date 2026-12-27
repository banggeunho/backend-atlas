import { createInterface } from 'node:readline';

// --trace-gc 기록에서 종류마다 횟수, 정리 앞뒤의 힙, 멈춘 시간을 뽑는다.
const LINE = /\s(\d+) ms: (?:Incremental )?(Scavenge|Mark-Compact)[^\d]*([\d.]+) \(([\d.]+)\) -> ([\d.]+) \(([\d.]+)\) MB, pooled: [\d.]+ MB, ([\d.]+) \/ [\d.]+ ms/;

export const parseLine = (line) => {
  const found = LINE.exec(line);
  if (!found) return null;
  const [, at, kind, before, , after, , pause] = found;
  return { at: Number(at), kind, before: Number(before), after: Number(after), pause: Number(pause) };
};

const main = async () => {
  const events = [];
  for await (const line of createInterface({ input: process.stdin })) {
    const event = parseLine(line);
    if (event) events.push(event);
  }
  for (const kind of ['Scavenge', 'Mark-Compact']) {
    const some = events.filter((event) => event.kind === kind);
    const pauses = some.map((event) => event.pause);
    console.log(kind, some.length, '합', pauses.reduce((a, b) => a + b, 0).toFixed(1), '최대', Math.max(0, ...pauses));
  }
  events.filter((event) => event.kind === 'Mark-Compact')
    .forEach(({ at, before, after, pause }) => console.log(`${at}ms ${before} -> ${after} (${pause}ms)`));
};
if (import.meta.main) await main();
