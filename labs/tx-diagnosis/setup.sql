-- 재고 행과 일반 계정. 관리자는 권한 없이도 남의 세션을 볼 수 있어 앱과 진단을 따로 확인한다.
INSERT INTO stock (product_id, warehouse_id, quantity, updated_at) SELECT n, 1, 1000, now() FROM generate_series(1, 20) AS n;
INSERT INTO orders (id, customer_id, created_at, updated_at, seller_id, total_amount, status, order_no)
SELECT n, 1, now(), now(), 1, 10000, 'paid', 'ORD-' || n FROM generate_series(1, 20) AS n;
CREATE ROLE shop_app LOGIN;
CREATE ROLE viewer LOGIN;
GRANT SELECT, INSERT, UPDATE ON stock, orders TO shop_app;
