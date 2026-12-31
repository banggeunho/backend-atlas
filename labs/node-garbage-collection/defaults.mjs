import v8 from 'node:v8';

// 힙 한도와, 새 객체의 영역이 실제로 어디까지 커지는지 본다. 살아 있는 객체를 계속 새것으로 바꿔 영역을 키운다.
const MIB = 1024 * 1024;
const newSpace = () => v8.getHeapSpaceStatistics().find((space) => space.space_name === 'new_space');
const heapLimit = Math.round(v8.getHeapStatistics().heap_size_limit / MIB);
const live = new Array(200_000);
let largest = 0;
for (let i = 0; i < 20_000_000; i += 1) {
  live[i % live.length] = { i, next: i + 1 };
  if (i % 100_000 === 0) largest = Math.max(largest, newSpace().space_size);
}
console.log(JSON.stringify({ heapLimit, newSpaceMiB: largest / MIB }));
