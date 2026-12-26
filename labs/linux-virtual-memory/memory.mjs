import { readFileSync } from 'node:fs';

const MIB = 1024 * 1024;

export const kibOf = (text, name) => {
  const found = text.match(new RegExp(`^${name}:\\s+(\\d+) kB`, 'm'));
  if (!found) throw new Error(`${name}이 없음`);
  return Number(found[1]);
};

// smaps_rollup은 페이지를 하나씩 세므로 status의 RSS보다 느리지만 정확하다.
export const snapshot = () => {
  const { minorPageFault: minor, majorPageFault: major } = process.resourceUsage();
  return {
    address: kibOf(readFileSync('/proc/self/status', 'utf8'), 'VmSize') / 1024,
    resident: kibOf(readFileSync('/proc/self/smaps_rollup', 'utf8'), 'Rss') / 1024,
    minor,
    major,
  };
};

export const since = (start, now) => ({
  address: Math.round(now.address - start.address),
  resident: Math.round(now.resident - start.resident),
  minor: now.minor - start.minor,
  major: now.major - start.major,
});

export { MIB };
