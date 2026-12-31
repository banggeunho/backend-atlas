// 아무 때나 DB를 잃었을 때 무엇을 얼마나 잃고 얼마나 멈추는지 셈하는 모형. 시각의 단위는 분이다.
import { mean, seeded } from '../cap-common/random.mjs';

const DAY = 24 * 60;
const WAL_KB_PER_SECOND = 4;
const SEGMENT_MB = 16;
// 백업은 밤 3시의 모습을 담고, 다 옮기는 데 한 시간이 걸린다.
const nightly = (at) => {
  const today = Math.floor(at / DAY) * DAY + 180;
  const last = at >= today + 60 ? today : today - DAY;
  return at - last;
};
const segmentMinutes = (SEGMENT_MB * 1024) / WAL_KB_PER_SECOND / 60;
const every = (minutes) => (at) => at % minutes;
export const LOSSES = { nightly, segments: every(segmentMinutes), timeout: every(1) };

export const lost = (lossAt, times = 20_000) => {
  const random = seeded(12);
  const seen = Array.from({ length: times }, () => lossAt(DAY * 2 + random() * DAY * 28));
  return { usual: mean(seen), worst: Math.max(...seen) };
};

const DB_GB = 500;
const COPY_MB = 200;
const WAL_GB_PER_HOUR = 5;
const REPLAY_MB = 50;
export const PEOPLE = 50;
export const restore = (hoursSinceBase) => {
  const copy = (DB_GB * 1000) / COPY_MB / 60;
  const replay = (hoursSinceBase * WAL_GB_PER_HOUR * 1000) / REPLAY_MB / 60;
  return { copy, replay, all: PEOPLE + copy + replay };
};
