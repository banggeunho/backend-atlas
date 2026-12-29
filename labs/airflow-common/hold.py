"""태스크를 받기만 하고 돌리지 않는 실행기. 스케줄러가 무엇을 골랐는지만 본다."""
from airflow.executors.base_executor import BaseExecutor


class HoldExecutor(BaseExecutor):
    def queue_workload(self, workload, session):
        pass

    def _process_workloads(self, workloads):
        pass

    def try_adopt_task_instances(self, tis):
        return []

    def sync(self):
        pass

    def end(self):
        pass

    def terminate(self):
        pass
