// PostgreSQL 옆의 컨테이너 안에서 두 표를 만들고, bigint를 드라이버가 무엇으로 주는지 적는다.
import { report, session } from '../tx-common/session.mjs';
import { T1, T2 } from './scenes.mjs';

const main = await session('main');
const { big, small, made } = await main.one("SELECT 9007199254740993::bigint AS big, 7::int AS small, uuid_extract_timestamp(uuidv7()) AS made");
report({ T1: T1(), T2: await T2(main), read: [big, small], made: Math.abs(Date.now() - made.getTime()) < 60_000 });
process.exit(0);
