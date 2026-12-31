// 자원을 번호와 이름으로 가리킬 때, 같은 고침이 계획에서 무엇이 되는지 센다. 호스트에서 돌린다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, startLab } from '../tf-common/lab.mjs';

const book = openChapter('infra-code/03-addresses');
const BY = { number: book.codeOf('번호로 가리키는 큐 넷'), name: book.codeOf('이름으로 가리키는 큐 넷') };
const MOVED = book.codeOf('번호에서 이름으로 옮겼다고 적기');

const withDesk = (work) => {
  const lab = startLab('node-pg-tf-addresses');
  let count = 0;
  const fresh = (code) => {
    const desk = lab.desk(`shop${count += 1}`);
    desk.write({ 'main.tf': code });
    desk.init(); desk.plan(); desk.apply();
    return desk;
  };
  try { return work(fresh); } finally { lab.stop(); }
};
const KINDS = ['만듦', '고침', '지움', '지우고 만듦'];
const tally = (plan) => {
  const words = Object.values(changesOf(plan));
  const parts = KINDS.map((kind) => [kind, words.filter((word) => word === kind).length]).filter(([, n]) => n);
  return parts.map(([kind, n]) => `${kind} ${n}`).join(', ') || '없음';
};
const EDITS = [
  ['맨 뒤에 하나를 더함', (code) => code.replace('"mail",', '"mail", "sms",')],
  ['맨 앞에 하나를 더함', (code) => code.replace('"orders",', '"audit", "orders",')],
  ['둘째를 뺌', (code) => code.replace(' "refunds",', '')],
  ['적은 순서만 바꿈', (code) => code.replace('"orders", "refunds",', '"refunds", "orders",')],
];
export const T1 = () => withDesk((fresh) => EDITS.map(([name, edit]) => [name, ...[BY.number, BY.name].map((code) => {
  const desk = fresh(code);
  desk.write({ 'main.tf': edit(code) });
  return tally(desk.plan());
})]));

const single = (address) => `resource "terraform_data" "${address}" {\n  triggers_replace = "orders"\n}\n`;
const inModule = { 'main.tf': 'module "queue" {\n  source = "./queue"\n}\n', 'queue/main.tf': single('main') };
const moved = (from, to) => `moved {\n  from = ${from}\n  to   = ${to}\n}\n`;
const MOVES = [
  ['이름을 고침', single('old'), { 'main.tf': single('new') }, moved('terraform_data.old', 'terraform_data.new')],
  ['모듈 안으로 옮김', single('main'), inModule, moved('terraform_data.main', 'module.queue.terraform_data.main')],
  ['번호에서 이름으로', BY.number, { 'main.tf': BY.name }, MOVED],
];
export const T2 = () => withDesk((fresh) => MOVES.map(([name, before, after, note]) => [name, ...['', note].map((extra) => {
  const desk = fresh(before);
  desk.write({ ...after, 'moved.tf': extra });
  desk.init();
  return tally(desk.plan());
})]));
