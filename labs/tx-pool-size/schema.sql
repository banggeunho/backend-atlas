-- 재고 행 하나와, 서버가 쓰는 일반 계정. 관리자 계정은 예약분까지 쓸 수 있어 한도를 볼 수 없다.
INSERT INTO stock (product_id, warehouse_id, quantity, updated_at) SELECT n, 1, 1000, now() FROM generate_series(1, 20) AS n;
CREATE ROLE shop_app LOGIN;
CREATE ROLE shop_worker LOGIN;
GRANT SELECT, UPDATE ON stock TO shop_app, shop_worker;
