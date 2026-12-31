// PostgreSQL 옆의 컨테이너 안에서 원고의 표를 만들고, 같은 별명을 막는지와 글자 수를 적는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';
import { FAMILY } from './scenes.mjs';

const main = await session('main');
await main.rows(openChapter('api-contract/06-text').codeOf('견줄 값을 DB가 만들게 하기'));
const add = async (name) => (await main.run('INSERT INTO member (nickname) VALUES ($1)', [name])).code ?? '됨';
const nfd = (text) => text.normalize('NFD');
const added = [];
for (const name of ['Kim', 'kim ', '한글', nfd('한글'), '１２３', '123', '  ', 'a', '\u0430']) added.push(await add(name));
const { rows: [{ lengths }] } = await main.client.query('SELECT ARRAY[char_length($1), char_length($2), char_length($3)] AS lengths', [nfd('한글'), '👍', FAMILY]);
const { split } = await main.one('SELECT count(*)::int AS split FROM member WHERE nickname IS NOT NFC NORMALIZED');
const order = (await main.rows(`SELECT v FROM unnest(ARRAY['a', 'Z']) AS v ORDER BY v COLLATE "C"`)).map(({ v }) => v);
report({ added, lengths, split, order });
process.exit(0);
