-- 7장의 멱등키. 작업과 결제 테이블은 시험이 8장과 이 장의 원고에서 읽어 만든다.
CREATE TABLE order_request (
  customer_id bigint NOT NULL,
  idem_key    text   NOT NULL,
  order_id    bigint NOT NULL,
  UNIQUE (customer_id, idem_key)
);
INSERT INTO stock (product_id, updated_at, warehouse_id, quantity)
SELECT n, now(), 1, 100 FROM generate_series(1, 20) AS n;
