const CALL = /^(\d+)\s+(\w+)\((.*)$/;
const RESUMED = /^(\d+)\s+<\.\.\. (\w+) resumed>(.*)$/;
const UNFINISHED = '<unfinished ...>';

const TARGETS = [
  { name: '상품 파일', pattern: /data\/catalog/ },
  { name: '주문 파일', pattern: /data\/orders/ },
  { name: '사용자 연결', pattern: /TCP(?:v6)?:\[[^\]\s]*?\]?:3000->/ },
  { name: '결제 연결', pattern: /->[^>]*:3000\]/ },
];

const targetOf = (text) => TARGETS.find(({ pattern }) => pattern.test(text))?.name;

// 스레드가 섞여 실행되면 strace는 호출 하나를 "unfinished"와 "resumed" 두 줄로 나눠 적는다.
const joinCalls = (lines) => {
  const waiting = new Map();
  const calls = [];
  for (const line of lines) {
    const [, resumedThread, , rest] = RESUMED.exec(line) ?? [];
    if (resumedThread) {
      const call = waiting.get(resumedThread);
      if (call) call.text += rest;
      waiting.delete(resumedThread);
      continue;
    }
    const [, thread, name, text] = CALL.exec(line) ?? [];
    if (!thread) continue;
    const call = { thread, name, text };
    calls.push(call);
    if (text.includes(UNFINISHED)) waiting.set(thread, call);
  }
  return calls;
};

// 우리가 이름을 붙인 파일과 연결을 다룬 호출만 시작한 순서로 남긴다. EAGAIN은 읽을 것이 아직 없다는 답이라 뺀다.
export const readCalls = (log, mainThread) =>
  joinCalls(log.split('\n'))
    .filter(({ text }) => !text.includes('EAGAIN'))
    .map(({ thread, name, text }) => ({ thread: thread === String(mainThread) ? '메인' : '작업', name, target: targetOf(text) }))
    .filter(({ target }) => target);
