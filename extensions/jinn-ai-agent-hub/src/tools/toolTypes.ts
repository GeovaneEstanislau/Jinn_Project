import { RiskAssessment } from "../core/risk";

export type JinnToolName = "read_file" | "list_tree" | "search_text" | "replace_in_file" | "replace_lines" | "write_file" | "run_terminal";

export interface ToolOperation {
  operationId: string;
  idempotencyKey: string;
  toolCallId: string;
  name: JinnToolName;
  arguments: Record<string, unknown>;
  risk: RiskAssessment;
  summary: string;
  status: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "INTERRUPTED" | "UNKNOWN" | "REJECTED" | "BLOCKED";
  result?: string;
}