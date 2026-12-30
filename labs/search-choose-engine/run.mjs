// PostgreSQL 옆의 컨테이너 안에서 두 표를 만들어 마지막 줄에 적는다.
import { report, session } from '../tx-common/session.mjs';
import { prepare, T1, T2 } from './scenes.mjs';

const { rows } = await session('search');
await prepare(rows);
report({ T1: await T1(rows), T2: await T2(rows) });
process.exit(0);
