-- 다섯 테이블을 만든다. 필요한 것만 고른다.
--   psql -v tables=orders,order_item -f schema.sql
-- 보조 인덱스, 외래 키, 기간 겹침 제약은 여기 없다. constraints.sql이나 각 장의 실험에서 더한다.
\set ON_ERROR_STOP on
\if :{?tables} \else \set tables product,stock,orders,order_item,promotion \endif
SELECT 'product'    = ANY (t) AS want_product,
       'stock'      = ANY (t) AS want_stock,
       'orders'     = ANY (t) AS want_orders,
       'order_item' = ANY (t) AS want_order_item,
       'promotion'  = ANY (t) AS want_promotion
  FROM string_to_array(:'tables', ',') AS t \gset

\if :want_product
CREATE TABLE product (
  id          bigint      PRIMARY KEY,
  created_at  timestamptz NOT NULL,
  seller_id   integer     NOT NULL,
  brand_id    integer     NOT NULL,
  category_id integer     NOT NULL,
  price       integer     NOT NULL CHECK (price >= 0),
  name        text        NOT NULL,
  attrs       jsonb
);
\endif

\if :want_stock
CREATE TABLE stock (
  product_id   bigint      PRIMARY KEY,
  updated_at   timestamptz NOT NULL,
  warehouse_id integer     NOT NULL,
  quantity     integer     NOT NULL CHECK (quantity >= 0),
  reserved     integer     NOT NULL DEFAULT 0,
  safety       integer     NOT NULL DEFAULT 0
);
\endif

\if :want_orders
CREATE TABLE orders (
  id           bigint      PRIMARY KEY,
  customer_id  bigint      NOT NULL,
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL,
  seller_id    integer     NOT NULL,
  total_amount integer     NOT NULL CHECK (total_amount >= 0),
  status       text        NOT NULL
    CHECK (status IN ('pending', 'paid', 'shipped', 'delivered', 'cancelled')),
  order_no     text        NOT NULL
);
\endif

\if :want_order_item
CREATE TABLE order_item (
  id         bigint  PRIMARY KEY,
  order_id   bigint  NOT NULL,
  product_id bigint  NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  unit_price integer NOT NULL CHECK (unit_price >= 0)
);
\endif

\if :want_promotion
CREATE TABLE promotion (
  id               bigint    PRIMARY KEY,
  product_id       bigint    NOT NULL,
  period           tstzrange NOT NULL CHECK (NOT isempty(period)),
  discount_percent integer   NOT NULL CHECK (discount_percent BETWEEN 1 AND 99),
  code             text      NOT NULL
);
\endif
