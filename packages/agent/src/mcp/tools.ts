/** The ten MCP tools of design section 17, in the order they are listed. */
import { omniAssets, omniCheck, omniDocs, omniExec, omniInspect, omniProject } from './tools-core.ts';
import { omniRender, omniSheet, omniStills, omniVoice } from './tools-media.ts';
import type { Tool } from './types.ts';

export const TOOLS: readonly Tool[] = [
  omniDocs,
  omniExec,
  omniRender,
  omniStills,
  omniSheet,
  omniCheck,
  omniInspect,
  omniVoice,
  omniAssets,
  omniProject,
];

export const TOOL_NAMES = TOOLS.map((t) => t.name);
