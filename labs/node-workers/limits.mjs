import { createPool } from './pool.mjs';

// 워커 하나가 자기 힙 한도를 넘겨도 나머지 일과 메인 스레드가 이어지는지 본다.
const pool = createPool({
  file: new URL('./hungry-worker.mjs', import.meta.url),
  size: 2,
  resourceLimits: { maxOldGenerationSizeMb: 64 },
});
const failed = await pool.run('fill').catch((error) => `${error.code}: ${error.message}`);
console.log(`힙을 채운 일\t${failed}`);
console.log(`다른 일\t${await pool.run('ok')}`);
await pool.close();
