// 실습 DB 컨테이너 안에 PostgreSQL 서버를 더 띄운다. 호스트에서 쓴다.
const HOME = '/var/lib/postgresql';
const OPTIONS = '-c shared_buffers=16MB -c max_wal_size=64MB';

export const servers = (lab) => {
  const bash = (script) => lab.inDb('gosu', 'postgres', 'bash', '-c', script).trim();
  const start = (name, port, extra = '') => bash(`pg_ctl -D ${HOME}/${name} -l ${HOME}/${name}.log -o "-p ${port} ${OPTIONS} ${extra}" -w -t 60 start > /dev/null`);
  return {
    bash,
    primary: (name, port) => { bash(`initdb -D ${HOME}/${name} -A trust > /dev/null`); start(name, port); },
    // 이름을 붙여 두면 프라이머리 DB가 동기 복제의 상대로 고를 수 있다.
    replica: (name, port, from) => {
      bash(`pg_basebackup -d 'host=127.0.0.1 port=${from} user=postgres application_name=${name}' -D ${HOME}/${name} -R -c fast`);
      start(name, port);
    },
    stop: (name) => bash(`pg_ctl -D ${HOME}/${name} -m fast -w stop > /dev/null`),
    sql: (port, text) => bash(`psql -XqAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p ${port} -U postgres -d postgres <<'SQL'\n${text}\nSQL`),
    // 답을 seconds초만 기다린다: ok, refused(오류), silent(답 없음)
    ask: (port, text, seconds = 2) => bash(`timeout ${seconds} psql -XqAt -h 127.0.0.1 -p ${port} -U postgres -d postgres -c "${text}" > /dev/null 2>&1; case $? in 0) echo ok;; 124) echo silent;; *) echo refused;; esac`),
  };
};
