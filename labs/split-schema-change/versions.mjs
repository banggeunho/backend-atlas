// 무게를 kg에서 g으로 바꾸는 동안 배포되는 네 가지 코드. 무게는 늘 g으로 주고받는다.
const one = async (db, sql, params) => (await db.query(sql, params)).rows[0];
const kg = (grams) => Math.ceil(grams / 1000);

export const versionsOf = ({ saveBoth }) => {
  const readOld = async (db, id) => { const row = await one(db, 'SELECT weight_kg FROM item WHERE id = $1', [id]); return row.weight_kg === null ? null : row.weight_kg * 1000; };
  const readNew = async (db, id) => (await one(db, 'SELECT weight_g FROM item WHERE id = $1', [id])).weight_g;
  const upsert = (column) => `INSERT INTO item (id, ${column}) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET ${column} = excluded.${column}`;
  return {
    1: { save: (db, id, grams) => db.query(upsert('weight_kg'), [id, kg(grams)]), read: readOld },
    2: { save: saveBoth, read: readOld },
    3: { save: saveBoth, read: readNew },
    4: { save: (db, id, grams) => db.query(upsert('weight_g'), [id, grams]), read: readNew },
  };
};

// 앞의 단계까지 끝난 테이블
export const TABLES = {
  first: 'CREATE TABLE item (id int PRIMARY KEY, weight_kg int NOT NULL)',
  widened: 'CREATE TABLE item (id int PRIMARY KEY, weight_kg int NOT NULL, weight_g int)',
  loosened: 'CREATE TABLE item (id int PRIMARY KEY, weight_kg int, weight_g int NOT NULL)',
  renamed: 'CREATE TABLE item (id int PRIMARY KEY, weight_g int NOT NULL)',
};
