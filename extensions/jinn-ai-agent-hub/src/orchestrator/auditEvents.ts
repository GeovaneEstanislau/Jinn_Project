export type AuditEventKind =
  | "task_started"
  | "tool_started"
  | "tool_finished"
  | "read_fallback"
  | "quota_alert"
  | "quota_switch"
  | "transient_failover"
  | "cloud_probe"
  | "cloud_recovered"
  | "failover_exhausted"
  | "circuit_breaker"
  | "task_finished";

export interface AuditEvent {
  timestamp: number;
  taskId: string;
  turn: number;
  kind: AuditEventKind;
  summary: string;
  targetPath?: string;
  meta?: Record<string, unknown>;
}

export function sanitizeAuditMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const sanitized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(meta)) {
    const lowerKey = key.toLowerCase();
    if (/key|token|secret|password|auth|authorization|bearer|credential|opencode/i.test(lowerKey)) {
      sanitized[key] = "[REDACTED]";
    } else if (typeof val === "string") {
      // Remove potential API keys or sensitive strings
      sanitized[key] = val.replace(/(sk-[a-zA-Z0-9-_]{20,}|opencode[_-]\w+|bearer\s+[a-zA-Z0-9-_._~+/-]{10,})/gi, "[REDACTED]");
    } else {
      sanitized[key] = val;
    }
  }
  return sanitized;
}

export function sanitizePath(filePath?: string, scopeRoot?: string): string | undefined {
  if (!filePath) return undefined;
  // Normalize backslashes and ensure no absolute leakage outside expected scope if needed, or return relative normalized path
  const normalized = filePath.replace(/\\/g, "/");
  return normalized;
}
