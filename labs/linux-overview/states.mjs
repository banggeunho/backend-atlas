// 스레드 상태 한 글자와 CPU에서 실행한 시간을 /proc에서 읽는다.
// stat의 이름 칸에는 공백과 괄호가 들어갈 수 있어 마지막 괄호 뒤부터 읽는다.
export const stateOf = (stat) => stat.slice(stat.lastIndexOf(')') + 2)[0];

export const ranMs = (schedstat) => Number(schedstat.split(' ')[0]) / 1_000_000;

// 스레드 여럿을 한 글자로 줄인다. 하나라도 실행 가능하면 R, 아니면 디스크 대기 D, 모두 잠들었으면 S다.
export const summarizeStates = (states) => ['R', 'D'].find((state) => states.includes(state)) ?? 'S';

export const share = (values, wanted) => `${Math.round((100 * values.filter((value) => value === wanted).length) / values.length)}%`;
