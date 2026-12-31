import { svg } from './svg.mjs';

// 상황을 그린 예시 그림. 색은 밝은 화면과 어두운 화면에 맞춰 바뀌도록 CSS 클래스로만 정한다.
export const picture = ({ label, height, art }, state, id) => svg({ id, height, label, body: art });
