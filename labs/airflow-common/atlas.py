"""원고의 코드 조각을 꺼내고 Airflow 명령을 실행한다. 컨테이너 안의 장면이 함께 쓴다."""
import json
import os
import pathlib
import sqlite3
import subprocess
import sys

DAGS = pathlib.Path('/tmp/dags')
METADATA = '/opt/airflow/airflow.db'


def code_of(chapter, title):
    book = json.loads(pathlib.Path(f'/work/content/{chapter}.json').read_text())
    codes = [block['code'] for section in book['sections'] for block in section['blocks'] if 'code' in block]
    return next(code['source'] for code in codes if code['title'] == title)


def airflow(*args):
    done = subprocess.run(['airflow', *args], capture_output=True, text=True)
    if done.returncode != 0:
        raise RuntimeError(f'airflow {args}: {done.returncode}\n{done.stdout}{done.stderr}')
    return done.stdout


def install(**dags):
    """DAG 파일을 놓고 메타데이터 DB에 올린다."""
    DAGS.mkdir(exist_ok=True)
    for name, source in dags.items():
        (DAGS / f'{name}.py').write_text(source)
    airflow('db', 'migrate')
    airflow('dags', 'reserialize')


def rows(sql, *params):
    with sqlite3.connect(f'file:{METADATA}?mode=ro', uri=True) as db:
        return db.execute(sql, params).fetchall()


def main(**scenes):
    print(json.dumps(scenes[sys.argv[1]](), ensure_ascii=False, default=str), flush=True)
    # 끝낼 때 Airflow의 비동기 DB 연결이 남기는 오류가 결과 뒤에 섞이지 않게 바로 끝낸다.
    os._exit(0)
