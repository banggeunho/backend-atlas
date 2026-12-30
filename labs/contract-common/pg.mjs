// 호스트에서 PostgreSQL을 띄우고 장의 표를 받는다. 직접 부르면(node pg.mjs time) JSON 한 줄로 낸다.
import { pathToFileURL } from 'node:url';
import { startLab } from '../tx-common/lab.mjs';

export const open = (slug) => startLab({ name: `node-pg-tx-contract-${slug}` });
export const tables = (lab, slug) => lab.run(`contract-${slug}/run.mjs`);
const main = async (slug) => {
  const lab = await open(slug);
  try { console.log(JSON.stringify(await tables(lab, slug))); } finally { lab.stop(); }
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2]);
