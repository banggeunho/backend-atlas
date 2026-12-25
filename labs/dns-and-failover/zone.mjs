import { writeFileSync } from 'node:fs';

export const OLD = '10.231.53.11';
export const NEW = '10.231.53.12';

export const writeZone = ({ serial, api, extra = [] }) =>
  writeFileSync(
    '/zone/db.shop.example',
    [
      '$ORIGIN shop.example.',
      // "그런 이름 없음"의 캐시 시간은 SOA의 TTL과 MINIMUM(마지막 값) 중 작은 쪽이다. 둘 다 30초다.
      `@ 30 IN SOA ns admin ${serial} 3600 600 86400 30`,
      '@ 30 IN NS ns',
      'ns 30 IN A 10.231.53.53',
      `api 10 IN A ${api}`,
      ...extra,
      '',
    ].join('\n'),
  );

if (import.meta.main) writeZone({ serial: 1, api: OLD });
