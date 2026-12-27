import { once } from 'node:events';
import { get } from 'node:http';

export const call = async (url, { agent, signal } = {}) => {
  const request = get(url, { agent, signal });
  const [response] = await once(request, 'response');
  const text = (await response.toArray()).join('');
  if (response.statusCode !== 200) throw new Error(`응답 ${response.statusCode}: ${text}`);
  return text;
};
