"""원고의 태스크를 Airflow에 올려 기본값과 만들어지는 파드의 명세를 본다. 클러스터에는 연결하지 않는다.

프로바이더는 labs/airflow-common/.providers에 따로 받아 둔다(apache-airflow-providers-cncf-kubernetes 12.1.0).
"""
import inspect
import sys
from types import SimpleNamespace

import atlas

sys.path.append('/work/labs/airflow-common/.providers')

HEAD = '''
from datetime import timedelta
from kubernetes.client import V1ResourceRequirements
from airflow.providers.cncf.kubernetes.operators.pod import KubernetesPodOperator
from airflow.sdk import DAG, Param
with DAG("settlement", schedule=None, params={"day": Param("2026-12-28", type="string")}) as dag:
'''


def spec():
    from airflow.providers.cncf.kubernetes.operators.pod import KubernetesPodOperator
    made = {}
    body = atlas.code_of('batch/16-airflow-pod', '실패한 파드를 남기는 정산 태스크')
    exec(HEAD + '\n'.join(f'  {line}' for line in body.split('\n')), made)
    settle = made['settle']
    settle.arguments = settle.render_template(settle.arguments, {'params': made['dag'].params.dump()})
    settle.hook = SimpleNamespace(is_in_cluster=True, get_namespace=lambda: 'settlement')
    pod = settle.build_pod_request_obj()
    resources = pod.spec.containers[0].resources
    defaults = inspect.signature(KubernetesPodOperator.__init__).parameters
    plain = KubernetesPodOperator(task_id='plain')
    return {
        'defaults': [plain.on_finish_action, plain.startup_timeout_seconds, plain.schedule_timeout_seconds, defaults['log_events_on_failure'].default, plain.durable],
        'arguments': pod.spec.containers[0].args,
        'settle': [settle.on_finish_action, settle.log_events_on_failure],
        'pod': [pod.spec.restart_policy, pod.spec.active_deadline_seconds, resources.requests, resources.limits],
    }


atlas.main(spec=spec)
