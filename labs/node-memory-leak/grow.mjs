// 세 서버에 같은 방문을 보내며 정리한 뒤의 힙을 적는다. 사용: node grow.mjs
import { startServer, visitMany } from './client.mjs';

const MIB = 2 ** 20;
const ROUND = 10_000;
for (const MODE of ['leak', 'map', 'fixed']) {
  const { child, port, ask } = await startServer({ MODE });
  await visitMany(port, 2_000);
  for (let round = 0; round <= 4; round += 1) {
    if (round) await visitMany(port, ROUND);
    const { heap, visits, listeners } = await ask({ ask: 'read' });
    console.log([MODE, round * ROUND, (heap / MIB).toFixed(1), visits, listeners].join('\t'));
  }
  child.kill('SIGKILL');
}
