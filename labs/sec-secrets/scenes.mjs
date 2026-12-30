// lab.test.mjs가 컨테이너 안에서 실행하는 장면. DB 비밀번호를 두 방법으로 바꾸고 연결이 되는지 본다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { pg, report, session } from '../tx-common/session.mjs';

const steps = openChapter('security/16-secrets').codeOf('두 계정을 번갈아 쓰며 바꾸기').split(/^-- (?=\d)/m).filter(Boolean).map((part) => `-- ${part}`);
const admin = await session('admin');
await admin.rows(`
  DROP ROLE IF EXISTS shop_a, shop_b;
  CREATE ROLE shop_a LOGIN PASSWORD 'old';
  CREATE ROLE shop_b NOLOGIN;`);

const tryLogin = async (user, password) => {
  const client = new pg.Client({ user, password });
  client.on('error', () => {});
  try { await client.connect(); await client.end(); return '됨'; } catch { return '거절'; }
};
const alive = async (one) => ((await one.run('SELECT 1').catch(() => ({ ok: false }))).ok ? '계속 씀' : '끊김');

const SCENES = {
  async change() {
    const old = await session('old', { user: 'shop_a', password: 'old' });
    const look = async (user) => [await alive(old), await tryLogin('shop_a', 'old'), await tryLogin(user, 'new')];
    await admin.rows("ALTER ROLE shop_a PASSWORD 'new'");
    const single = await look('shop_a');
    await admin.rows("ALTER ROLE shop_a PASSWORD 'old'");
    await admin.rows(steps[0]);
    const opened = await look('shop_b');
    const left = Number((await admin.rows(steps[1]))[0].count);
    const [close, cut] = steps[2].split(/(?<=;)\n/);
    await admin.rows(close);
    const closed = await look('shop_b');
    await admin.rows(cut);
    return { rows: [single, opened, closed, await look('shop_b')], left };
  },
};
report(await SCENES[process.argv[2]]());
process.exit(0);
