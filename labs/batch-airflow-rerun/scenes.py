"""신호가 끊긴 옛 시도와 새 시도가 함께 저장하는지, 다시 하는 방법마다 진행 위치가 남는지 본다.

업무 DB는 SQLite 파일로 대신한다. SQLite에는 행 락이 없어 원고의 FOR SHARE만 뺀다(쓰기는 원래 하나씩 한다).
"""
import os
import pathlib
import sqlite3
import subprocess
import sys
import time
import urllib.request

import atlas

CHAPTER = 'batch/15-airflow-rerun'
WORK = '/tmp/work.db'
CHUNKS = 20
PARTS = '\n\n'.join(atlas.code_of(CHAPTER, title) for title in ('시작할 때 세대를 올리기', '내 세대일 때만 저장하기'))
FENCED = PARTS.replace('\n    FOR SHARE', '').replace('%s', '?')

DAG = f'''
import sqlite3, time
import pendulum
from airflow.sdk import DAG, task
from airflow.sdk.exceptions import AirflowFailException

{FENCED}

def save_only(db, run_no, mine, chunk, amount):
  db.execute("INSERT INTO chunk_sums (run_no, chunk_no, amount) VALUES (?, ?, ?)", [run_no, chunk, amount])

with DAG("settlement", schedule=None, start_date=pendulum.datetime(2026, 12, 1), catchup=False):
  @task(retries=1, retry_delay=pendulum.duration(seconds=1))
  def settle(ti=None, task_state_store=None):
    db = sqlite3.connect("{WORK}", timeout=20, isolation_level=None)
    mine = claim(db, 1)
    db.execute("INSERT INTO starts VALUES (?, ?, ?)", [ti.try_number, time.time(), task_state_store.get("last")])
    store = SAVE
    done = DONE
    for chunk in range(1, {CHUNKS} + 1):
      if chunk in done: continue
      store(db, 1, mine, chunk, ti.try_number)
      if chunk == 3: task_state_store.set("last", chunk)
      time.sleep(1)
  settle()
'''
DONE = '{n for (n,) in db.execute("SELECT chunk_no FROM chunk_sums")}'
SIGNAL_LOST = {
    'AIRFLOW__WORKERS__MIN_HEARTBEAT_INTERVAL': '600',
    'AIRFLOW__SCHEDULER__TASK_INSTANCE_HEARTBEAT_TIMEOUT': '8',
    'AIRFLOW__SCHEDULER__TASK_INSTANCE_HEARTBEAT_TIMEOUT_DETECTION_INTERVAL': '3',
    'AIRFLOW__CORE__EXECUTION_API_SERVER_URL': 'http://127.0.0.1:8080/execution/',
    'AIRFLOW__CORE__PARALLELISM': '2',
    'AIRFLOW_API_APPS': 'execution',
    'MALLOC_ARENA_MAX': '2',
}


def wait(check, what, limit=90):
    until = time.time() + limit
    while time.time() < until:
        found = check()
        if found:
            return found
        time.sleep(0.5)
    raise RuntimeError(f'기다렸지만 되지 않음: {what}')


def api_up():
    try:
        return urllib.request.urlopen('http://127.0.0.1:8080/execution/health', timeout=1).status == 200
    except OSError:
        return False


def work(sql):
    with sqlite3.connect(WORK, timeout=20) as db:
        return db.execute(sql).fetchall()


def settle_with(save, done):
    for path in (WORK, f'{WORK}-wal', f'{WORK}-shm', atlas.METADATA):
        pathlib.Path(path).unlink(missing_ok=True)
    work('PRAGMA journal_mode = wal')
    work('CREATE TABLE runs (run_no int, generation int)')
    work('INSERT INTO runs VALUES (1, 0)')
    work('CREATE TABLE starts (try int, at real, last text)')
    work("CREATE TABLE chunk_sums (run_no int, chunk_no int, amount int, at real DEFAULT (unixepoch('subsec')))")
    atlas.install(settlement=DAG.replace('SAVE', save).replace('DONE', done))
    atlas.airflow('dags', 'unpause', 'settlement')
    atlas.airflow('dags', 'trigger', 'settlement')
    env = os.environ | SIGNAL_LOST
    quiet = {'stdout': subprocess.DEVNULL, 'stderr': subprocess.DEVNULL, 'env': env}
    api = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'airflow.api_fastapi.main:app', '--port', '8080'], **quiet)
    wait(api_up, 'API 서버')
    scheduler = subprocess.Popen(['airflow', 'scheduler', '--skip-serve-logs'], **quiet)
    try:
        wait(lambda: len(work('SELECT 1 FROM starts')) == 2, '새 시도')
        states = dict(atlas.rows('SELECT try_number, state FROM task_instance'))
        time.sleep(6)
    finally:
        scheduler.terminate()
        scheduler.wait(30)
        api.terminate()
        api.wait(30)
    [(_, second_at, last)] = work('SELECT * FROM starts WHERE try = 2')
    late = work(f'SELECT count(*) FROM chunk_sums WHERE amount = 1 AND at > {second_at}')[0][0]
    twice = work('SELECT count(*) FROM (SELECT 1 FROM chunk_sums GROUP BY chunk_no HAVING count(*) > 1)')[0][0]
    return late, twice, last, states[1]


def overlap():
    """새 시도가 세대를 올려 커밋한 뒤의 저장만 센다. 두 쪽 모두 끝난 묶음은 건너뛰고, 다른 것은 세대 확인뿐이다."""
    return {name: settle_with(*how) for name, how in {'status': ('save_only', DONE), 'fenced': ('save', DONE)}.items()}


def kept():
    from airflow.api_fastapi.app import create_app
    from fastapi.testclient import TestClient
    atlas.install(settlement=DAG.replace('SAVE', 'save').replace('DONE', DONE))
    atlas.airflow('dags', 'trigger', 'settlement')
    [(run_id, dag_run_id)] = atlas.rows('SELECT run_id, id FROM dag_run')
    client = TestClient(create_app(apps='all'))
    client.headers['Authorization'] = f"Bearer {client.get('/auth/token').json()['access_token']}"

    def seed():
        with sqlite3.connect(atlas.METADATA, timeout=20) as db:
            db.execute('DELETE FROM task_state_store')
            db.execute("""INSERT INTO task_state_store (dag_run_id, task_id, region_index, region_id, key, dag_id, run_id, value, updated_at)
                VALUES (?, 'settle', -1, '00000000000000000000000000000000', 'last', 'settlement', ?, '3', '2026-12-29 00:00:00')""", [dag_run_id, run_id])
            db.execute("UPDATE task_instance SET state = 'failed'")
            db.execute("UPDATE dag_run SET state = 'failed'")

    def post(path, body):
        client.post(f'/api/v2/dags/settlement/{path}', json=body | {'dry_run': False}).raise_for_status()

    one = {'task_ids': ['settle'], 'dag_run_id': run_id, 'only_failed': False}
    quoted = urllib.request.quote(run_id, safe='')
    ways = [
        lambda: post('clearTaskInstances', one),
        lambda: post('clearTaskInstances', one | {'keep_task_state': True}),
        lambda: post(f'dagRuns/{quoted}/clear', {}),
        lambda: atlas.airflow('tasks', 'clear', 'settlement', '-y'),
    ]
    found = []
    for clear in ways:
        seed()
        clear()
        waiting = atlas.rows('SELECT count(*) FROM task_instance WHERE state IS NULL')[0][0]
        assert waiting == 1
        found.append(atlas.rows('SELECT count(*) FROM task_state_store')[0][0] == 1)
    return found


atlas.main(overlap=overlap, kept=kept)
