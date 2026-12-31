"""검증이 실패한 정산과 건너뛴 정산에서 DAG 실행의 상태를 본다. 원고의 조각을 DAG 안에 그대로 넣는다."""
import json
import pathlib
import subprocess
import sys

import atlas

CHAPTER = 'batch/14-airflow-hidden-failure'
LEAF = atlas.code_of(CHAPTER, '상황의 DAG: 언제나 지우기')
PAIR = atlas.code_of(CHAPTER, '임시 표를 준비하고 치우기')
WATCH = atlas.code_of(CHAPTER, '실패를 지켜보는 태스크')
JOIN = atlas.code_of(CHAPTER, '분기 뒤에서 만나는 태스크')

HEAD = '''import pendulum
from airflow.sdk import DAG, task
from airflow.sdk.exceptions import AirflowFailException


def run(sql):
    print(sql)


with DAG("settlement", schedule=None, start_date=pendulum.datetime(2026, 12, 1), catchup=False) as dag:
'''
WORK = '''
@task
def calculate():
    pass

@task
def verify(loaded=None):
    raise AirflowFailException("원본과 다름")

@task
def publish(checked=None):
    pass

'''
BRANCH = '''
@task.branch
def choose():
    return "daily"

@task
def daily():
    pass

@task
def monthly():
    pass

{publish}

done = publish()
choose() >> [daily(), monthly()] >> done
'''
DEFAULT = '@task\ndef publish():\n  ...'
EMPTY = '''
@task
def split():
    return []

@task
def calculate(chunk):
    pass

@task
def publish():
    pass

calculate.expand(chunk=split()) >> publish()
'''
SWALLOW = '''
@task
def calculate():
    try:
        raise ValueError("계산 오류")
    except ValueError as error:
        print(error)

@task
def publish():
    pass

calculate() >> publish()
'''
RUNNER = '''
from airflow.models.taskinstance import TaskInstance
from airflow.utils.session import create_session
from sqlalchemy import select
result = dag.test()
with create_session() as session:
    states = {ti.task_id: str(ti.state) for ti in session.scalars(select(TaskInstance).where(TaskInstance.run_id == result.run_id))}
import json
print(json.dumps([str(result.state), states]))
'''


def write(body):
    source = HEAD + '\n'.join(f'  {line}' for line in body.splitlines()) + '\n'
    atlas.install(settlement=source)
    return source


def finish(body):
    path = pathlib.Path('/tmp/once.py')
    path.write_text(write(body) + RUNNER)
    done = subprocess.run([sys.executable, str(path)], capture_output=True, text=True, check=True)
    return json.loads(done.stdout.strip().splitlines()[-1])


WATCHED = WORK + LEAF + '\n\n' + WATCH
STATE = {'success': '성공', 'failed': '실패'}


def failures():
    rows = []
    for body in (WORK + LEAF, WORK + LEAF.replace('(trigger_rule="all_done")', ''), WORK + PAIR, WATCHED):
        state, tasks = finish(body)
        assert (tasks['verify'], tasks['publish']) == ('failed', 'upstream_failed')
        rows.append(['실행됨' if tasks['drop_table'] == 'success' else '실행 안 됨', STATE[state]])
    return rows


def skips():
    rows = []
    for body in (BRANCH.format(publish=DEFAULT), BRANCH.format(publish=JOIN), EMPTY, SWALLOW):
        state, tasks = finish(body)
        rows.append([{'success': '실행됨', 'skipped': '건너뜀'}[tasks['publish']], STATE[state]])
    return rows


def watcher_rests():
    """실패가 없으면 지켜보는 태스크는 건너뛰고 DAG 실행은 성공이다."""
    state, tasks = finish(WATCHED.replace('raise AirflowFailException("원본과 다름")', 'pass'))
    return [state, tasks['watcher']]


def cleared():
    """clear한 뒤 상태가 비워진 태스크."""
    found = []
    for options in (['-t', '^verify$'], ['-t', '^calculate$', '-d']):
        finish(WORK + PAIR)
        [[run_id]] = atlas.rows('SELECT run_id FROM dag_run ORDER BY id DESC LIMIT 1')
        atlas.airflow('tasks', 'clear', 'settlement', '-y', *options)
        found.append(sorted(name for [name] in atlas.rows('SELECT task_id FROM task_instance WHERE state IS NULL AND run_id = ?', run_id)))
    return found


atlas.main(failures=failures, skips=skips, watcher=watcher_rests, cleared=cleared)
