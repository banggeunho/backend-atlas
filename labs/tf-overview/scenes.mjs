// 원고의 코드를 한 줄씩 고치며 Terraform이 세운 계획을 센다. 호스트에서 돌린다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tf-common/lab.mjs';

const SHOP = openChapter('infra-code/00-overview').codeOf('작은 가게의 자원');
const swap = (from, to) => {
  if (!SHOP.includes(from)) throw new Error(`원고에 없음: ${from}`);
  return SHOP.replaceAll(from, to);
};
export const EDITS = [
  ['한도를 200번으로', swap('100번', '200번')],
  ['주석을 더함', `# 가게의 자원\n${SHOP}`],
  ['DB의 암호화를 켬', swap('암호화=끔', '암호화=켬')],
  ['DB의 이름표를 바꿈', swap('"orders_db"', '"order_db"')],
  ['큐에서 결제를 뺌', swap('"결제", ', '')],
  ['DB를 코드에서 뺌', SHOP.replace(/resource "local_file"[^}]*}\n/, '')],
];
const KINDS = ['create', 'update', 'delete'];
export const tally = (plan) => KINDS.map((kind) => plan.resource_changes.filter(({ change }) => change.actions.includes(kind)).length);

export const T1 = () => {
  const lab = startLab('node-pg-tf-overview');
  try {
    const desk = lab.desk('shop');
    desk.write({ 'main.tf': SHOP });
    desk.init(); desk.plan(); desk.apply();
    return EDITS.map(([name, text]) => {
      desk.write({ 'main.tf': text });
      return [name, ...tally(desk.plan()).map(String)];
    });
  } finally { lab.stop(); }
};
