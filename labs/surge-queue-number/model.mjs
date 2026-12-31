// 번호를 받은 40만 명이 차례를 묻는다. 묻는 방법과, 부른 번호에 손님이 없을 때의 셈을 바꾼다. 시각의 단위는 초다.
import { exponential, seeded } from '../cap-common/random.mjs';

const [PEOPLE, EDGES, FRESH] = [400_000, 20, 1];
const [SPEED, FASTER, FASTER_AT] = [400, 800, 300];

// t초에 부른 마지막 번호. 300초부터는 두 배로 빨리 부른다.
const servingAt = (t) => Math.floor(t <= FASTER_AT ? SPEED * t : SPEED * FASTER_AT + FASTER * (t - FASTER_AT));
const turnOf = (mine) => (mine <= SPEED * FASTER_AT ? mine / SPEED : FASTER_AT + (mine - SPEED * FASTER_AT) / FASTER);
// 저장한 답은 많아야 1초 낡았다.
const cached = (t) => {
  const at = Math.floor(t / FRESH) * FRESH;
  return { serving: servingAt(at), speed: at <= FASTER_AT ? SPEED : FASTER };
};
const percentile = (values, p) => values.sort()[Math.ceil(values.length * p) - 1];

// wait(mine, board, random)은 다음에 물을 때까지의 초
export const line = (wait, { shared = true } = {}) => {
  const random = seeded(61);
  const asked = new Int32Array(2000);
  const late = new Float64Array(PEOPLE);
  const follow = (mine) => {
    let t = random() * 2;
    for (;;) {
      asked[Math.floor(t)] += 1;
      const board = shared ? cached(t) : { serving: servingAt(t), speed: SPEED };
      if (board.serving >= mine) return t - turnOf(mine);
      t += wait(mine, board, random);
    }
  };
  for (let mine = 1; mine <= PEOPLE; mine += 1) late[mine - 1] = Math.max(0, follow(mine));
  // 줄을 서면서 처음 묻는 10초는 어느 방법이나 같아 뺀다.
  const most = Math.max(...asked.subarray(10));
  const total = asked.reduce((sum, one) => sum + one, 0);
  return { most, total, origin: shared ? EDGES / FRESH : most, late: percentile(late, 0.99) };
};

const [SLOTS, STAY, MINUTES, PER_SEC] = [12_000, 30, 10, 700];
// 부른 번호의 손님은 slow초 안에 온다. hold면 부른 번호마다 그만큼 자리를 잡아 둔다. away는 오지 않는 비율이다.
// gate면 온 손님도 빈자리가 있을 때만 들이고, 없으면 문 앞에서 온 차례로 기다리게 한다.
export const seats = ({ hold = 0, away, slow = 10, gate = false }) => {
  const random = seeded(62);
  const END = MINUTES * 60;
  const [depart, release] = [900, 200].map((more) => new Int32Array(END + more));
  const arrive = Array.from({ length: END + 200 }, () => []);
  const door = [];
  let [inside, held, entered, most, waited] = [0, 0, 0, 0, 0];
  const callOne = (t) => {
    const comes = random() >= away(t);
    const at = t + 1 + Math.floor(random() * slow);
    if (hold) { held += 1; release[comes ? at : t + hold] += 1; }
    if (comes) arrive[at].push({ at, stay: Math.max(1, Math.round(exponential(random, STAY))) });
  };
  const enter = (t) => ({ at, stay }) => {
    inside += 1;
    entered += 1;
    waited = Math.max(waited, t - at);
    depart[t + stay] += 1;
  };
  for (let t = 0; t < END; t += 1) {
    inside -= depart[t];
    held -= release[t];
    door.push(...arrive[t]);
    door.splice(0, gate ? Math.max(0, SLOTS - inside) : door.length).forEach(enter(t));
    most = Math.max(most, inside);
    const count = Math.max(0, Math.min(SLOTS - inside - held - door.length, PER_SEC));
    for (let i = 0; i < count; i += 1) callOne(t);
  }
  return { perSec: Math.round(entered / END), most, waited };
};
