// 사용자별 이어받기 보관함. 모든 서버가 같은 Redis를 읽는다.
// 번호 발급과 저장을 한 스크립트로 묶어, 번호만 쓰이고 빠지거나 저장 순서가 뒤집히지 않게 한다.
const ADD = `
local id = redis.call('INCR', KEYS[1])
redis.call('ZADD', KEYS[2], id, id .. ' ' .. ARGV[1])
redis.call('ZREMRANGEBYRANK', KEYS[2], 0, -tonumber(ARGV[2]) - 1)
return id`;

const parse = (row) => {
  const at = row.indexOf(' ');
  return { id: Number(row.slice(0, at)), ...JSON.parse(row.slice(at + 1)) };
};

export const createHistory = (redis, { prefix = 'news', limit = 1000 } = {}) => {
  const keys = (userId) => [`${prefix}:{${userId}}:id`, `${prefix}:{${userId}}`];
  return {
    async add(userId, data) {
      const id = await redis.eval(ADD, 2, ...keys(userId), JSON.stringify(data), limit);
      return { id, ...data };
    },
    // null: 보관 범위를 벗어났거나 Redis 데이터가 사라져 번호가 되돌아갔다. 최신 상태를 다시 읽어야 한다
    async after(userId, lastId) {
      const [idKey, key] = keys(userId);
      const [[, issued], [, first], [, rows]] = await redis.multi().get(idKey).zrange(key, 0, 0).zrangebyscore(key, `(${lastId}`, '+inf').exec();
      if (lastId > Number(issued)) return null;
      if (first.length && lastId < parse(first[0]).id - 1) return null;
      return rows.map(parse);
    },
  };
};
