// 앞의 세 권에서 잰 값을 물음마다 나란히 놓는다. 값은 그 장의 실험 표에서 그대로 읽는다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const cell = (chapter, table, row, column) => openChapter(chapter).experimentRows(table).find(([name]) => name === row)[column];
export const T1 = async () => {
  const [column, count, one] = ['clickhouse/00-overview', '판매자마다 줄을 세기', '번호로 한 줄 찾기'];
  return [
    ['번호로 한 줄', `ClickHouse ${cell(column, 0, one, 2)}`, `PostgreSQL ${cell(column, 0, one, 1)}`],
    ['판매자마다 세기', `PostgreSQL ${cell(column, 0, count, 1)}`, `ClickHouse ${cell(column, 0, count, 2)}`],
    ['이름에서 낱말 찾기', `모든 이름 ${cell('search/01-inverted-index', 0, '운동화', 1)}개`, `역색인 ${cell('search/01-inverted-index', 0, '운동화', 2)}개`],
    ['금액 한 열 더하기', `열 전부 ${cell('warehouse/01-columns', 0, '전부', 1)}`, `한 열만 ${cell('warehouse/01-columns', 0, '금액 하나', 1)}`],
  ];
};
