const KEY = 'backend-atlas';
const EMPTY = { read: {}, watched: {}, at: {}, last: null };
const NEAR_START = 10;
const NEAR_END = 15;
const WATCHED = 0.9;

const load = (storage) => {
  try {
    return { ...EMPTY, ...JSON.parse(storage.getItem(KEY)) };
  } catch {
    return EMPTY;
  }
};

const without = (record, key) => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

// 읽은 장과 본 영상을 이 브라우저에만 적는다. 저장이 막힌 브라우저에서는 적지 않고 넘어간다.
export const createProgress = (storage) => {
  const save = (change) => {
    try {
      storage.setItem(KEY, JSON.stringify({ ...load(storage), ...change }));
    } catch {
      // 적지 못해도 읽는 데는 지장이 없다.
    }
  };
  const put = (part, key, value) => save({ [part]: { ...load(storage)[part], [key]: value } });

  return {
    isRead: (path) => Boolean(load(storage).read[path]),
    setRead: (path, done) => (done ? put('read', path, 1) : save({ read: without(load(storage).read, path) })),
    readIn: (book) => Object.keys(load(storage).read).filter((p) => p.startsWith(`${book}/`)).length,
    isWatched: (id) => Boolean(load(storage).watched[id]),
    resumeAt: (id) => load(storage).at[id] ?? 0,
    saveTime: (id, time, duration) => {
      if (time >= duration * WATCHED) put('watched', id, 1);
      const middle = time > NEAR_START && time < duration - NEAR_END;
      if (middle) put('at', id, Math.floor(time));
      else save({ at: without(load(storage).at, id) });
    },
    last: () => load(storage).last,
    setLast: (page) => save({ last: page }),
  };
};
