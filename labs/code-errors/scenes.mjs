// 결제사가 거절하거나 답하지 않을 때, 오류를 다루는 방법마다 손님의 답과 남은 기록을 견준다.
import { spawnSync } from 'node:child_process';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/07-errors');
export const { Known, pay, Unsure } = await book.evaluate('아는 실패로 바꾸기', {}, ['Known', 'pay', 'Unsure']).catch(() => ({}));
export const { answer } = await book.evaluate('답과 기록을 한 곳에서', { Known, Unsure }, ['answer']).catch(() => ({}));

const coded = (code) => Object.assign(new Error(code), { code });
export const payer = (code) => ({ charge: async () => { if (code) throw coded(code); return { id: 'p1' }; } });

// 저마다 다르게 다룬 주문 코드. 답은 손님이 본 것이다.
const HANDLERS = {
  '삼키고 이어 감': async (p) => { try { await p.charge(); } catch { /* 나중에 고치기로 함 */ } return { said: '주문됨', logs: [] }; },
  '모두 같은 오류로 바꿈': async (p) => { try { await p.charge(); return { said: '주문됨', logs: [] }; } catch { return { said: '잠시 뒤 다시', logs: ['결제 실패'] }; } },
  '나눠서 던짐': async (p) => {
    const logs = [];
    try { await pay({ id: 'o1' }, p); return { said: '주문됨', logs }; } catch (error) {
      const { status, code } = answer(error, (line) => logs.push(...line.causes));
      return { said: `${status} ${code}`, logs };
    }
  },
};
export async function T1() {
  const rows = [];
  for (const [label, work] of Object.entries(HANDLERS)) {
    const [limit, down] = [await work(payer('LIMIT')), await work(payer('ETIMEDOUT'))];
    rows.push([label, limit.said, down.said, down.logs.at(-1) ?? '없음']);
  }
  return rows;
}

const JOBS = `const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let ended = 0;
const mail = async () => { await wait(10); throw new Error('메일 서버가 멈춤'); };
const push = async () => { await wait(30); ended += 1; };`;
const WAYS = [
  ['Promise.all을 기다림', "try { await Promise.all([mail(), push(), push()]); } catch { out('오류를 받음'); }"],
  ['allSettled를 기다림', "const got = await Promise.allSettled([mail(), push(), push()]); out(got.filter((one) => one.status === 'rejected').length + '개 실패로 받음');"],
  ['기다리지 않음', "mail(); push(); push(); out('모름');"],
];
export const T2 = () => WAYS.map(([label, code]) => {
  const script = `${JOBS}\nconst out = (said) => console.log(JSON.stringify([said, ended + '개']));\n${code}\nawait wait(100);`;
  const { stdout, status } = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 10_000 });
  return [label, ...JSON.parse(stdout.trim()), status === 0 ? '계속 돎' : '꺼짐'];
});
