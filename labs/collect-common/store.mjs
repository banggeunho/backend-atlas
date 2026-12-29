// 이름으로 통째로 넣고 꺼내는 저장소의 흉내. 실제 오브젝트 스토리지의 약속을 보이지는 않는다.
export const makeStore = () => {
  const files = new Map();
  return {
    put: async (name, body) => { files.set(name, body); },
    get: async (name) => files.get(name),
    remove: async (name) => { files.delete(name); },
    count: () => files.size,
  };
};
