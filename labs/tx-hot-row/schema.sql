-- 공통 테이블(stock, orders)에 조회수의 두 테이블을 더한다. 조각 테이블은 원고에서 읽어 만든다.
CREATE TABLE product_view (product_id bigint PRIMARY KEY, views bigint NOT NULL);
CREATE TABLE product_view_event (product_id bigint NOT NULL);
