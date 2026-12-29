-- 멱등키 테이블. 처음에는 유니크 제약이 없던 모습으로 만들고 시험에서 제약을 더한다.
CREATE TABLE order_request (
  customer_id bigint      NOT NULL,
  idem_key    text        NOT NULL,
  order_id    bigint      NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_request_lookup ON order_request (customer_id, idem_key);
