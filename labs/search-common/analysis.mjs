// 여러 장이 함께 쓰는 분석기 설정
const STOP = ['EP', 'EF', 'EC', 'ETN', 'ETM', 'JKS', 'JKC', 'JKG', 'JKO', 'JKB', 'JKV', 'JKQ', 'JX', 'JC', 'IC', 'SC', 'SE', 'SF', 'SP', 'SSC', 'SSO', 'SY', 'VCP'];
export const settings = {
  analysis: {
    tokenizer: {
      // 사전에 적은 말은 앞뒤에 무엇이 와도 하나로 읽는다
      ko_words: { type: 'nori_tokenizer', decompound_mode: 'mixed', user_dictionary_rules: ['운동화', '에어팟'] },
      two: { type: 'ngram', min_gram: 2, max_gram: 2, token_chars: ['letter', 'digit'] },
    },
    filter: { ko_drop: { type: 'nori_part_of_speech', stoptags: STOP } },
    analyzer: {
      ko: { type: 'custom', tokenizer: 'ko_words', filter: ['cjk_width', 'ko_drop', 'lowercase'] },
      ngram2: { type: 'custom', tokenizer: 'two', filter: ['lowercase'] },
    },
  },
};
