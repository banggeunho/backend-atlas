// 줄을 서다 실패한 요청이 쓰는 CPU는 0으로 본다.
// 정한 값으로 계산한다. AWS를 잰 값도, AWS의 확장 알고리즘을 흉내 낸 것도 아니다.
export const SERVER = { cpuMs: 6, holdMs: 100, pool: 5, vcpu: 1 };
export const DB = { parallel: 30 };

// 늘어난 요청이 계속 들어올 때 1초에 끝낼 수 있는 요청 수
export const taskRate = ({ pool, holdMs }) => (pool * 1000) / holdMs;
export const dbRate = ({ parallel }, { holdMs }) => (parallel * 1000) / holdMs;

export const serve = ({ arrival, tasks, server = SERVER, db = DB }) => {
  const cpuRate = (tasks * server.vcpu * 1000) / server.cpuMs;
  const done = Math.min(arrival, tasks * taskRate(server), cpuRate, dbRate(db, server));
  return {
    done,
    waiting: arrival - done,
    cpu: Math.round((done * server.cpuMs) / (tasks * server.vcpu * 10)),
    perTaskMinute: Math.round((arrival * 60) / tasks),
    connections: tasks * server.pool,
  };
};

// 목표값으로 돌아가려면 몇 개쯤 필요한지 비례로 어림한다. AWS의 계산식이 아니다.
export const estimateTasks = ({ running, perTaskMinute, target }) => (running * perTaskMinute) / target;

// 태스크를 몇 개까지 띄울 수 있는지. 배포 중에는 최대 비율만큼 더 필요하다.
export const ceilings = ({ quotaVcpu, otherVcpu, freeIps, dbConnections, otherConnections, server = SERVER }) => ({
  vcpu: Math.floor((quotaVcpu - otherVcpu) / server.vcpu),
  ip: freeIps,
  connections: Math.floor((dbConnections - otherConnections) / server.pool),
});

// 배포 중에 쥘 수 있는 DB 연결. leaving은 최대 비율에 들지 않을 수 있는, 등록을 취소하는 옛 태스크 수다.
export const deployConnections = ({ tasks, maximumPercent, leaving = 0, server = SERVER }) =>
  (Math.floor((tasks * maximumPercent) / 100) + leaving) * server.pool;

export const steadyDuringDeploy = (ceiling, maximumPercent) => {
  let tasks = 0;
  while (Math.floor(((tasks + 1) * maximumPercent) / 100) <= ceiling) tasks += 1;
  return tasks;
};
