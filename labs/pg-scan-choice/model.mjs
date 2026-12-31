// 비트맵, 캐시, 모인 정도를 뺀 단순한 비용 모형. 상수는 PostgreSQL의 기본값이다.
const SEQ_PAGE = 1;
const TUPLE = 0.01;
const OPERATOR = 0.0025;

export const seqScanCost = ({ pages, rows }) => pages * SEQ_PAGE + rows * (TUPLE + OPERATOR);

// 행마다 테이블 페이지를 하나씩 따로 읽는다고 볼 때 두 비용이 같아지는 행의 비율
export const costBreakEven = (table, randomPageCost) => seqScanCost(table) / (randomPageCost + TUPLE) / table.rows;

export const pageBreakEven = ({ pages, rows }) => pages / rows;
