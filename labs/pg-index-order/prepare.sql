-- 주문이 열두 건뿐인 판매자(3000번)를 만든다. 테이블을 같은 순서로 다시 써서 열두 행이 한곳에 몰리지 않게 한다.
\set ON_ERROR_STOP on
ALTER TABLE orders ALTER COLUMN seller_id TYPE integer
  USING (CASE WHEN id % 83333 = 40000 THEN 3000 ELSE seller_id END);
VACUUM (FREEZE, ANALYZE) orders;
