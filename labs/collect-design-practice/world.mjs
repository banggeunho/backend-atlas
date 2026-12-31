// 판매처 셋의 상품 3,000개를 이틀 동안 모아 채널에 올린다. 채널의 값을 판매처의 진짜 값과 견준다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const [STEP, END, DAY] = [5, 2880, 1440];
const COUNT = 1000;
// lap: 전체를 한 번 보는 데 걸리는 분, late: 약속한 늦음, keep: 판매 기한
export const VENDORS = {
  ga: { push: true, lap: 20, late: 30, keep: 120 },
  na: { lap: 240, late: 360, keep: 720 },
  da: { files: [120, 1560], late: 1800, keep: 1800 },
};
const [DOWN_FROM, DOWN_TO, LOST_FROM, FILE_FIXED] = [1500, 1560, 600, 1680];
const RATE = { price: STEP / DAY, stock: STEP / DAY / 4 };

// 시각마다의 진짜 값. history: [{ at, price, selling }]
const truthOf = (random, lost) => {
  const history = [{ at: 0, price: 10_000 + pickOne(random, 400) * 100, selling: random() < 0.9 }];
  for (let at = STEP; at <= END; at += STEP) {
    const last = history.at(-1);
    const price = random() < RATE.price ? Math.round((last.price * (0.9 + random() * 0.2)) / 100) * 100 : last.price;
    const selling = random() < RATE.stock ? !last.selling : last.selling;
    const frozen = lost && at >= LOST_FROM;
    if (!frozen && (price !== last.price || selling !== last.selling)) history.push({ at, price, selling });
  }
  return history;
};
const makeItems = () => {
  const random = seeded(16);
  return Object.keys(VENDORS).flatMap((vendor) => Array.from({ length: COUNT }, (_, i) => {
    const lost = vendor !== 'da' && i % 100 === 7;
    const history = truthOf(random, lost);
    // 상대의 오류로 답이 오지 않게 된 상품. 절반은 그 뒤 품절됐다.
    if (lost) history.push({ at: LOST_FROM, price: history.at(-1).price, selling: i % 200 === 7 });
    return { vendor, slot: Math.floor((i / COUNT) * (VENDORS[vendor].lap ?? 0) / STEP) * STEP, lost, history };
  }));
};
const truthAt = ({ history }, at) => history.findLast((one) => one.at <= at);
const during = ({ history }, from, to) => history.filter((one, i) => one.at <= to && (history[i + 1]?.at ?? Infinity) > from);

const answerFor = (item, at) => {
  const { price, selling } = truthAt(item, at);
  const fine = { status: 200, item: { id: 1, price, soldOut: !selling } };
  if (item.lost && at >= LOST_FROM) return { status: 500 };
  if (item.vendor === 'na' && at >= DOWN_FROM && at < DOWN_TO) return { status: 503 };
  return fine;
};
// design: { fullScan, readAnswers, retryUnseen, holdRuns, sellUntil, readResults }
export const run = (design, { verdictOf, shapeOf, mustHold }) => {
  const random = seeded(61);
  const items = makeItems();
  const states = items.map((item) => ({ item, ours: { ...truthAt(item, 0), at: undefined }, seenAt: 0, shown: null, acked: null }));
  states.forEach((one) => { one.ours = { price: one.ours.price, selling: one.ours.selling }; one.shown = { ...one.ours }; one.acked = { ...one.ours }; });
  const bad = { price: new Set(), down: new Set(), gone: new Set() };

  const take = (one, answer, at) => {
    const verdict = design.readAnswers ? verdictOf(answer, 1) : (answer.status === 200 && !answer.item.soldOut ? 'selling' : 'soldOut');
    one.again = verdict === 'unseen' && design.retryUnseen ? at + 15 : null;
    if (verdict === 'unseen') return;
    one.seenAt = at;
    one.ours = { price: verdict === 'selling' ? answer.item.price : one.ours.price, selling: verdict === 'selling' };
  };
  const scan = (one, at) => {
    const { push, lap } = VENDORS[one.item.vendor];
    const changed = one.item.history.some((change) => change.at === at && at > 0);
    if (push && changed && random() >= 0.05) take(one, answerFor(one.item, at), at);
    const due = at % lap === one.item.slot || at === one.again;
    if (lap && (design.fullScan || !push) && due) take(one, answerFor(one.item, at), at);
  };
  const readFile = (at) => {
    const list = states.filter(({ item }) => item.vendor === 'da');
    const wrong = at === VENDORS.da.files[1] ? 10 : 1;
    const answers = list.map((one) => { const answer = answerFor(one.item, at); answer.item.price *= wrong; return answer; });
    const pairs = list.map((one, i) => ({ before: one.ours.price, now: answers[i].item.price }));
    if (design.holdRuns && mustHold(shapeOf(pairs, pairs.length))) return;
    list.forEach((one, i) => take(one, answers[i], at));
  };
  const send = (one, at) => {
    const expired = design.sellUntil && at - one.seenAt > VENDORS[one.item.vendor].keep;
    const want = { price: one.ours.price, selling: one.ours.selling && !expired };
    if (one.acked.price === want.price && one.acked.selling === want.selling) return;
    const refused = random() < 0.03;
    if (!refused) one.shown = want;
    if (!refused || !design.readResults) one.acked = want;
  };
  const judge = (one, i, at) => {
    const past = during(one.item, at - VENDORS[one.item.vendor].late, at);
    if (!one.shown.selling) return past.every(({ selling }) => selling) && bad.down.add(i);
    if (past.every(({ selling }) => !selling)) return bad.gone.add(i);
    return !past.some(({ selling, price }) => selling && price === one.shown.price) && bad.price.add(i);
  };
  for (let at = 0; at <= END; at += STEP) {
    states.forEach((one) => scan(one, at));
    if (VENDORS.da.files.includes(at) || at === FILE_FIXED) readFile(at);
    states.forEach((one) => send(one, at));
    if (at >= DAY) states.forEach((one, i) => judge(one, i, at));
  }
  return [bad.price.size, bad.gone.size, bad.down.size];
};
const ALL = { fullScan: true, readAnswers: true, retryUnseen: true, holdRuns: true, sellUntil: true, readResults: true };
export const DESIGNS = [ALL, ...Object.keys(ALL).map((part) => ({ ...ALL, [part]: false }))];
