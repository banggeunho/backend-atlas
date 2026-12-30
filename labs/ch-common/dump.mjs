// 사용: node dump.mjs <실습의 scenes.mjs>  장면의 표를 JSON 한 줄로 낸다. 원고를 만들 때 쓴다.
import { resolve } from 'node:path';
import { withClickhouse } from './lab.mjs';

const scenes = await import(resolve(process.argv[2]));
console.log(JSON.stringify(await withClickhouse(async (ch) => {
  await scenes.prepare?.(ch);
  const tables = {};
  for (const [name, make] of Object.entries(scenes).filter(([key]) => /^T\d$/.test(key))) tables[name] = await make(ch);
  return tables;
})));
