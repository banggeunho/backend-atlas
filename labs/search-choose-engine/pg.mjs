// 호스트에서 PostgreSQL을 띄우고 두 표를 받는다. 직접 부르면 JSON 한 줄로 낸다.
import { pathToFileURL } from 'node:url';
import { startLab } from '../tx-common/lab.mjs';

export const open = () => startLab({ name: 'node-pg-tx-search-choose' });
export const tables = (lab) => lab.run('search-choose-engine/run.mjs');
const main = async () => {
  const lab = await open();
  try { console.log(JSON.stringify(await tables(lab))); } finally { lab.stop(); }
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
