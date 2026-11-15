/**
 * @omni/layout: place nodes by relation instead of by pixel. Flex
 * containers (row, column, stack, grid) through Yoga, relations (below,
 * leftOf, alignX, inside, aspect, ...) as kiwi.js constraints with
 * strengths, format safe zones, a collision pass, layout caching by input
 * hash, and a per-frame layout report for checks.
 *
 * Importing this module registers the container node types and installs the
 * layout pass in @omni/core's default registry (registerLayout() does the
 * same for another registry), and adds this module to @omni/render's worker
 * modules, so parallel renders lay out too.
 */
import { defaultRegistry, type NodeTypeRegistry } from '@omni/core';
import { registerWorkerModule } from '@omni/render';
import { CONTAINER_NODE_TYPES } from './containers.ts';
import { LAYOUT_PASS } from './pass.ts';

/** Register the container types and install the layout pass in a registry (default: core's). */
export function registerLayout(registry: NodeTypeRegistry = defaultRegistry): void {
  for (const def of CONTAINER_NODE_TYPES) registry.register(def);
  registry.setLayoutPass(LAYOUT_PASS);
}

registerLayout();
registerWorkerModule(import.meta.url);

export { layoutIssues, layoutReport } from './api.ts';
export {
  type CellInput,
  COLUMN,
  CONTAINER_NODE_TYPES,
  CONTAINER_TYPES,
  type ContainerInput,
  type ContainerType,
  column,
  type FlexInput,
  GRID,
  type GridInput,
  grid,
  isContainerType,
  ROW,
  row,
  STACK,
  stack,
} from './containers.ts';
export { LAYOUT_ERRORS, type LayoutErrorCode, layoutError } from './errors.ts';
export { LAYOUT_CACHE_SIZE, LAYOUT_PASS, type LayoutSolutionWithReport, PreparedModel } from './pass.ts';
export type { Box, Clamped, LayoutIssue, LayoutReport, Outside, Overlap, Unsatisfiable } from './report.ts';
export {
  aspectOf,
  DEFAULT_SAFE_ZONE,
  SAFE_ZONES,
  type SafeZoneAspect,
  type SafeZonePreset,
  safeZone,
} from './safe-zones.ts';
export { type MeasureMode, registerSizer, type Size, type Sizer, type SizerInput } from './sizers.ts';
export {
  type Edge,
  type ItemAlign,
  type LayoutInput,
  RELATION_KINDS,
  type RelationInput,
  type RelationKind,
  STRENGTHS,
  type Strength,
  type Target,
} from './spec.ts';
