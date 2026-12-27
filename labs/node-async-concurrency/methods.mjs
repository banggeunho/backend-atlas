import { createChecker } from './check-all.mjs';
import { mapLimit } from './map-limit.mjs';

export const allAtOnce = (ids, work) => Promise.all(ids.map((id) => work(id)));

export const inChunks = async (ids, size, work) => {
  const results = [];
  for (let i = 0; i < ids.length; i += size) {
    results.push(...(await allAtOnce(ids.slice(i, i + size), work)));
  }
  return results;
};

export const METHODS = {
  all: (ids, size, work) => allAtOnce(ids, work),
  chunks: inChunks,
  limit: (ids, size, work) => mapLimit(ids, size, work),
  team: (ids, size, work) => createChecker({ max: size, fetchOne: work })(ids, new AbortController().signal),
};
