CREATE TABLE products (
  id integer PRIMARY KEY,
  stock integer NOT NULL CHECK (stock >= 0),
  version integer NOT NULL
);

CREATE TABLE orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id integer NOT NULL REFERENCES products (id)
);
