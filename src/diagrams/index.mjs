import { bars } from './bars.mjs';
import { flow } from './flow.mjs';
import { layers } from './layers.mjs';
import { picture } from './picture.mjs';
import { sequence } from './sequence.mjs';
import { table } from './table.mjs';

const RENDERERS = { flow, sequence, bars, table, layers, picture };

export const DIAGRAM_TYPES = Object.keys(RENDERERS);

export const statesOf = (diagram) => diagram.states ?? [{ id: 'only', label: '' }];

export const renderState = (diagram, state, id) =>
  RENDERERS[diagram.type](diagram, state, `${id}-${state.id}`);
