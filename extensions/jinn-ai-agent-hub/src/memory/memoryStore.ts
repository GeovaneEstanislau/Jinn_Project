/**
 * Persistent project memory contract.
 * SQLite implementation is deliberately deferred until the data model and
 * migration strategy are specified in milestone 4.
 */
export interface MemoryRecord {
  id: string;
  projectId: string;
  kind: "decision" | "summary" | "task" | "evidence";
  content: string;
  createdAt: string;
  sourceAgentId?: string;
}

export interface MemoryStore {
  put(record: MemoryRecord): Promise<void>;
  get(id: string): Promise<MemoryRecord | undefined>;
  search(projectId: string, query: string, limit: number): Promise<MemoryRecord[]>;
}
