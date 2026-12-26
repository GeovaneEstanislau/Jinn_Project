import * as path from "node:path";

export type RecoveryAction = "re_read" | "rewrite_section" | "abort";

export type RecoveryEventType =
  | "RECOVERY_TRIGGERED"
  | "RECOVERY_DECISION"
  | "RECOVERY_SUCCEEDED"
  | "RECOVERY_FAILED"
  | "RECOVERY_ABORTED";

export interface RecoveryDecision {
  action: RecoveryAction;
  reason: string;
  targetPath?: string;
  searchText?: string;
  replacementText?: string;
}

export const RECOVERY_MAX_OUTPUT_TOKENS = 512;
export const RECOVERY_MIN_OUTPUT_TOKENS = 384;
export const RECOVERY_FAILURE_THRESHOLD = 2;

const ALLOWED_ACTIONS: ReadonlySet<string> = new Set<RecoveryAction>([
  "re_read",
  "rewrite_section",
  "abort"
]);

const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  "action",
  "reason",
  "targetPath",
  "searchText",
  "replacementText"
]);

function normalizePath(p: string): string {
  return path.posix.normalize(p.replace(/\\/g, "/")).replace(/^\.\//, "").toLowerCase();
}

function hasPathTraversal(p: string): boolean {
  const normalized = p.replace(/\\/g, "/");
  return normalized.split("/").some(seg => seg === "..");
}

export function buildRecoveryPrompt(params: {
  taskId: string;
  goal: string;
  targetPath: string;
  failureCount: number;
  errorMessage: string;
  snippet?: string;
}): string {
  const lines = [
    `You are executing a single deterministic RECOVERY STEP for task "${params.taskId}".`,
    `Tools are DISABLED for this call. Respond ONLY with a valid JSON object matching:`,
    `{"action":"re_read"|"rewrite_section"|"abort","reason":"string","targetPath":"string","searchText":"optional string","replacementText":"optional string"}`,
    `Do NOT emit markdown fences, commentary, or tool calls.`,
    `Goal: ${params.goal.slice(0, 400)}`,
    `Failed target path: ${params.targetPath}`,
    `Failure count on this path: ${params.failureCount}`,
    `Last error: ${params.errorMessage.slice(0, 600)}`
  ];
  if (params.snippet) {
    lines.push(`Current region snippet (bounded):\n${params.snippet.slice(0, 2000)}`);
  }
  return lines.join("\n");
}

export type RecoveryValidationResult =
  | { ok: true; decision: RecoveryDecision }
  | { ok: false; error: string };

export function parseAndValidateRecoveryDecision(
  rawText: string,
  allowedTargetPath: string
): RecoveryValidationResult {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return { ok: false, error: "Recovery response was empty." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.trim());
  } catch {
    return { ok: false, error: "Recovery response was not valid JSON." };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "Recovery JSON must be an object." };
  }

  const obj = parsed as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_KEYS.has(key)) {
      return { ok: false, error: `Unknown recovery JSON field: ${key}` };
    }
  }
  const action = obj.action;
  if (typeof action !== "string" || !ALLOWED_ACTIONS.has(action)) {
    return { ok: false, error: `Invalid recovery action: ${String(action)}` };
  }

  const reason = typeof obj.reason === "string" ? obj.reason.trim() : "";
  if (!reason || reason.length > 500) {
    return { ok: false, error: "Recovery reason must be a non-empty string (<= 500 chars)." };
  }

  const rawTarget = typeof obj.targetPath === "string" ? obj.targetPath.trim() : allowedTargetPath;
  if (hasPathTraversal(rawTarget) || normalizePath(rawTarget) !== normalizePath(allowedTargetPath)) {
    return { ok: false, error: `Unauthorized targetPath "${rawTarget}" (expected "${allowedTargetPath}").` };
  }

  if (action === "rewrite_section") {
    const searchText = typeof obj.searchText === "string" ? obj.searchText : "";
    const replacementText = typeof obj.replacementText === "string" ? obj.replacementText : "";
    if (!searchText || searchText.length > 4000) {
      return { ok: false, error: "rewrite_section requires non-empty searchText (<= 4000 chars)." };
    }
    if (replacementText.length > 4000) {
      return { ok: false, error: "rewrite_section replacementText exceeds 4000 chars." };
    }
    return {
      ok: true,
      decision: {
        action,
        reason,
        targetPath: allowedTargetPath,
        searchText,
        replacementText
      }
    };
  }

  return {
    ok: true,
    decision: {
      action: action as RecoveryAction,
      reason,
      targetPath: allowedTargetPath
    }
  };
}
