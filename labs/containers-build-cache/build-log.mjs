// docker buildx의 rawjson 진행 기록에서 Dockerfile 단계마다 실행했는지 뽑는다.
const isStep = ({ name }) => /^\[[^\]]*\d+\/\d+\]/.test(name ?? '') && !/^\[internal\]/.test(name);

const stepNumber = ({ name }) => Number(/(\d+)\/\d+\]/.exec(name)[1]);

const parseLine = (line) => {
  try {
    return JSON.parse(line).vertexes ?? [];
  } catch {
    return [];
  }
};

const mergeVertex = (seen, vertex) => seen.set(vertex.digest, { ...seen.get(vertex.digest), ...vertex });

export const readSteps = (raw) => {
  const seen = new Map();
  raw.split('\n').flatMap(parseLine).forEach((vertex) => mergeVertex(seen, vertex));
  // 기록은 뒤 단계부터 나오기도 하므로 Dockerfile의 순서로 다시 놓는다.
  return [...seen.values()].filter(isStep).sort((a, b) => stepNumber(a) - stepNumber(b))
    .map((vertex) => ({ name: vertex.name, cached: Boolean(vertex.cached) }));
};

const isBase = ({ name }) => / FROM /.test(name);

const LABELS = [
  [/ WORKDIR /, '폴더'],
  [/ COPY package\.json/, '목록 복사'],
  [/ COPY /, '소스 복사'],
  [/ RUN npm ci/, '설치'],
  [/ RUN npm run build/, '컴파일'],
];
const labelOf = ({ name }) => LABELS.find(([pattern]) => pattern.test(name))?.[1] ?? name;

export const summarize = (steps) => {
  const own = steps.filter((step) => !isBase(step));
  return { total: own.length, ran: own.filter((step) => !step.cached).map(labelOf) };
};

// 앞 이미지에 없던 레이어만 더한다. 저장소에 이미 있는 레이어는 다시 올리지 않는다.
export const newBytes = (before, after) => {
  const known = new Set(before.map((layer) => layer.digest));
  return after.filter((layer) => !known.has(layer.digest)).reduce((sum, layer) => sum + layer.size, 0);
};
