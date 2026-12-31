// 논리 복제를 쓰는 실습의 DB 설정
export const PAIR_SETTINGS = { wal_level: 'logical', max_logical_replication_workers: '8', max_worker_processes: '16' };
