// 뉴욕의 매주 오전 9시 예약을 두 방법으로 이어 가고, 일광 절약 시간이 바뀌는 날의 시각을 바꿔 본다.
const ZONE = 'America/New_York';
const local = "to_char((%s) AT TIME ZONE 'America/New_York', 'MM-DD HH24:MI')";
export const T1 = async (main) => {
  const rows = [];
  for (const week of [0, 1, 2]) {
    const row = await main.one(`SELECT ${local.replace('%s', "(timestamp '2027-03-08 09:00' AT TIME ZONE $1::text) + make_interval(hours => 168 * $2::int)")} AS moment, ${local.replace('%s', "(timestamp '2027-03-08 09:00' + make_interval(days => 7 * $2::int)) AT TIME ZONE $1::text")} AS wall`, [ZONE, week]);
    rows.push([`${week + 1}번째`, row.moment, row.wall]);
  }
  return rows;
};
export const T2 = async (main) => {
  const rows = [];
  for (const [label, text] of [['봄에 건너뛴 시각', '2027-03-14 02:30'], ['가을에 두 번 오는 시각', '2027-11-07 01:30'], ['보통 날', '2027-06-01 09:00']]) {
    const { back, twin } = await main.one(`SELECT ${local.replace('%s', '($1::timestamp AT TIME ZONE $2::text)')} AS back, ${local.replace('%s', "(($1::timestamp AT TIME ZONE $2::text) - interval '1 hour')")} AS twin`, [text, ZONE]);
    rows.push([label, text.slice(5), back, twin]);
  }
  return rows;
};
