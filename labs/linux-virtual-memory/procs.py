import re

MIB = 1 << 20


def kib(pid, name, file="smaps_rollup"):
    with open(f"/proc/{pid}/{file}") as f:
        found = re.search(rf"^{name}:\s+(\d+) kB", f.read(), re.M)
    if not found:
        raise ValueError(f"{name}이 없음")
    return int(found[1])


def cgroup_stat(name):
    with open("/sys/fs/cgroup/memory.stat") as f:
        return int(dict(line.split() for line in f)[name])
