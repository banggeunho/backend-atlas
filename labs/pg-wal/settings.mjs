export const SETTINGS = {
  autovacuum: 'off', max_parallel_workers_per_gather: 0, max_parallel_maintenance_workers: 0,
  max_wal_size: '512MB', checkpoint_timeout: '30min',
};
export const TIMED_SETTINGS = { ...SETTINGS, checkpoint_timeout: '30s' };
