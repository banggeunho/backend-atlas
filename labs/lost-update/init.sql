CREATE TABLE stock (
  product_id bigint PRIMARY KEY,
  quantity integer NOT NULL CHECK (quantity >= 0),
  version integer NOT NULL
);

CREATE TABLE orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id bigint NOT NULL
);
