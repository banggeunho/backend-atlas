-- 기본 크기(상품·주문 100만 행)로 다섯 테이블을 모두 채운 뒤, 장마다 기대는 분포를 확인한다.
\set ON_ERROR_STOP on
DO $$
DECLARE n bigint; m bigint;
BEGIN
  SELECT count(*) INTO n FROM orders;
  ASSERT n = 1000000, 'orders 행 수';
  SELECT count(*) FILTER (WHERE seller_id = 1) INTO n FROM orders;
  ASSERT n BETWEEN 297000 AND 303000, '1번 판매자는 약 30%';
  SELECT count(*) FILTER (WHERE seller_id = 2) INTO n FROM orders;
  ASSERT n > 100000, '2번 판매자는 10만 행 이상';
  SELECT count(*), max(c) INTO n, m
    FROM (SELECT count(*) AS c FROM orders WHERE seller_id >= 1000 GROUP BY seller_id) AS s;
  ASSERT n = 1000 AND m < 1000, '작은 판매자 1,000명, 각각 0.1% 미만';
  SELECT max(c) INTO n FROM (SELECT count(DISTINCT category_id) AS c FROM product GROUP BY brand_id) AS b;
  ASSERT n = 1, '브랜드마다 카테고리 하나';
  SELECT count(DISTINCT brand_id), count(DISTINCT category_id) INTO n, m FROM product;
  ASSERT n = 100 AND m = 50, '브랜드 100개, 카테고리 50개';
  SELECT min(c), max(c) INTO n, m FROM (SELECT count(*) AS c FROM product GROUP BY brand_id) AS b;
  ASSERT n > 9500 AND m < 10500, '브랜드마다 상품 약 1만 개';
  SELECT count(*) INTO n FROM order_item;
  ASSERT n = 2000000, 'order_item 행 수';
  SELECT count(*) INTO n
    FROM order_item i JOIN orders o ON o.id = i.order_id JOIN product p ON p.id = i.product_id
   WHERE o.seller_id = p.seller_id;
  ASSERT n = 2000000, '주문 항목의 상품은 주문을 받은 판매자의 것';
END $$;
