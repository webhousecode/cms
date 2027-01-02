/** Ids of MCP sessions opened with an admin key. Shared across route modules through globalThis. */
const g = globalThis as unknown as { __mcpAdminSessions?: Set<string> };
export const mcpAdminSessions: Set<string> = (g.__mcpAdminSessions ??= new Set<string>());
