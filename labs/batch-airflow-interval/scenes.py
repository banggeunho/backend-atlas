"""일정을 적는 방법마다 정산이 받는 구간과 빠지는 하루 치를 본다."""
import datetime as dt

import pendulum
from airflow.exceptions import AirflowFailException
from airflow.sdk import DAG
from airflow.timetables.base import DataInterval, TimeRestriction
from airflow.timetables.interval import CronDataIntervalTimetable
from airflow.timetables.trigger import CronTriggerTimetable

import atlas

CHAPTER = 'batch/12-airflow-interval'
SEOUL = 'Asia/Seoul'
DAY = dt.timedelta(days=1)
DAG_CODE = atlas.code_of(CHAPTER, '구간을 밝힌 정산 DAG')
EXPLICIT = DAG_CODE[DAG_CODE.index('schedule=') + 9:DAG_CODE.index(',\n  start_date')]
STRING_DAG = DAG_CODE.replace(EXPLICIT, '"0 0 * * *"').replace('"settlement"', '"by_string"')
HOURS = [pendulum.datetime(2026, 12, 28, hour, tz=SEOUL) for hour in range(24)]
PRINTED = {
    'string': CronTriggerTimetable('0 0 * * *', timezone=SEOUL),
    'interval': CronDataIntervalTimetable('0 0 * * *', timezone=SEOUL),
    'trigger': CronTriggerTimetable('0 0 * * *', timezone=SEOUL, interval=DAY),
}


def next_run(timetable, last, start, catchup):
    return timetable.next_dagrun_info(last_automated_data_interval=last,
                                      restriction=TimeRestriction(earliest=start, latest=None, catchup=catchup))


def clock(moment):
    local = moment.in_tz(SEOUL)
    return f'{local.day}일 {local.hour}시'


def values():
    """29일 0시에 도는 실행. 첫 실행부터 차례로 넘겨 그날의 것을 찾는다."""
    target = pendulum.datetime(2026, 12, 29, tz=SEOUL)
    found = []
    for timetable in PRINTED.values():
        info = next_run(timetable, None, pendulum.datetime(2026, 12, 1, tz=SEOUL), True)
        while info.run_after < target:
            info = next_run(timetable, info.data_interval, pendulum.datetime(2026, 12, 1, tz=SEOUL), True)
        assert info.run_after == target
        start, end = info.data_interval.start, info.data_interval.end
        read = [hour for hour in HOURS if start <= hour < end]
        ds = info.logical_date.in_tz('UTC').day
        found.append([f'{clock(start)} ~ {clock(end)}', f'{ds}일', f'{len(read)}건'])
    return found


def default_is_trigger():
    """cron 문자열만 적은 DAG를 Airflow가 저장한 timetable의 종류."""
    atlas.install(by_string=STRING_DAG, settlement=DAG_CODE)
    from airflow.models.serialized_dag import SerializedDagModel
    from airflow.utils.session import create_session
    with create_session() as session:
        return {name: type(SerializedDagModel.get_dag(name, session=session).timetable).__name__ for name in ('by_string', 'settlement')}


def created(timetable, last, catchup):
    """지금까지 만들어질 실행들과, 다음 실행까지 이어 붙였을 때 처리하지 않는 하루 치의 수."""
    now = pendulum.now(SEOUL)
    today = now.start_of('day')
    info = next_run(timetable, last, today - 30 * DAY, catchup)
    runs, covered = 0, set()
    while info.run_after <= now:
        runs, last = runs + 1, info.data_interval
        covered.add(last.start)
        info = next_run(timetable, last, today - 30 * DAY, catchup)
    return runs, covered, info


def gaps():
    today = pendulum.now(SEOUL).start_of('day')
    interval, trigger = PRINTED['interval'], PRINTED['trigger']
    paused = DataInterval(today - 4 * DAY, today - 3 * DAY)
    wanted = {today - n * DAY for n in (1, 2, 3)}
    rows = []
    for catchup in (False, True):
        runs, covered, _ = created(interval, paused, catchup)
        rows.append([f'{runs}개', f'{len(wanted - covered)}개'])
    # 오늘 0시까지는 시각 방식으로 돌며 어제 하루를 처리했다. 다음에 필요한 하루는 오늘이다.
    for timetable in (interval, trigger):
        runs, _, info = created(timetable, DataInterval.exact(today), False)
        assert runs == 0
        rows.append(['다음 날부터', f'{(info.data_interval.start - today).days}개'])
    return rows


def manual():
    atlas.install(by_string=STRING_DAG, settlement=DAG_CODE)
    result = {}
    for name in ('by_string', 'settlement'):
        atlas.airflow('dags', 'trigger', name)
        atlas.airflow('dags', 'trigger', name, '-l', '2026-12-20T00:00:00+09:00')
        plain, dated = atlas.rows('SELECT data_interval_start, data_interval_end FROM dag_run WHERE dag_id = ? ORDER BY id', name)
        start, end = (pendulum.parse(value) for value in dated)
        today = pendulum.now(SEOUL).start_of('day')
        result[name] = [plain == (None, None), start == end, (start, end) == (today - DAY, today)]
    return result


def backfill():
    atlas.install(settlement=DAG_CODE)
    command = atlas.code_of(CHAPTER, '빠진 이틀을 만들기').replace('\\\n', '').split()[1:]
    bare = [arg.replace('T00:00:00+09:00', '') for arg in command]
    count = lambda out: sum(line.startswith('| 2026') for line in out.splitlines())
    return [count(atlas.airflow(*command)), count(atlas.airflow(*bare))]


def repair():
    """0건으로 성공한 28일 0시의 실행이 있는데 timetable을 바꾸고 27일, 28일 치를 backfill한다."""
    command = atlas.code_of(CHAPTER, '빠진 이틀을 만들기').replace('\\\n', '').split()[1:]
    command = [arg.replace('12-27', '12-28').replace('12-26', '12-27') for arg in command if arg != '--dry-run']
    spans = lambda: [[clock(pendulum.parse(a)), clock(pendulum.parse(b))] for a, b in atlas.rows('SELECT data_interval_start, data_interval_end FROM dag_run ORDER BY logical_date')]
    found = []
    for extra, delete in (([], False), (['--reprocess-behavior', 'completed'], False), ([], True)):
        atlas.install(settlement=STRING_DAG.replace('by_string', 'settlement'))
        for table in ('backfill_dag_run', 'backfill', 'dag_run'):
            change(f'DELETE FROM {table}')
        atlas.airflow('dags', 'trigger', 'settlement', '-l', '2026-12-28T00:00:00+09:00')
        change("UPDATE dag_run SET state = 'success', data_interval_start = logical_date, data_interval_end = logical_date")
        atlas.install(settlement=DAG_CODE)
        if delete:
            change('DELETE FROM dag_run')
        atlas.airflow(*command, *extra)
        found.append(spans())
    return found


def change(sql):
    import sqlite3
    with sqlite3.connect(atlas.METADATA) as db:
        db.execute(sql)


def guard():
    scope = {}
    exec(atlas.code_of(CHAPTER, '정산할 날짜 구하기'), scope)
    start = pendulum.datetime(2026, 12, 27, 15)
    refused = []
    for pair in ((None, None), (start, start)):
        try:
            scope['target_day'](*pair)
        except AirflowFailException:
            refused.append(True)
    return [scope['target_day'](start, start + DAY), refused]


atlas.main(values=values, kinds=default_is_trigger, gaps=gaps, manual=manual, backfill=backfill, repair=repair, guard=guard)
