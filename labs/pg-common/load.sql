-- 행을 식으로 만든다. 난수를 쓰지 않으므로 다시 실행해도 같은 행이 나온다.
--   psql -v tables=orders,order_item -v order_rows=100000 -f load.sql
-- orders_by=seller 를 주면 같은 주문을 판매자별로 모아서 저장한다(기본은 주문 시각 순서).
-- VACUUM과 ANALYZE는 하지 않는다. 그 앞뒤가 달라지는 실험이 있어 각 장에서 직접 실행한다.
\set ON_ERROR_STOP on
\if :{?tables} \else \set tables product,stock,orders,order_item,promotion \endif
\if :{?product_rows} \else \set product_rows 1000000 \endif
\if :{?order_rows} \else \set order_rows 1000000 \endif
\if :{?promotion_rows} \else \set promotion_rows 1000 \endif
\if :{?orders_by} \else \set orders_by id \endif
SELECT 'product'    = ANY (t) AS want_product,
       'stock'      = ANY (t) AS want_stock,
       'orders'     = ANY (t) AS want_orders,
       'order_item' = ANY (t) AS want_order_item,
       'promotion'  = ANY (t) AS want_promotion,
       :'orders_by' = 'seller' AS by_seller,
       :product_rows % 1000 = 0 AND :product_rows >= 2000 AS product_rows_ok
  FROM string_to_array(:'tables', ',') AS t \gset
\if :product_rows_ok \else
\warn 'product_rows는 2,000 이상이고 1,000의 배수여야 합니다. 더 적으면 상품이 없는 판매자가 생깁니다.'
SELECT 1/0;
\endif

BEGIN;
SET LOCAL timezone = 'UTC';

-- i와 seed로 정해지는 0 이상 n 미만의 수. 같은 입력이면 늘 같은 값이다.
CREATE FUNCTION pg_temp.pick(i bigint, seed bigint, n bigint) RETURNS bigint
  LANGUAGE sql IMMUTABLE
  AS $$ SELECT (hashint8extended(i, seed) & 9223372036854775807) % n $$;

-- 0~999의 칸으로 판매자를 정한다. 1번 30%, 2번 12%, 3번 3%, 4번 1%, 5번 0.5%, 6번 0.2%, 7번 0.1%.
-- 나머지 53.2%는 작은 판매자 1,000명(1000~1999번)이 나눠 갖는다.
CREATE FUNCTION pg_temp.seller(slot bigint, small bigint) RETURNS integer
  LANGUAGE sql IMMUTABLE
  AS $$ SELECT CASE WHEN slot < 300 THEN 1 WHEN slot < 420 THEN 2
                    WHEN slot < 450 THEN 3 WHEN slot < 460 THEN 4
                    WHEN slot < 465 THEN 5 WHEN slot < 467 THEN 6
                    WHEN slot < 468 THEN 7 ELSE 1000 + small END::integer $$;

\if :want_product
-- 브랜드 100개, 카테고리 50개. 브랜드마다 카테고리는 하나이고, 카테고리 하나에 브랜드가 둘 있다.
INSERT INTO product
SELECT i,
       timestamptz '2025-01-01 00:00+00' + i * interval '30 seconds',
       pg_temp.seller(i % 1000, ((i / 1000) * 532 + i % 1000 - 468) % 1000),
       brand,
       1 + (brand - 1) % 50,
       1000 * (1 + pg_temp.pick(i, 12, 200)),
       '상품 ' || lpad(i::text, 7, '0'),
       NULL
  FROM (SELECT i, 1 + pg_temp.pick(i, 11, 100) AS brand
          FROM generate_series(1, :product_rows) AS i) AS p;
\endif

\if :want_stock
INSERT INTO stock
SELECT i, timestamptz '2026-01-01 00:00+00',
       1 + pg_temp.pick(i, 21, 5), 100 + pg_temp.pick(i, 22, 900), 0, 10
  FROM generate_series(1, :product_rows) AS i;
\endif

\if :want_orders
-- 세 건씩 주문 시각이 같다. 목록을 이어 읽을 때 동점을 다뤄야 한다.
CREATE TEMP VIEW new_orders AS
SELECT i AS id,
       1 + pg_temp.pick(i, 1, 100000) AS customer_id,
       at AS created_at,
       at AS updated_at,
       pg_temp.seller(pg_temp.pick(i, 2, 1000), pg_temp.pick(i, 3, 1000)) AS seller_id,
       (1000 * (1 + pg_temp.pick(i, 4, 300)))::integer AS total_amount,
       CASE WHEN s < 5 THEN 'pending' WHEN s < 20 THEN 'paid' WHEN s < 50 THEN 'shipped'
            WHEN s < 100 THEN 'cancelled' ELSE 'delivered' END AS status,
       'ORD-' || to_char(at, 'YYYYMMDD') || '-' || lpad(i::text, 7, '0') AS order_no
  FROM (SELECT i, pg_temp.pick(i, 5, 1000) AS s,
               timestamptz '2026-01-01 00:00+00' + ((i - 1) / 3) * interval '90 seconds' AS at
          FROM generate_series(1::bigint, :order_rows) AS i) AS o;
\if :by_seller
INSERT INTO orders SELECT * FROM new_orders ORDER BY seller_id, id;
\else
INSERT INTO orders SELECT * FROM new_orders;
\endif
\endif

\if :want_order_item
-- 주문마다 1~3줄, 평균 두 줄. 상품은 그 주문의 판매자가 파는 것 가운데서 고른다.
INSERT INTO order_item
SELECT row_number() OVER (),
       order_id,
       CASE WHEN seller < 1000
            -- 상품 번호는 1부터라 0번 자리는 마지막 번호가 대신한다. 둘 다 1번 판매자의 상품이다.
            THEN coalesce(nullif(block * 1000 + first + pg_temp.pick(line, 32, width), 0), :product_rows)
            ELSE (small / 532) * 1000 + 468 + small % 532 END,
       1 + pg_temp.pick(line, 33, 3),
       1000 * (1 + pg_temp.pick(line, 34, 200))
  FROM (SELECT o AS order_id, o * 4 + n AS line, seller, first, width,
               pg_temp.pick(o * 4 + n, 31, :product_rows / 1000) AS block,
               seller - 1000 + 1000 * pg_temp.pick(o * 4 + n, 31, :product_rows / 1000 * 532 / 1000) AS small
          FROM (SELECT o, pg_temp.seller(pg_temp.pick(o, 2, 1000), pg_temp.pick(o, 3, 1000)) AS seller
                  FROM generate_series(1::bigint, :order_rows) AS o) AS picked
          LEFT JOIN (VALUES (1, 0, 300), (2, 300, 120), (3, 420, 30), (4, 450, 10),
                            (5, 460, 5), (6, 465, 2), (7, 467, 1)) AS big (id, first, width)
            ON big.id = seller
         CROSS JOIN LATERAL generate_series(1, 1 + o % 3) AS n
         ORDER BY o, n) AS item;
\endif

\if :want_promotion
-- 상품마다 7일짜리 행사가 네 번, 서로 겹치지 않는다.
INSERT INTO promotion
SELECT i, 1 + (i - 1) / 4,
       tstzrange(from_at, from_at + interval '7 days', '[)'),
       5 * (1 + pg_temp.pick(i, 41, 8)),
       'SALE-' || lpad(i::text, 6, '0')
  FROM (SELECT i, timestamptz '2026-01-01 00:00+00' + ((i - 1) % 4) * interval '30 days' AS from_at
          FROM generate_series(1::bigint, :promotion_rows) AS i) AS p;
\endif
COMMIT;
