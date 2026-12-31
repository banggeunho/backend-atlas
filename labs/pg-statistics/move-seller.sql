-- 새로 입점한 판매자(8번)의 지난 주문 9만 건과 주문 항목 18만 줄을 한꺼번에 옮긴다.
\set ON_ERROR_STOP on
SET timezone = 'UTC';
INSERT INTO orders
SELECT 1000000 + i, 1 + i % 100000, at, at, 8, 1000 * (1 + i % 300), 'delivered',
       'ORD-' || to_char(at, 'YYYYMMDD') || '-' || lpad((1000000 + i)::text, 7, '0')
  FROM (SELECT i, timestamptz '2025-01-01 00:00+00' + i * interval '100 seconds' AS at
          FROM generate_series(1::bigint, 90000) AS i) AS moved;
INSERT INTO order_item
SELECT 2000000 + i, 1000000 + 1 + (i - 1) / 2, 1 + i % 1000000, 1, 1000
  FROM generate_series(1::bigint, 180000) AS i;
