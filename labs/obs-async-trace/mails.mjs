// 메일 1,000통을 묶음으로 보내며 구간을 남기고, 기록만 보고 결제마다 몇 번 시도했는지 답한다.
import { seeded } from '../collect-common/random.mjs';

const [COUNT, SIZE, FAIL] = [1000, 20, 0.08];
const makeIds = () => { let next = 0; return () => `id${next += 1}`; };

// handle(messages, tools)는 구간을 남기고, 실제 전송은 tools.sendMail이 센다.
export const deliver = async (handle) => {
  const [random, newId] = [seeded(42), makeIds()];
  const spans = new Map();
  const tries = new Map();
  const startSpan = (name, fields) => ({ name, spanId: newId(), links: [], ...fields });
  const save = (span) => spans.set(span.spanId, span);
  let queue = Array.from({ length: COUNT }, (_, i) => ({ key: i + 1, attempt: 1, trace: { traceId: `pay${i + 1}`, spanId: `root${i + 1}` } }));
  while (queue.length) {
    const taken = queue.splice(0, SIZE);
    const failed = [];
    const sendMail = async (message) => {
      tries.set(message.key, (tries.get(message.key) ?? 0) + 1);
      if (random() >= FAIL) return;
      failed.push({ ...message, attempt: message.attempt + 1 });
      throw new Error('시간 초과');
    };
    await handle(taken, { startSpan, save, newId, sendMail, readTrace: (message) => message.trace });
    queue = [...queue, ...failed];
  }
  return { spans: [...spans.values()], tries };
};
export const score = ({ spans, tries }) => {
  const seen = Map.groupBy(spans.filter(({ name }) => name === 'mail.send'), ({ traceId }) => traceId);
  const answers = [...tries].map(([key, real]) => ({ real, told: seen.get(`pay${key}`)?.length ?? 0 }));
  const right = answers.filter(({ real, told }) => real === told).length;
  const none = answers.filter(({ told }) => told === 0).length;
  return [right, answers.length - right - none, none];
};
const perMessage = (traceOf) => async (messages, { startSpan, save, sendMail, newId }) => {
  for (const message of messages) {
    await sendMail(message).catch(() => {});
    save(startSpan('mail.send', traceOf(message, messages, newId)));
  }
};
export const WAYS = [
  perMessage((message, messages, newId) => ({ traceId: newId() })),
  perMessage((message, [first]) => ({ traceId: first.trace.traceId })),
  perMessage(({ trace }) => ({ traceId: trace.traceId, spanId: trace.spanId })),
];
