-- 표 사이의 규칙. 다섯 테이블이 모두 있고 행을 넣은 뒤에 실행한다.
\set ON_ERROR_STOP on
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE promotion ADD CONSTRAINT promotion_no_overlap
  EXCLUDE USING gist (product_id WITH =, period WITH &&);
ALTER TABLE stock      ADD FOREIGN KEY (product_id) REFERENCES product (id);
ALTER TABLE order_item ADD FOREIGN KEY (order_id)   REFERENCES orders (id);
ALTER TABLE order_item ADD FOREIGN KEY (product_id) REFERENCES product (id);
ALTER TABLE promotion  ADD FOREIGN KEY (product_id) REFERENCES product (id);
