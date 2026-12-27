// 값을 처음 볼 때 쓴다. 결론은 lab.test.mjs가 고정한다.
import { connect, dataBytes } from '../pg-common/pg.mjs';
import { code } from './chapter.mjs';
import { ARCHIVE, HOME, asPostgres, removeRestored, restore, startArchiving, startWithSettings, tryAsPostgres, verifyBackup } from './restore.mjs';
import * as s from './scenarios.mjs';

let server = await startArchiving();
let peak = 0;
const show = (name, value) => { peak = Math.max(peak, dataBytes(server)); console.log(name, JSON.stringify(value)); };
const tail = (log) => log.split('\n').filter((l) => /FATAL|recovery stopping|last completed|ended before|new timeline|could not/.test(l)).slice(-6);
const tryRestore = async (name, options) => {
  const { state, db, log } = await restore(server, options);
  show(name, { state, ...(db ? await s.count(db) : {}), log: tail(log) });
  db?.close();
};
try {
  show('보관 설정', startWithSettings(server, code('WAL 보관 켜기')));
  show('두 줄로 나눈 설정', startWithSettings(server, code('WAL 보관 켜기').replace(' %p', '\n %p')));
  const db = await connect(server);
  const { xids: [xid], files, inBackup } = await s.build(server, db);
  show('지금', { ...await s.count(db), xid, files, inBackup });
  show('커밋 찾기', asPostgres(server, `TZ=Asia/Seoul pg_waldump -r Transaction ${ARCHIVE}/${files.cleanup}; pg_waldump -x ${xid} ${ARCHIVE}/${files.cleanup} | grep -c 'desc: DELETE'`));
  const settings = s.justBefore(xid);
  await tryRestore('백업만', { archive: false });
  await tryRestore('삭제 바로 앞', { settings });
  await tryRestore('끝까지', {});
  for (const [name, missing] of Object.entries(files)) {
    await tryRestore(`${name} 없음, 목표 있음`, { settings, missing });
    await tryRestore(`${name} 없음, 목표 없음`, { missing });
  }
  const { db: restored } = await restore(server, { settings });
  await s.bringBack(server, db);
  show('옮긴 뒤', await s.count(db));
  restored.close();
  removeRestored(server);
  show('백업 확인', verifyBackup(server));
  show('보관 실패', await s.breakArchiving(server, db));
  show('크기(MB)', tryAsPostgres(server, `du -sm ${HOME}/base ${ARCHIVE}`).output);
  server.stop();
  server = await startArchiving();
  const second = await connect(server);
  const split = await s.build(server, second, { separately: true });
  await tryRestore('따로 커밋, 항목 삭제 앞', { settings: s.justBefore(split.xids[0]) });
  await tryRestore('따로 커밋, 주문 삭제 앞', { settings: s.justBefore(split.xids[1]) });
} finally {
  console.log('데이터 폴더의 최대 크기(MB)', Math.round(peak / 1e6));
  server.stop();
}
