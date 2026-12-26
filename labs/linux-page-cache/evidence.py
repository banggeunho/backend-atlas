"""커널이 이 컨테이너에 남긴 누적 값을 읽는다."""
import mmap
import resource
import sys
from pathlib import Path

MIB = 1024 * 1024
CGROUP = Path("/sys/fs/cgroup")


def parse_flat(text):
    """'이름 값'이 줄마다 있는 파일."""
    return {name: int(value) for name, value in (line.split() for line in text.splitlines())}


def parse_io(text):
    """io.stat의 디스크마다 있는 값을 이름별로 더한다."""
    total = {"rbytes": 0, "wbytes": 0, "rios": 0, "wios": 0}
    for line in text.splitlines():
        for pair in line.split()[1:]:
            name, value = pair.split("=")
            if name in total:
                total[name] += int(value)
    return total


def snapshot():
    cpu = parse_flat((CGROUP / "cpu.stat").read_text())
    memory = parse_flat((CGROUP / "memory.stat").read_text())
    disk = parse_io((CGROUP / "io.stat").read_text())
    return {
        "program_cpu_s": cpu["user_usec"] / 1e6,
        "kernel_cpu_s": cpu["system_usec"] / 1e6,
        "cpu_periods": cpu["nr_periods"],
        "throttled_periods": cpu["nr_throttled"],
        "read_bytes": disk["rbytes"],
        "reads": disk["rios"],
        "writes": disk["wbytes"],
        "refault_bytes": memory["workingset_refault_file"] * mmap.PAGESIZE,
        "major_faults": resource.getrusage(resource.RUSAGE_SELF).ru_majflt,
    }


def difference(before, after):
    return {name: after[name] - before[name] for name in before}


def proactive_reclaim():
    """한도와 상관없이 바깥에서 비워 간 페이지 수."""
    return parse_flat((CGROUP / "memory.stat").read_text()).get("pgsteal_proactive", 0)


def undisturbed(action, count=proactive_reclaim, tries=5):
    """가상 머신이 메모리를 돌려받으려고 캐시를 비운 회차는 버리고 다시 잰다."""
    for _ in range(tries):
        before = count()
        result = action()
        if count() == before:
            return result
        print("측정 중에 캐시가 비워져 다시 잽니다", file=sys.stderr, flush=True)
    raise RuntimeError(f"{tries}번 모두 측정 중에 캐시가 비워짐")


def memory_use():
    memory = parse_flat((CGROUP / "memory.stat").read_text())
    return {
        "current": int((CGROUP / "memory.current").read_text()),
        "anon": memory["anon"],
        "file_cache": memory["file"] - memory["shmem"],  # file에는 tmpfs와 공유 메모리도 들어 있다
    }
