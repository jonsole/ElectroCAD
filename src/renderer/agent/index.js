// The Agent tools (#129, ADR-0009): every tool the in-app AI chat (and later the MCP server) offers.
// Read and sheet tools, then the schematic, library, board and copper tools, project notes, and undo (UI tools join later).
import { READ_TOOLS, projectSummary } from './read.js';
import { SCHEMATIC_TOOLS } from './schematic.js';
import { LIBRARY_TOOLS } from './library.js';
import { BOARD_TOOLS } from './board.js';
import { SHEET_TOOLS } from './sheet.js';
import { COPPER_TOOLS } from './copper.js';
import { UNDO_TOOLS } from './undo.js';
import { NOTES_TOOLS } from './notes.js';
import { MODEL_TOOLS } from './models.js';
import { FOOTPRINT_EDIT_TOOLS } from './fpedit.js';

export { runTool, toolByName, ToolError, aiEdit, toMm, toNm } from './core.js';
export { projectSummary };

/** Every Agent tool, in a fixed order (the list, and the provider's prompt cache, stay the same). */
export const AGENT_TOOLS = [...READ_TOOLS, ...SHEET_TOOLS, ...SCHEMATIC_TOOLS, ...LIBRARY_TOOLS, ...FOOTPRINT_EDIT_TOOLS, ...MODEL_TOOLS, ...BOARD_TOOLS, ...COPPER_TOOLS, ...NOTES_TOOLS, ...UNDO_TOOLS];
