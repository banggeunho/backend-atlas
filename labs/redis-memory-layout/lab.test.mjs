// 원고의 바이트 수, 인코딩, 한도, 두 메모리를 읽어 견준다. LAB_PRODUCT=redis로 다른 제품에서 방향을 확인한다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const isValkey = product === 'valkey';
const book = openChapter('redis/05-memory-layout');
const experiments = book.chapter.sections.flatMap(({ blocks }) => blocks).flatMap(({ experiment }) => experiment ?? []);
const tableOf = (index) => experiments[index].output.split('\n').map((line) => line.split('\t'));
const manuscript = JSON.stringify(book.chapter);
const assertSays = (...phrases) => phrases.forEach((phrase) => assert.ok(manuscript.includes(phrase), `원고에 없음: ${phrase}`));
const shareOf = (text) => Number(manuscript.match(text)[1]);
const numberIn = (text) => Number(text.replaceAll(',', '').match(/[\d.]+/)[0]);
const near = (actual, written, ratio, what) => assert.ok(Math.abs(actual - written) <= written * ratio, `${what}: 잰 값 ${actual}, 원고 ${written}`);
const textOf = (cell) => cell.text ?? cell;

// 앞 장면이 남긴 빈 칸이 섞이지 않게, 장면마다 새 서버를 쓴다.
const peaks = [];
const withLab = async (work) => {
  const lab = await startLab({ name: 'node-redis-memory-layout', product, memory: 320, settings: { maxmemory: 0 } });
  try {
    const result = await work((...args) => lab.run('redis-memory-layout/scenes.mjs', ...args), lab);
    assert.deepEqual(lab.oomKilled(), []);
    peaks.push(lab.memoryPeakMiB());
    return result;
  } finally {
    lab.stop();
  }
};
after(() => console.log('서버의 최대 메모리(MiB)', Math.max(...peaks)));

test('그림: 키 하나의 조각을 더해 칸에 맞추면 MEMORY USAGE와 같다', async () => {
  const { columns, states } = book.figureOf('키 하나에는 무엇이 얼마나 들어 있을까?');
  assert.deepEqual([columns, states.map(({ label }) => label)], [['필요한 바이트', '받은 칸'], ['값 40바이트', '값 100바이트', '만료를 더함']]);
  const [small, big, ttl] = await withLab(async (scene) => [await scene('one', 40), await scene('one', 100), await scene('one', 100, 'ttl')]);
  for (const { rows } of states) {
    const parts = rows.slice(0, -1).map(({ cells }) => Number(textOf(cells[0])));
    assert.equal(parts.reduce((sum, part) => sum + part), Number(textOf(rows.at(-1).cells[0])));
  }
  const total = states.map(({ rows }) => Number(textOf(rows.at(-1).cells[1])));
  if (isValkey) assert.deepEqual([small, big, ttl], total.map((usage, i) => ({ usage, encoding: i ? 'raw' : 'embstr' })));
  else assert.deepEqual([small.encoding, big.encoding], ['raw', 'raw'], 'Redis는 이 키에서 값이 25바이트를 넘으면 따로 둔다');
  assertSays('이름을 담을 43바이트를 달라고 합니다. 할당자는 48바이트 칸', '104바이트도 달라고 합니다. 이번에는 112바이트 칸', '104바이트를 달라고 하면 112바이트 칸이 옵니다. 남는 8바이트');
});

test('한 덩어리의 한도: 머리, 키, 값의 합이 Valkey는 128바이트, Redis는 64바이트', async () => {
  const longest = isValkey ? 97 : 25;
  const { edge, other, ttl, lean } = await withLab(async (scene) => ({ edge: await scene('embedded', 'product:00000042'), other: await scene('embedded', 'product:42'), ttl: await scene('embedded', 'product:00000042', 'ttl'), lean: await scene('one', 88, 'ttl') }));
  // 이름을 6바이트 줄이면 값이 그만큼 길어도 된다. 한도가 값이 아니라 합에 걸린다는 뜻이다.
  assert.deepEqual([edge.longest, other.longest], [longest, longest + 6]);
  assert.equal(lean.encoding, isValkey ? 'embstr' : 'raw');
  assertSays('Valkey 9.2는 머리, 키, 만료 시각, 값의 합이 128바이트까지면 한 덩어리', 'Redis 8.12는 만료 시각을 빼고 64바이트까지', isValkey ? `값은 Valkey에서 ${ttl.longest}바이트` : `Redis에서 ${ttl.longest}바이트까지입니다`);
});

// 1,000만을 64로 나눈 수라 테이블이 찬 정도가 1,000만 개일 때와 같다.
const COUNT = 10_000_000 / 64;

test('실험: 키마다 둘 때와 묶을 때 값 하나의 몫', async () => {
  const ways = { 키마다: 'stringTtl', '묶음에 만료': 'hash', '필드마다 만료': 'hashFieldTtl' };
  const kinds = Object.fromEntries([100, 20].flatMap((size) => Object.entries(ways).map(([name, kind]) => [`${size}바이트, ${name}`, [kind, size]])));
  const [head, ...rows] = tableOf(0);
  assert.deepEqual([head, rows.map(([label]) => label)], [['저장 방법', '인코딩', '값 하나의 몫'], Object.keys(kinds)]);
  assertSays('15만 6,250개를 넣기 전과 뒤');
  const { measured, raised, lean, grown, raise } = await withLab(async (scene) => {
    const measured = {};
    for (const [label, args] of Object.entries(kinds)) measured[label] = await scene('bulk', ...args, COUNT);
    return { measured, raised: await scene('bulk', 'hash', 100, COUNT, 128), lean: await scene('bulk', 'stringTtl', 88, COUNT), grown: await scene('bulk', 'stringTtl', 100, 230_000), raise: await scene('raise') };
  });
  const each = (label) => measured[label].each;
  assert.equal(raised.encoding, 'listpack');
  assert.deepEqual(raise, { old: 'hashtable', new: 'listpack' });
  assert.ok(each('20바이트, 묶음에 만료') < each('20바이트, 키마다') * 0.55 && each('20바이트, 필드마다 만료') < each('20바이트, 키마다') * 0.7);
  assert.ok(each('100바이트, 묶음에 만료') < each('100바이트, 키마다') && each('100바이트, 묶음에 만료') > each('100바이트, 키마다') * 0.65);
  const saved = each('100바이트, 키마다') - lean.each;
  if (!isValkey) return near(saved, shareOf(/값이 여전히 따로 놓여 (\d+)바이트만/), 0.05, 'Redis에서 줄어든 몫');
  assert.deepEqual(rows.map(([, encoding]) => encoding), Object.values(measured).map(({ encoding }) => encoding));
  rows.forEach(([label, , share]) => near(Math.round(each(label)), numberIn(share), 0.01, label));
  const drop = (size) => Math.round((1 - each(`${size}바이트, 묶음에 만료`) / each(`${size}바이트, 키마다`)) * 100);
  near(drop(20), shareOf(/20바이트 값은 묶어서 (\d+)%가/), 0.03, '20바이트');
  near(drop(100), shareOf(/100바이트 값은 (\d+)%만 줄었습니다/), 0.05, '100바이트');
  near(raised.each, shareOf(/들어가 몫이 (\d+)바이트로/), 0.01, '한도를 올림');
  assert.ok(grown.each > each('100바이트, 키마다'));
  near(grown.each, shareOf(/막 커진 때라 (\d+)바이트로/), 0.01, '23만 개');
  const [ttl, thin] = [Math.round(each('100바이트, 키마다')), Math.round(lean.each)];
  assertSays(`몫은 ${ttl}바이트에서 ${thin}바이트로 ${ttl - thin}바이트가 줄었습니다`, `${thin}바이트에 1,000만을 곱한 ${(thin / 100).toFixed(2)}GB입니다`);
  assertSays(`필드마다 만료를 두면 ${ttl}바이트가 ${Math.round(each('100바이트, 필드마다 만료'))}바이트로 줄지만`);
  const facts = book.chapter.situation.facts.map(({ value }) => value);
  assert.deepEqual(facts, ['100바이트', '1,000만 개', '1GB', `${(ttl / 100).toFixed(1)}GB쯤`]);
});

test('그림: 키 하나의 몫은 두 칸의 크기와 테이블의 자리를 더한 것이다', () => {
  const total = numberIn(tableOf(0)[1][2]);
  const rows = book.figureOf(`100바이트 값 하나의 ${total}바이트는 어디에 쓰였을까?`).rows;
  assert.deepEqual(rows.map(({ label, value }) => [label, value]), [['값의 내용', 100], ['키, 머리, 만료 시각의 칸', 48], ['해시 테이블의 자리', total - 160], ['값의 길이와 남는 칸', 112 - 100]]);
  rows.forEach(({ value, display }) => assert.equal(numberIn(display), value));
});

test('MEMORY USAGE: Valkey의 기본값은 다섯 개만 재고, Redis는 표본을 쓰지 않는다', () => withLab(async (scene) => {
  const { all, byDefault } = await scene('samples');
  if (!isValkey) return assert.equal(byDefault, all);
  // 표본 다섯 개에 큰 필드가 들면 실제보다 몇 배로 나온다.
  if (byDefault > all) return assert.ok(byDefault > all * 2);
  near((byDefault / all) * 100, shareOf(/실제의 (\d+)%로 나왔습니다/), 0.03, '표본으로 잰 크기');
}));

test('인코딩의 한도와 513번째 필드', async () => {
  const { limits, shrink, group } = await withLab(async (scene) => ({ limits: await scene('limits'), shrink: await scene('shrink'), group: await scene('group') }));
  const encodings = (...names) => names.map((name) => limits[name].encoding);
  const shift = (...names) => encodings(...names).join(' → ');
  const table = Object.fromEntries(book.figureOf('자료형마다 작은 모양은 언제까지 쓸까?').rows.map(({ label, cells }) => [label, cells]));
  assert.deepEqual(table, {
    문자열: ['embstr → raw', '합 128바이트'],
    해시: [shift('hash512', 'hash513'), '512개, 64바이트'],
    '집합(정수)': [shift('setInt512', 'setInt513'), '512개'],
    '집합(그 밖)': [shift('set128', 'set129'), '128개, 64바이트'],
    '정렬 집합': [shift('zset128', 'zset129'), '128개, 64바이트'],
  });
  assert.deepEqual(encodings('hashValue64', 'hashValue65', 'hashName64', 'hashName65', 'setValue65', 'zsetValue65'), ['listpack', 'hashtable', 'listpack', 'hashtable', 'hashtable', 'btree']);
  assert.deepEqual(shrink, { fields: 13, encoding: 'hashtable', restored: 'listpack' });
  const { left, plain, kept, pushed, ...grouped } = group;
  assert.deepEqual([grouped, plain], [{ found: 100, keys: ['plain', 'products:42'] }, -1]);
  assert.ok(left > 3_590 && left <= 3_600 && kept <= 100 && pushed > 590);
  const growth = limits.hash513.usage / limits.hash512.usage - 1;
  assert.ok(growth > 0.4);
  if (!isValkey) return;
  const rows = book.figureOf('필드 하나를 더 넣으면 메모리는 얼마나 뛸까?').rows;
  assert.deepEqual(rows.map(({ label, value, display }) => [label, numberIn(display) === value]), [['512개, listpack', true], ['513개, hashtable', true]]);
  assert.equal(rows[0].value, limits.hash512.usage);
  near(limits.hash513.usage, rows[1].value, 0.01, '513개');
  assertSays('필드 하나에 40% 넘게 늘었습니다');
});

test('실험: 흩어서 지우면 RSS가 그대로이고, 몰아서 지우거나 조각을 모으면 준다', async () => {
  const release = (pattern) => withLab((scene) => scene('release', pattern, 400_000));
  const scattered = await release('scattered');
  const front = await release('front');
  const { before, idle, after: tidy, keys } = await withLab((scene) => scene('defrag', 400_000));
  const { full, added, rewritten } = await withLab((scene) => scene('reslot', 88, 400_000, 'rewrite'));
  const same = await withLab((scene) => scene('reslot', 100, 400_000));
  const steps = [['40만 개를 넣음', scattered.full], ['하나 걸러 절반을 지움', scattered.half], ['지운 만큼 다시 넣음', scattered.refilled], ['먼저 넣은 절반을 지움', front.half], ['하나 걸러 지우고 조각 모으기를 켬', tidy]];
  const [head, ...rows] = tableOf(1);
  assert.deepEqual([head, rows.map(([label]) => label)], [['한 일', 'used_memory', 'RSS'], steps.map(([label]) => label)]);
  const rss = (memory) => memory.used_memory_rss;
  near(rss(scattered.half), rss(scattered.full), 0.05, '흩어서 지운 뒤의 RSS');
  near(rss(scattered.refilled), rss(scattered.half), 0.05, '다시 채운 뒤의 RSS');
  near(rss(idle), rss(before), 0.03, '켜기 전에 그냥 둔 RSS');
  assert.ok(rss(front.half) < rss(front.full) * 0.75 && rss(tidy) < rss(before) * 0.75);
  assert.equal(keys, 200_000);
  near(rss(same.added), rss(same.full), 0.05, '같은 크기로 채운 뒤의 RSS');
  assert.ok(rss(added) > rss(full) * 1.1 && rss(rewritten) < rss(added) * 0.9);
  if (!isValkey) return;
  rows.forEach(([label, used, resident], i) => {
    near(steps[i][1].used_memory / 1e6, numberIn(used), 0.03, label);
    near(rss(steps[i][1]) / 1e6, numberIn(resident), resident.endsWith('쯤') ? 0.1 : 0.06, label);
  });
  const ratios = [scattered.full, scattered.half, scattered.refilled].map(({ mem_fragmentation_ratio: ratio }) => ratio.toFixed(1));
  assertSays(`이 비율은 ${ratios[0]}였다가 절반을 지우자 ${ratios[1]}로 뛰었고, 다시 채우자 ${ratios[2]}로`, 'RSS가 80MB에서 55MB쯤으로, 되풀이해도 늘 4분의 1 넘게 줄었습니다');
  near(rss(full) / 1e6, shareOf(/RSS는 (\d+)MB에서 \d+MB로 \*\*늘었습니다/), 0.05, '넣기 전의 RSS');
  near(rss(added) / 1e6, shareOf(/RSS는 \d+MB에서 (\d+)MB로 \*\*늘었습니다/), 0.05, '88바이트를 섞은 RSS');
  near(rss(rewritten) / 1e6, shareOf(/실험에서는 \d+MB가 (\d+)MB로 내려갔습니다/), 0.06, '모두 다시 쓴 RSS');
});

test('지운 직후에는 빈 칸이 작게 보이고, 기다리면 RSS가 줄어든다', async () => {
  const { full, soon, later } = await withLab((scene) => scene('wait', 400_000, 20));
  assert.ok(soon.used_memory_rss > full.used_memory_rss * 0.9 && soon.allocator_active - soon.allocator_allocated < (full.used_memory_rss - later.used_memory_rss));
  assert.ok(later.used_memory_rss < full.used_memory_rss * 0.75);
  assertSays('방금 지웠다면 할당자가 돌려주는 중일 수 있어 1분쯤 뒤 다시 봅니다');
});

test('그림: 두 방법이 비운 칸의 수는 같고, 빈 페이지의 수만 다르다', () => {
  const { states } = book.figureOf('같은 절반을 지워도 돌려줄 수 있는 페이지는 왜 다를까?');
  const cellsOf = (id) => states.find((state) => state.id === id).rows.map(({ cells }) => cells.map(textOf));
  const free = (id) => cellsOf(id).flatMap(([slots]) => [...slots]).filter((slot) => slot === '□').length;
  assert.deepEqual([free('full'), free('holes'), free('front')], [0, 8, 8]);
  states.forEach(({ id }) => cellsOf(id).forEach(([slots, answer]) => assert.equal(answer === '돌려줌', !slots.includes('■'))));
});

test('설정과 압축: 조각 모으기의 기본값과 켜는 명령, 짧은 JSON의 gzip', async () => {
  await withLab(async (scene, lab) => {
    const value = (name) => lab.cli(['CONFIG', 'GET', name]).split('\n')[1];
    assert.deepEqual([value('activedefrag'), value('active-defrag-ignore-bytes')], ['no', String(100 * 1024 ** 2)]);
    const [command] = book.codeOf('조각 모으기를 켜고 지켜보기').split('\n').filter((line) => line.startsWith('CONFIG'));
    assert.equal(lab.cli(command.split(' ')), 'OK');
    assert.match(lab.cli(['INFO', 'memory']), /active_defrag_running:\d+[^]*allocator_active|allocator_active[^]*active_defrag_running:\d+/);
    const { json, zipped } = await scene('gzip');
    assertSays(`${json}바이트짜리 짧은 JSON을 gzip으로 압축하자 ${zipped}바이트로`);
  });
});
