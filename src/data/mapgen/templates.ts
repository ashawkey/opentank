import { MAZE_TEMPLATES } from './templates/maze';
import { RAMPART_TEMPLATES } from './templates/rampart';
import { GRID_TEMPLATES } from './templates/grid';
import { KEEP_TEMPLATES } from './templates/keeps';
import { RIVER_TEMPLATES } from './templates/rivers';
import { FUNNEL_TEMPLATES } from './templates/funnel';
import { STAMP_TEMPLATES } from './templates/stamps';
import { MISC_TEMPLATES } from './templates/misc';
import type { MapTemplate } from './types';

export const MAP_TEMPLATES: readonly MapTemplate[] = [
  ...RAMPART_TEMPLATES,
  ...MAZE_TEMPLATES,
  ...GRID_TEMPLATES,
  ...KEEP_TEMPLATES,
  ...RIVER_TEMPLATES,
  ...FUNNEL_TEMPLATES,
  ...STAMP_TEMPLATES,
  ...MISC_TEMPLATES,
];

export const MAP_TEMPLATE_IDS: readonly string[] = MAP_TEMPLATES.map((t) => t.id);

export function getMapTemplate(id: string): MapTemplate | undefined {
  return MAP_TEMPLATES.find((t) => t.id === id);
}
