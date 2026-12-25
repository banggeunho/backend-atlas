import protobuf from 'protobufjs';

const load = (fields) =>
  protobuf.parse(`syntax = "proto3"; message Item { ${fields} }`).root.lookupType('Item');

const before = load('string id = 1; int32 quantity = 2;');
const bytes = before.encode({ id: 'sku-1', quantity: 3 }).finish();

const changes = [
  ['필드 추가', 'string id = 1; int32 quantity = 2; string note = 3;'],
  ['삭제하고 reserved', 'string id = 1; reserved 2;'],
  ['2번을 가격으로 재사용', 'string id = 1; int32 price = 2;'],
  ['번호를 4로 변경', 'string id = 1; int32 quantity = 4;'],
];

console.log('새 스키마\t옛 메시지를 읽은 결과');
for (const [label, fields] of changes) {
  const type = load(fields);
  const read = type.toObject(type.decode(bytes), { defaults: true });
  console.log([label, JSON.stringify(read)].join('\t'));
}
