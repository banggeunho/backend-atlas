// 열쇠를 한 겹, 두 겹으로 두고 바꿀 때 다시 쓰는 양을 센다. 그리고 서버를 차례로 바꾸는 동안의 실패를 센다.
import { randomBytes } from 'node:crypto';

const ROWS = 20_000;
const TAG = 4; // 이름표의 바이트
const phone = (at) => `010-${String(at).padStart(8, '0').replace(/(....)/, '$1-')}`;
const unwrap = ({ open }) => (top, wrapped, name) => Buffer.from(open(top, wrapped, name), 'base64');

// perKey: 데이터 열쇠 하나가 맡는 줄의 수
export const layered = (tools, perKey) => {
  const { lock, newDataKey, rewrap } = tools;
  const openKey = unwrap(tools);
  const [old, fresh] = [randomBytes(32), randomBytes(32)];
  const keys = Array.from({ length: ROWS / perKey }, (_, at) => newDataKey(old, `묶음:${at}`));
  const rows = Array.from({ length: ROWS }, (_, at) => lock(keys[Math.floor(at / perKey)].key, phone(at), `줄:${at}`));
  const moved = keys.map((one) => rewrap(old, fresh, one));
  const last = ROWS - 1;
  const read = tools.open(openKey(fresh, moved.at(-1), `묶음:${keys.length - 1}`), rows[last], `줄:${last}`);
  return { count: moved.length, bytes: moved.reduce((sum, one) => sum + one.length + TAG, 0), leak: perKey, ok: read === phone(last) };
};

export const direct = ({ lock, open }) => {
  const [old, fresh] = [randomBytes(32), randomBytes(32)];
  const rows = Array.from({ length: ROWS }, (_, at) => lock(old, phone(at), `줄:${at}`));
  const moved = rows.map((row, at) => lock(fresh, open(old, row, `줄:${at}`), `줄:${at}`));
  return { count: moved.length, bytes: moved.reduce((sum, one) => sum + one.length + TAG, 0), leak: ROWS, ok: open(fresh, moved.at(-1), `줄:${ROWS - 1}`) === phone(ROWS - 1) };
};

// 서버 4대를 1분에 한 대씩 바꾼다. 1초에 한 줄을 쓰고, 쓴 줄을 10초 뒤에 다른 서버가 읽는다.
// phases: 배포마다 { knows: 아는 열쇠, writes: 쓰는 열쇠 }
export const rollout = (phases) => {
  const versionAt = (server, now) => Math.min(phases.length - 1, Math.max(0, Math.floor((now - server * 60) / 600) + 1));
  const at = (server, now) => phases[versionAt(server, now)];
  let failed = 0;
  for (let now = 0; now < 1800; now += 1) {
    const wrote = at(now % 4, now).writes;
    failed += at((now + 1) % 4, now + 10).knows.includes(wrote) ? 0 : 1;
  }
  return failed;
};
export const plans = {
  together: [{ knows: ['옛'], writes: '옛' }, { knows: ['새'], writes: '새' }],
  writeFirst: [{ knows: ['옛'], writes: '옛' }, { knows: ['옛', '새'], writes: '새' }],
  readFirst: [{ knows: ['옛'], writes: '옛' }, { knows: ['옛', '새'], writes: '옛' }, { knows: ['옛', '새'], writes: '새' }],
};
