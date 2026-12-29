"""오늘 정산이 backfill과 함께 풀 앞에 섰을 때 스케줄러가 무엇을 고르는지 본다."""
import pathlib
import sqlite3

import atlas

CHAPTER = 'batch/13-airflow-waiting'
TASK = atlas.code_of(CHAPTER, '칸 셋을 쓰는 정산 태스크')
BACKFILL = atlas.code_of(CHAPTER, '적은 수로 지난날 채우기').replace('\\\n', '').split()[1:]
HOOK = atlas.code_of(CHAPTER, 'backfill만 다른 풀로 보내기')
HEAD = '''import pendulum
from airflow.sdk import DAG, CronDataIntervalTimetable, task
SCHEDULE = CronDataIntervalTimetable("0 0 * * *", timezone="Asia/Seoul")
START = pendulum.datetime(2026, 11, 1, tz="Asia/Seoul")
'''
SETTINGS = pathlib.Path('/tmp/local/airflow_local_settings.py')


def dag(name, body):
    lines = '\n'.join(f'    {line}' for line in body.splitlines())
    return f'{HEAD}with DAG("{name}", schedule=SCHEDULE, start_date=START, catchup=False, max_active_runs=1):\n{lines}\n    settle()\n'


def change(sql, *params):
    with sqlite3.connect(atlas.METADATA) as db:
        db.execute(sql, params)


def pool(name, slots):
    atlas.airflow('pools', 'set', name, str(slots), 'lab')


def fresh(policy='', **dags):
    pathlib.Path(atlas.METADATA).unlink(missing_ok=True)
    for old in atlas.DAGS.glob('*.py'):
        old.unlink()
    SETTINGS.parent.mkdir(exist_ok=True)
    SETTINGS.write_text(policy)
    atlas.install(**dags)
    pool('settlement_db', 12)
    pool('backfill', 6)


def backfill(name, runs):
    command = [*BACKFILL[:-1], str(runs)]
    command[command.index('--dag-id') + 1] = name
    atlas.airflow(*command)


def look(loops=6):
    atlas.airflow('scheduler', '-n', str(loops))


def queued(kind, dag_id='settlement'):
    """풀의 칸을 얻어 실행기에 넘어간 태스크의 수."""
    [[count]] = atlas.rows("""SELECT count(*) FROM task_instance t JOIN dag_run r ON r.dag_id = t.dag_id AND r.run_id = t.run_id
        WHERE t.state IN ('queued', 'running') AND r.run_type = ? AND t.dag_id = ?""", kind, dag_id)
    return count


def doors():
    """같은 DAG의 backfill과 오늘 실행이 풀 12칸을 다툰다."""
    weighted = TASK.replace('pool_slots=3', 'pool_slots=3,\n  priority_weight=100')
    cases = [(TASK, 6, ''), (weighted, 6, ''), (TASK, 3, ''), (TASK, 6, HOOK)]
    rows = []
    for body, runs, policy in cases:
        fresh(policy, settlement=dag('settlement', body))
        backfill('settlement', runs)
        atlas.airflow('dags', 'unpause', 'settlement')
        look()
        [[running]] = atlas.rows("SELECT count(DISTINCT run_type) FROM dag_run WHERE state = 'running'")
        assert running == 2
        rows.append([f'{queued("backfill")}개', '넘겨짐' if queued('scheduled') else '기다림'])
    return rows


def crowd():
    """칸이 하나씩 날 때, 한 칸짜리 지난 태스크와 세 칸짜리 오늘 태스크 가운데 무엇이 들어가나."""
    small = TASK.replace('pool_slots=3', 'pool_slots=1')
    cases = [TASK, TASK.replace('pool_slots=3', 'pool_slots=3,\n  priority_weight=100'), TASK.replace('settlement_db', 'today')]
    rows = []
    for body in cases:
        fresh(past=dag('past', small), settlement=dag('settlement', body))
        pool('today', 3)
        backfill('past', 20)
        atlas.airflow('dags', 'unpause', 'past')
        look()
        assert occupied() == 12
        change("UPDATE task_instance SET state = 'running' WHERE state = 'queued'")
        atlas.airflow('dags', 'unpause', 'settlement')
        for _ in range(3):
            change("UPDATE task_instance SET state = 'success' WHERE id = (SELECT id FROM task_instance WHERE state IN ('running', 'queued') AND dag_id = 'past' LIMIT 1)")
            look(3)
        rows.append([f'{occupied() - 9}개', '넘겨짐' if queued('scheduled') else '기다림'])
    return rows


def occupied():
    [[count]] = atlas.rows("SELECT count(*) FROM task_instance WHERE state IN ('queued', 'running') AND dag_id = 'past'")
    return count


def states():
    """기다리는 상태마다 풀에 남는 칸."""
    fresh(settlement=dag('settlement', TASK.replace('pool_slots=3', 'pool_slots=1')))
    backfill('settlement', 12)
    atlas.airflow('dags', 'unpause', 'settlement')
    look()
    from airflow.models.pool import Pool
    found, before = {}, 'queued'
    change("UPDATE task_instance SET state = NULL WHERE state <> 'queued'")
    for state in ('queued', 'running', 'up_for_reschedule', 'deferred', 'scheduled'):
        change("UPDATE task_instance SET state = ? WHERE state = ?", state, before)
        before = state
        found[state] = Pool.slots_stats()['settlement_db']['open']
    change("UPDATE task_instance SET state = 'running' WHERE state = 'scheduled'")
    pool('settlement_db', 2)
    [[running]] = atlas.rows("SELECT count(*) FROM task_instance WHERE state = 'running'")
    return found | {'shrunk': running}


atlas.main(doors=doors, crowd=crowd, states=states)
