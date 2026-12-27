// 본문에 싣는 코드. 부모를 따라 올라가며 이름 줄을 만든다.
export const pathOf = (start, parentOf) => {
  const seen = new Set();
  const path = [];
  let id = start;
  while (id !== null) {
    if (seen.has(id)) {
      return { path, cycleAt: id };
    }
    seen.add(id);
    path.push(id);
    id = parentOf.get(id) ?? null;
  }
  return { path, cycleAt: null };
};
