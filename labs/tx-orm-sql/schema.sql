-- 공통 테이블(product, stock)에 버전 컬럼과, 상품을 외래 키로 가리키는 테이블을 더한다.
ALTER TABLE product ADD version integer NOT NULL DEFAULT 1;
ALTER TABLE stock   ADD version integer NOT NULL DEFAULT 1;
CREATE TABLE cart_item (product_id bigint NOT NULL REFERENCES product (id));
CREATE TABLE product_option (id bigint PRIMARY KEY, product_id bigint NOT NULL REFERENCES product (id), label text NOT NULL);
CREATE EXTENSION pg_stat_statements;
