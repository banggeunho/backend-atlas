"""원고의 정산 DAG를 끝까지 돌려 구간과 실행 번호가 제대로 넘어가는지, 검사가 실패하면 공개하지 않는지 본다."""
import pathlib

import atlas

SHOP = '''
import pathlib
SEEN = pathlib.Path("/tmp/seen.txt")
def note(*words):
  with SEEN.open("a") as out: print(*words, file=out)
def run(day): note("run", day); return 8
def check(run_no):
  note("check", run_no)
  if pathlib.Path("/tmp/differs").exists(): raise ValueError("원본과 다름")
  return run_no
def publish(run_no): note("publish", run_no)
'''
HEAD = '''
import sys
from datetime import timedelta
import pendulum
from airflow.sdk import CronDataIntervalTimetable, DAG, task
sys.path.insert(0, "/tmp/shop")
import settlement
SEOUL = "Asia/Seoul"
START = pendulum.datetime(2026, 12, 1, tz=SEOUL)
LIMIT = timedelta(hours=7)
'''


def once():
    seen = pathlib.Path('/tmp/seen.txt')
    seen.unlink(missing_ok=True)
    try:
        atlas.airflow('dags', 'test', 'settlement', '2026-12-29T00:00:00+09:00')
    except RuntimeError:
        pass
    state = atlas.rows('SELECT state FROM dag_run ORDER BY id DESC LIMIT 1')[0][0]
    return [seen.read_text().split('\n')[:-1], state]


def dag():
    pathlib.Path('/tmp/shop').mkdir()
    pathlib.Path('/tmp/shop/settlement.py').write_text(SHOP)
    parts = [HEAD, atlas.code_of('batch/12-airflow-interval', '정산할 날짜 구하기'), atlas.code_of('batch/18-design-practice', '정산 DAG의 전체 모습')]
    atlas.install(dag='\n'.join(parts))
    atlas.airflow('pools', 'set', 'settlement_db', '12', 'DB')
    good = once()
    pathlib.Path('/tmp/differs').touch()
    return {'good': good, 'differs': once()}


atlas.main(dag=dag)
