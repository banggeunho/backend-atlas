-- 회원 2, 4, …, 20000이 주문을 하나씩 했다. 새 주문의 번호는 이어진다.
CREATE TABLE purchase (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id bigint NOT NULL, product_id bigint NOT NULL, quantity integer NOT NULL);
CREATE TABLE stock_row (product_id bigint PRIMARY KEY, quantity integer NOT NULL CHECK (quantity >= 0));
CREATE SEQUENCE order_ids;
