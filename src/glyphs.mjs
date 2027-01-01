// 책마다 하나씩 쓰는 기호. 48x48 칸에 선(line)과 칠한 면(fill)으로 그린다.
const GLYPHS = {
  network: { line: 'M12 14H36M12 34H36M30 8L36 14L30 20M18 28L12 34L18 40' },
  'aws-network': { line: 'M6 24H18M30 24L42 12M30 24L42 36M30 24H42', fill: 'M18 18H30V30H18Z' },
  linux: { line: 'M6 9H42V39H6ZM13 18L19 24L13 30M23 31H33' },
  node: { line: 'M36 15A15 15 0 1 0 39 24M39 8V17H30', fill: 'M20 20H28V28H20Z' },
  containers: { line: 'M6 26H42V40H6ZM18 26V40M30 26V40M12 12H36V26H12ZM24 12V26' },
  'data-structures': { line: 'M24 13L12 27M24 13L36 27M12 27L7 40M12 27L18 40', fill: 'M24 6A5 5 0 1 1 23.9 6ZM12 22A5 5 0 1 1 11.9 22ZM36 22A5 5 0 1 1 35.9 22Z' },
  postgresql: { line: 'M8 8H40V40H8ZM8 18H40M19 18V40M8 29H40', fill: 'M19 18H40V29H19Z' },
  transactions: { line: 'M14 22V15A10 10 0 0 1 34 15V22M8 22H40V41H8Z', fill: 'M21 28H27V35H21Z' },
  redis: { line: 'M10 30A15 15 0 1 1 38 30M24 27L32 16', fill: 'M24 24A4 4 0 1 1 23.9 24ZM8 37H40V41H8Z' },
  kafka: { line: 'M5 15H43V33H5ZM14.500 15V33M24 15V33M33.500 15V33', fill: 'M33.500 15H43V33H33.500Z' },
  batch: { line: 'M24 7A17 17 0 1 1 23.9 7ZM24 14V24L31 29' },
  'distributed-transactions': { line: 'M17 14H31M14 18L22 32M34 18L26 32', fill: 'M7 7H18V18H7ZM30 7H41V18H30ZM18 30H30V42H18Z' },
  'data-collection': { line: 'M6 8H42L29 24V40L19 35V24Z' },
  observability: { line: 'M5 26H14L20 10L28 39L34 26H43' },
  capacity: { line: 'M6 42H42', fill: 'M8 30H16V39H8ZM20 20H28V39H20ZM32 8H40V39H32Z' },
  'data-split': { line: 'M24 5V43', fill: 'M6 10H18V20H6ZM6 28H18V38H6ZM30 10H42V20H30ZM30 28H42V38H30Z' },
  reliability: { line: 'M24 5L40 11V24C40 33 33 39 24 43C15 39 8 33 8 24V11ZM16 24L22 30L32 18' },
  traffic: { line: 'M6 40C16 40 18 9 24 9C30 9 32 40 42 40M6 27H42' },
  security: { line: 'M18 15A10 10 0 1 1 17.9 15ZM26 25H43V33M36 25V31' },
  search: { line: 'M21 7A14 14 0 1 1 20.9 7ZM31 31L42 42' },
  llm: { line: 'M6 8H42V32H24L14 41V32H6ZM14 17H34M14 24H27' },
  'api-contract': { line: 'M17 8C10 8 15 22 8 24C15 26 10 40 17 40M31 8C38 8 33 22 40 24C33 26 38 40 31 40', fill: 'M22 21H27V26H22Z' },
  'code-structure': { line: 'M17 13L6 24L17 35M31 13L42 24L31 35M27 9L21 39' },
  'service-evolution': { line: 'M8 8H24V24H8ZM24 33H40M33 26L40 33L33 40', fill: 'M28 8H40V20H28ZM8 28H20V40H8Z' },
  'infra-code': { line: 'M6 8H42V18H6ZM6 30H42V40H6ZM24 18V30', fill: 'M10 11H16V15H10ZM10 33H16V37H10Z' },
  web: { line: 'M6 9H42V39H6ZM6 18H42M20 18V39' },
  warehouse: { line: 'M6 20L24 7L42 20V41H6ZM14 41V27H34V41M14 34H34' },
  clickhouse: { fill: 'M6 7H12V41H6ZM15.500 7H21.500V41H15.500ZM25 7H31V41H25ZM34.500 19H40.500V29H34.500Z' },
  'data-flow': { line: 'M6 12H18C28 12 20 36 30 36H42M36 30L42 36L36 42M6 36H13M34 12H42' },
  'system-design': { line: 'M24 17V25M10 33V25H38V33', fill: 'M17 6H31V18H17ZM5 31H16V42H5ZM19 31H30V42H19ZM32 31H43V42H32Z' },
  'theory-os': { line: 'M13 13H35V35H13ZM19 5V13M29 5V13M19 35V43M29 35V43M5 19H13M5 29H13M35 19H43M35 29H43', fill: 'M20 20H28V28H20Z' },
  'theory-network': { line: 'M24 6A18 18 0 1 1 23.9 6ZM6 24H42M24 6C14 15 14 33 24 42C34 33 34 15 24 6' },
  'theory-database': { line: 'M8 12C8 5 40 5 40 12V36C40 43 8 43 8 36ZM8 12C8 19 40 19 40 12M8 24C8 31 40 31 40 24' },
};

export const hasGlyph = (slug) => slug in GLYPHS;

export const glyph = (slug) => {
  const { line, fill } = GLYPHS[slug];
  const surface = fill ? `<path d="${fill}" fill="currentColor"/>` : '';
  const stroke = line ? `<path d="${line}" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>` : '';
  return `<svg class="glyph" viewBox="0 0 48 48" aria-hidden="true">${surface}${stroke}</svg>`;
};
