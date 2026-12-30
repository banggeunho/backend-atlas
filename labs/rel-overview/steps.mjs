// 추천이 느린 날의 상품 화면과 주문에 방어를 하나씩 더한다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { plain } from '../rel-common/designs.mjs';

const load = (chapter, title, names) => openChapter(`reliability/${chapter}`).evaluate(title, {}, names);
const { makeLimit, within } = await load('04-bulkhead', '상대마다 자리 정하기', ['makeLimit', 'within']);
const { openPage } = await load('05-degrade', '없어도 되는 칸을 가려 부르기', ['openPage']);

const apart = ({ optional }) => (world, clock) => {
  const limit = makeLimit(15);
  const recommend = () => within(limit, () => world.recommend(3_000), () => { throw new Error('자리 없음'); });
  return {
    ...plain({ waitMs: 3_000 })(world, clock),
    view: () => openPage([{ name: 'product', need: true, load: () => world.db(3_000) }, { name: 'recommend', need: !optional, load: recommend }]),
  };
};
export const STEPS = [plain(), plain({ waitMs: 3_000 }), plain({ waitMs: 3_000, tries: 3 }), apart({ optional: false }), apart({ optional: true })];
