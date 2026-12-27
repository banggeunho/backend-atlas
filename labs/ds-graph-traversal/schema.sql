CREATE TABLE category (
  id int PRIMARY KEY,
  name text NOT NULL,
  parent_id int REFERENCES category (id)
);
CREATE INDEX ON category (parent_id);
INSERT INTO category VALUES
  (1,'의류',NULL),(2,'아우터',1),(3,'패딩',2),(4,'롱패딩',3),(5,'신발',NULL),(6,'부츠',5);
CREATE TABLE bundle_item (bundle_id int, child_id int, PRIMARY KEY (bundle_id, child_id));
INSERT INTO bundle_item
  SELECT 0, c FROM generate_series(1,2) c
  UNION ALL
  SELECT n*2-1+p, n*2+1+c FROM generate_series(1,9) n, generate_series(0,1) p, generate_series(0,1) c;
CREATE TABLE bundle_deep (bundle_id int, child_id int, PRIMARY KEY (bundle_id, child_id));
INSERT INTO bundle_deep
  SELECT 0, c FROM generate_series(1,2) c
  UNION ALL
  SELECT n*2-1+p, n*2+1+c FROM generate_series(1,19) n, generate_series(0,1) p, generate_series(0,1) c;
CREATE VIEW many_parents AS SELECT child_id AS id, bundle_id AS parent_id FROM bundle_deep;
