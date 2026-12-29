-- 7장의 멱등키와 8장의 작업 행. 결제, 합계, 작업 테이블의 정의는 시험이 앞 장의 원고에서 읽는다.
CREATE TABLE order_request (
  customer_id bigint NOT NULL,
  idem_key    text   NOT NULL,
  order_id    bigint NOT NULL,
  CONSTRAINT order_request_key UNIQUE (customer_id, idem_key)
);
CREATE DATABASE provider;
\c provider
CREATE TABLE charge (order_id bigint NOT NULL, approved_at timestamptz NOT NULL DEFAULT now());
