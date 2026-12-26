// 0: 비어 있음, 1: 쥔 스레드가 있음, 2: 쥔 스레드가 있고 기다리는 스레드도 있을 수 있음
const OPEN = 0;
const LOCKED = 1;
const WAITED = 2;
const TIMED_OUT = '락을 제한 시간 안에 얻지 못함';

export class LockTimeout extends Error {}

export class Mutex {
  constructor(cells, index = 0, { wait = Atomics.wait, now = () => performance.now() } = {}) {
    this.cells = cells;
    this.index = index;
    this.wait = wait;
    this.now = now;
    this.waits = 0;
  }

  lock(timeoutMs = Infinity) {
    const { cells, index } = this;
    if (Atomics.compareExchange(cells, index, OPEN, LOCKED) === OPEN) return;
    const deadline = this.now() + timeoutMs;
    while (Atomics.exchange(cells, index, WAITED) !== OPEN) this.sleep(deadline);
  }

  // 여기에 올 때 값은 이미 2이므로, 포기하고 나가도 락을 쥔 스레드가 다음 대기자를 깨운다.
  // 깨어난 스레드('ok')는 시간이 지났어도 먼저 락을 얻어 본다. 그냥 나가면 깨우는 신호가 사라진다.
  sleep(deadline) {
    const left = deadline - this.now();
    if (left <= 0) throw new LockTimeout(TIMED_OUT);
    this.waits += 1;
    if (this.wait(this.cells, this.index, WAITED, left) === 'timed-out') throw new LockTimeout(TIMED_OUT);
  }

  unlock() {
    const { cells, index } = this;
    if (Atomics.exchange(cells, index, OPEN) === WAITED) Atomics.notify(cells, index, 1);
  }

  run(task, timeoutMs) {
    this.lock(timeoutMs);
    try {
      return task();
    } finally {
      this.unlock();
    }
  }
}
