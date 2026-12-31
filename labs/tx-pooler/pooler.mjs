// DB 컨테이너 안에 PgBouncer를 띄운다. 호스트에서 쓴다. 컨테이너와 함께 사라진다.
const COMMON = {
  listen_addr: '127.0.0.1', unix_socket_dir: '', auth_type: 'trust', auth_file: '/tmp/users.txt', admin_users: 'postgres',
};
const USERS = ['postgres', 'shop_app', 'shop_batch', 'plain'].map((user) => `"${user}" ""`).join('\n');
const DATABASES = '[databases]\npostgres = host=127.0.0.1 port=5432';

const write = (lab, path, text) =>
  lab.inDb('bash', '-c', 'base64 -d <<< "$1" > "$2" && chown postgres "$2"', 'write', Buffer.from(`${text}\n`).toString('base64'), path);

const toIni = (settings) => Object.entries(settings).map(([key, value]) => `${key} = ${value}`).join('\n');

// databases와 settings는 원고의 설정을 그대로 넣을 때 쓴다.
export const startPooler = (lab, port, { databases = DATABASES, text = '', ...settings } = {}) => {
  write(lab, '/tmp/users.txt', USERS);
  const own = { ...COMMON, listen_port: port, logfile: `/tmp/pooler-${port}.log`, pidfile: `/tmp/pooler-${port}.pid`, ...settings };
  write(lab, `/tmp/pooler-${port}.ini`, `${databases}\n[pgbouncer]\n${text}\n${toIni(own)}`);
  // PgBouncer는 root로 실행되지 않는다.
  lab.inDb('gosu', 'postgres', 'pgbouncer', '-q', '-d', `/tmp/pooler-${port}.ini`);
};

// 장면마다 쓰는 PgBouncer들. scenes.mjs의 PORT와 짝이다.
export const startAll = (lab, book) => {
  const pool = (size, more = {}) => ({ pool_mode: 'transaction', default_pool_size: size, ...more });
  startPooler(lab, 6401, pool(1));
  startPooler(lab, 6402, pool(2));
  startPooler(lab, 6403, pool(1, { ignore_startup_parameters: 'statement_timeout' }));
  startPooler(lab, 6404, pool(1, { track_extra_parameters: 'statement_timeout' }));
  startPooler(lab, 6405, { default_pool_size: 1 });
  startPooler(lab, 6406, pool(2, { max_db_connections: 3 }));
  startPooler(lab, 6407, pool(1, { ignore_startup_parameters: 'options' }));
  startPooler(lab, 6408, book);
  startPooler(lab, 6409, pool(5));
  startPooler(lab, 6410, pool(1, { server_reset_query_always: 1 }));
};
