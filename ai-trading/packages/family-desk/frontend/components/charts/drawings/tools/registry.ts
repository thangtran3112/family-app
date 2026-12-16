import { TOOL_GROUPS, type DrawingToolDef, type ToolGroup } from "../../../../lib/drawings/tool.ts";
import * as registered from "./index.ts";

/** Every registered tool, in flyout order: its group's place, then its `order`, then its kind. */
export const TOOLS: readonly DrawingToolDef[] = (Object.values(registered) as DrawingToolDef[]).sort(
  (a, b) => TOOL_GROUPS.indexOf(a.group) - TOOL_GROUPS.indexOf(b.group) || (a.order ?? 0) - (b.order ?? 0) || a.kind.localeCompare(b.kind),
);

const BY_KIND = new Map(TOOLS.map((tool) => [tool.kind, tool]));
export const toolOf = (kind: string): DrawingToolDef | undefined => BY_KIND.get(kind);

/** The groups that have a tool, with their tools, in toolbar order. */
export const GROUPS: ReadonlyArray<{ group: ToolGroup; tools: readonly DrawingToolDef[] }> = TOOL_GROUPS.map((group) => ({ group, tools: TOOLS.filter((tool) => tool.group === group) })).filter((entry) => entry.tools.length > 0);
