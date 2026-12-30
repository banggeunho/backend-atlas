// 사용: node dump.mjs <실습의 scenes.mjs>  장면의 표를 JSON 한 줄로 낸다. 원고를 만들 때 쓴다.
import { resolve } from 'node:path';
import { startSearch } from './lab.mjs';

const scenes = await import(resolve(process.argv[2]));
const search = await startSearch();
try {
  await scenes.prepare?.(search);
  const tables = {};
  for (const [name, make] of Object.entries(scenes).filter(([key]) => /^T\d$/.test(key))) tables[name] = await make(search);
  console.log(JSON.stringify(tables));
} finally {
  search.stop();
}
