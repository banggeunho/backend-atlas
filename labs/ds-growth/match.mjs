// 주문에 상품 이름을 붙이는 세 방법. 결과와 함께 비교하거나 표에 묻고 넣은 횟수를 돌려준다.
const toRow = (order, product) => ({ no: order.no, name: product?.name });

export const matchByScan = (orders, products) => {
  let count = 0;
  const isProductOf = (order) => (product) => {
    count += 1;
    return product.id === order.productId;
  };
  const rows = orders.map((order) => toRow(order, products.find(isProductOf(order))));
  return { rows, count };
};

export const matchByMap = (orders, products) => {
  const byId = new Map();
  for (const product of products) byId.set(product.id, product);
  const rows = orders.map((order) => toRow(order, byId.get(order.productId)));
  return { rows, count: products.length + orders.length };
};

const countingSort = (items, keyOf) => {
  let count = 0;
  const sorted = [...items].sort((a, b) => {
    count += 1;
    return keyOf(a) - keyOf(b);
  });
  return { sorted, count };
};

// 둘 다 상품 번호순일 때 앞에서부터 한 번만 훑는다. 상품 번호는 상품 쪽에서 겹치지 않아야 한다.
export const merge = (orders, products) => {
  const rows = [];
  const steps = [];
  let o = 0;
  let p = 0;
  while (o < orders.length && p < products.length) {
    const gap = products[p].id - orders[o].productId;
    steps.push([orders[o].productId, products[p].id]);
    if (gap === 0) rows.push(toRow(orders[o], products[p]));
    if (gap > 0) rows.push(toRow(orders[o]));
    if (gap < 0) p += 1;
    else o += 1;
  }
  return { rows: [...rows, ...orders.slice(o).map((order) => toRow(order))], count: steps.length, steps };
};

export const matchBySort = (orders, products) => {
  const left = countingSort(orders, (order) => order.productId);
  const right = countingSort(products, (product) => product.id);
  const merged = merge(left.sorted, right.sorted);
  return { rows: merged.rows, count: left.count + right.count + merged.count, sortCount: left.count + right.count, mergeCount: merged.count };
};

export const dedupeByScan = (numbers) => {
  let count = 0;
  const seen = [];
  const isSeen = (number) => seen.some((other) => {
    count += 1;
    return other === number;
  });
  for (const number of numbers) if (!isSeen(number)) seen.push(number);
  return { unique: seen, count };
};

// 묻기를 한 번 세고, 처음 본 번호만 넣으며 한 번 더 센다.
export const dedupeBySet = (numbers, seen = new Set()) => {
  let count = 0;
  for (const number of numbers) {
    count += 1;
    if (seen.has(number)) continue;
    seen.add(number);
    count += 1;
  }
  return { unique: [...seen], count };
};

// 겹치는 번호가 없을 때 dedupeByScan이 비교하는 횟수
export const distinctScanCount = (n) => (n * (n - 1)) / 2;
