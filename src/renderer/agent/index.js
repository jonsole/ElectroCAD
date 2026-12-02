// The Agent tools (#129, ADR-0009): every tool the in-app AI chat (and later the MCP server) offers.
// Read tools now; the schematic, library, board and UI tools join as their milestones land.
import { READ_TOOLS, projectSummary } from './read.js';
import { SCHEMATIC_TOOLS } from './schematic.js';
import { LIBRARY_TOOLS } from './library.js';

export { runTool, toolByName, ToolError, aiEdit, toMm, toNm } from './core.js';
export { projectSummary };

/** Every Agent tool, in a fixed order (the list, and the provider's prompt cache, stay the same). */
export const AGENT_TOOLS = [...READ_TOOLS, ...SCHEMATIC_TOOLS, ...LIBRARY_TOOLS];
