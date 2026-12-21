import { AgentMessage } from "../providers/providerTypes";

export type TaskPhase = "explorar" | "agir" | "encerrar";

export interface LedgerFileRead {
  path: string;
  range: string;
  hash: string;
  turn: number;
}

export interface LedgerSearch {
  term: string;
  resultCount: number;
  turn: number;
}

export interface LedgerEdit {
  path: string;
  tool: string;
  summary: string;
  turn: number;
}

export interface LedgerFailure {
  tool: string;
  cause: string;
  turn: number;
}

export class TaskLedger {
  readonly filesRead: LedgerFileRead[] = [];
  readonly searches: LedgerSearch[] = [];
  readonly edits: LedgerEdit[] = [];
  readonly failures: LedgerFailure[] = [];
  targetStatus: "resolvido" | "candidatos" | "nao_encontrado" = "nao_encontrado";
  targetPaths: string[] = [];

  constructor(public readonly objective: string) {}

  recordRead(path: string, range: string, hash: string, turn: number): void {
    this.filesRead.push({ path, range, hash: hash.slice(0, 8), turn });
  }

  recordSearch(term: string, resultCount: number, turn: number): void {
    this.searches.push({ term, resultCount, turn });
  }

  recordEdit(path: string, tool: string, summary: string, turn: number): void {
    this.edits.push({ path, tool, summary: summary.slice(0, 80), turn });
  }

  recordFailure(tool: string, cause: string, turn: number): void {
    this.failures.push({ tool, cause: cause.slice(0, 100), turn });
  }

  render(turnsLeft: number, phase: TaskPhase, maxChars = 1500): string {
    const targetLine = this.targetPaths.length
      ? `${this.targetPaths.slice(0, 3).join(", ")} (${this.targetStatus})`
      : `(${this.targetStatus})`;

    const formatList = <T>(items: T[], limit: number, fmt: (x: T) => string): string => {
      if (items.length === 0) return "nenhuma";
      const recent = items.slice(-limit).map(fmt);
      const omitted = items.length - recent.length;
      return omitted > 0 ? `${recent.join("; ")} (+${omitted} anteriores)` : recent.join("; ");
    };

    const lines = [
      "[QUADRO DA TAREFA]",
      `Objetivo: ${this.objective.slice(0, 240)}`,
      `Alvo: ${targetLine}`,
      `Já lido: ${formatList(this.filesRead, 4, f => `${f.path} ${f.range} (hash ${f.hash})`)}`,
      `Buscas feitas: ${formatList(this.searches, 4, s => `"${s.term}" (${s.resultCount} res.)`)}`,
      `Edições aplicadas: ${formatList(this.edits, 3, e => `${e.path} via ${e.tool}`)}`,
      `Turnos restantes: ${turnsLeft} | Fase: ${phase}`
    ];

    const full = lines.join("\n");
    return full.length > maxChars ? `${full.slice(0, maxChars - 3)}...` : full;
  }
}

export function estimateMessageTokens(messages: AgentMessage[]): number {
  let chars = 0;
  for (const m of messages) {
    chars += (m.content ?? "").length;
    if (m.toolCalls) chars += JSON.stringify(m.toolCalls).length;
  }
  return Math.ceil(chars / 4);
}

export function pruneHistorySafe(
  messages: AgentMessage[],
  maxTokens: number,
  editingPath?: string
): { messages: AgentMessage[]; prunedCount: number } {
  const threshold = Math.floor(maxTokens * 0.7);
  if (estimateMessageTokens(messages) <= threshold || messages.length <= 6) {
    return { messages, prunedCount: 0 };
  }

  const cloned = messages.map(m => ({ ...m }));
  const protectedTailStart = Math.max(2, cloned.length - 4);
  let prunedCount = 0;

  for (let i = 2; i < protectedTailStart; i += 1) {
    if (estimateMessageTokens(cloned) <= threshold) break;
    const msg = cloned[i];
    if (msg.role === "tool" && msg.content.length > 240) {
      if (editingPath && msg.content.includes(editingPath)) continue;
      const preview = msg.content.slice(0, 60).replace(/\s+/g, " ");
      msg.content = `[resultado omitido na poda de contexto; prefixo="${preview}..."]`;
      prunedCount += 1;
    } else if (msg.role === "assistant" && !msg.toolCalls?.length && msg.content.length > 200) {
      msg.content = `${msg.content.slice(0, 120)}... [resumido]`;
      prunedCount += 1;
    }
  }

  return { messages: cloned, prunedCount };
}
