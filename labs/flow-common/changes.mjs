// test_decoding이 낸 글을 변경 하나씩으로 바꾼다. 실습에서 쓰는 열(숫자, 글자)만 다룬다.
const FIELD = /(\w+)\[[^\]]+\]:('(?:[^']|'')*'|\S+)/g;
const valueOf = (text) => (text.startsWith("'") ? text.slice(1, -1).replaceAll("''", "'") : text === 'null' ? null : Number(text));
export const parseChange = ([lsn, data]) => {
  const found = data.match(/^table public\.(\w+): (INSERT|UPDATE|DELETE): (.*)$/s);
  if (!found) return null;
  const [, table, kind, fields] = found;
  return { lsn, table, kind, row: Object.fromEntries([...fields.matchAll(FIELD)].map(([, name, value]) => [name, valueOf(value)])) };
};
const call = (how, slot) => `SELECT lsn, data FROM pg_logical_slot_${how}_changes('${slot}', NULL, NULL, 'skip-empty-xacts', '1', 'include-xids', '0')`;
/** peek은 읽은 자리를 옮기지 않고, get은 옮긴다 */
export const readChanges = (db, slot, how = 'peek') => db.rows(call(how, slot)).map(parseChange).filter(Boolean);
