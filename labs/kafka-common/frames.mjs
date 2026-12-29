// Kafka 프로토콜의 묶음을 나누고, 응답이 어느 요청의 것인지 가려낸다. 소켓 없이 시험할 수 있다.
export const API = { Produce: 0, Fetch: 1, ListOffsets: 2, Metadata: 3, OffsetCommit: 8, OffsetFetch: 9, FindCoordinator: 10, JoinGroup: 11, Heartbeat: 12, LeaveGroup: 13, SyncGroup: 14, InitProducerId: 22, AddPartitionsToTxn: 24, EndTxn: 26, TxnOffsetCommit: 28, ConsumerGroupHeartbeat: 68 };
const NAMES = Object.fromEntries(Object.entries(API).map(([name, key]) => [key, name]));
const SIZE = 4;

// 소켓이 준 조각을 이어 붙여, 완성된 프레임(길이 4바이트 포함)만 차례로 돌려준다.
export const createSplitter = () => {
  let rest = Buffer.alloc(0);
  const isWhole = () => rest.length >= SIZE && rest.length >= SIZE + rest.readInt32BE(0);
  const take = () => {
    const end = SIZE + rest.readInt32BE(0);
    const frame = rest.subarray(0, end);
    rest = rest.subarray(end);
    return frame;
  };
  return (chunk) => {
    rest = Buffer.concat([rest, chunk]);
    const frames = [];
    while (isWhole()) frames.push(take());
    return frames;
  };
};

// 요청에는 API 번호가 있지만 응답에는 상관 번호뿐이라, 연결마다 요청을 기억해 짝을 맞춘다.
export const createMatcher = () => {
  const waiting = new Map();
  return {
    request: (frame) => {
      const api = NAMES[frame.readInt16BE(SIZE)] ?? String(frame.readInt16BE(SIZE));
      waiting.set(frame.readInt32BE(SIZE + 4), api);
      return api;
    },
    response: (frame) => {
      const id = frame.readInt32BE(SIZE);
      const api = waiting.get(id);
      waiting.delete(id);
      return api;
    },
  };
};
