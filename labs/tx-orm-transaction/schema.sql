-- 공통 테이블(stock, orders)에 쿠폰과 재고 이력을 더한다.
CREATE TABLE coupon (code text PRIMARY KEY, used_at timestamptz);
CREATE TABLE stock_log (
  id         bigint  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id bigint  NOT NULL,
  change     integer NOT NULL
);
INSERT INTO stock (product_id, updated_at, warehouse_id, quantity) VALUES (7, now(), 1, 10), (8, now(), 1, 10);
INSERT INTO coupon VALUES ('USED', now()), ('NEW', NULL);
