import { Tiktoken } from 'js-tiktoken/lite';
import o200k from 'js-tiktoken/ranks/o200k_base';

const encoder = new Tiktoken(o200k);
export const tokens = (text) => encoder.encode(text).length;
export const pieces = (text) => encoder.encode(text).map((id) => encoder.decode([id]));
