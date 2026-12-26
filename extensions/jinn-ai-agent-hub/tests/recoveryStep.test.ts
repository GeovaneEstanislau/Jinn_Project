import { describe, it, expect } from "vitest";
import {
  buildRecoveryPrompt,
  parseAndValidateRecoveryDecision,
  RECOVERY_FAILURE_THRESHOLD,
  RECOVERY_MAX_OUTPUT_TOKENS,
  RECOVERY_MIN_OUTPUT_TOKENS
} from "../src/orchestrator/recoveryStep";

describe("JINN-AH-RECOVERY-001 recoveryStep", () => {
  it("exposes bounded token limits (384..512) and threshold >= 2", () => {
    expect(RECOVERY_MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(RECOVERY_MIN_OUTPUT_TOKENS);
    expect(RECOVERY_MAX_OUTPUT_TOKENS).toBeLessThanOrEqual(512);
    expect(RECOVERY_MIN_OUTPUT_TOKENS).toBeGreaterThanOrEqual(384);
    expect(RECOVERY_FAILURE_THRESHOLD).toBe(2);
  });

  it("builds a restrictive prompt with tools disabled", () => {
    const prompt = buildRecoveryPrompt({
      taskId: "task-1",
      goal: "Update helper function",
      targetPath: "src/app.ts",
      failureCount: 2,
      errorMessage: "SEARCH block not found"
    });
    expect(prompt).toContain("Tools are DISABLED");
    expect(prompt).toContain("task-1");
    expect(prompt).toContain("src/app.ts");
  });

  it("accepts valid re_read decision", () => {
    const res = parseAndValidateRecoveryDecision(
      JSON.stringify({ action: "re_read", reason: "File changed on disk", targetPath: "src/app.ts" }),
      "src/app.ts"
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.decision.action).toBe("re_read");
  });

  it("accepts valid rewrite_section decision", () => {
    const res = parseAndValidateRecoveryDecision(
      JSON.stringify({
        action: "rewrite_section",
        reason: "Refresh anchor block",
        targetPath: "src/app.ts",
        searchText: "old line",
        replacementText: "new line"
      }),
      "src/app.ts"
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.decision.action).toBe("rewrite_section");
      expect(res.decision.searchText).toBe("old line");
      expect(res.decision.replacementText).toBe("new line");
    }
  });

  it("accepts valid abort decision", () => {
    const res = parseAndValidateRecoveryDecision(
      JSON.stringify({ action: "abort", reason: "Unrecoverable mismatch" }),
      "src/app.ts"
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.decision.action).toBe("abort");
  });

  it("rejects invalid JSON", () => {
    const res = parseAndValidateRecoveryDecision("not json {", "src/app.ts");
    expect(res.ok).toBe(false);
  });

  it("rejects unsupported action", () => {
    const res = parseAndValidateRecoveryDecision(
      JSON.stringify({ action: "delete_all", reason: "bad" }),
      "src/app.ts"
    );
    expect(res.ok).toBe(false);
  });

  it("rejects unauthorized targetPath", () => {
    const res = parseAndValidateRecoveryDecision(
      JSON.stringify({ action: "re_read", reason: "try other file", targetPath: ".env" }),
      "src/app.ts"
    );
    expect(res.ok).toBe(false);
  });

  it("rejects rewrite_section without searchText", () => {
    const res = parseAndValidateRecoveryDecision(
      JSON.stringify({ action: "rewrite_section", reason: "missing anchor", targetPath: "src/app.ts" }),
      "src/app.ts"
    );
    expect(res.ok).toBe(false);
  });

  it("rejects path traversal attempts", () => {
    const res = parseAndValidateRecoveryDecision(
      JSON.stringify({ action: "re_read", reason: "escape", targetPath: "../secret.txt" }),
      "src/app.ts"
    );
    expect(res.ok).toBe(false);
  });

  it("rejects unknown JSON keys", () => {
    const res = parseAndValidateRecoveryDecision(
      JSON.stringify({ action: "abort", reason: "bad key", extraField: true }),
      "src/app.ts"
    );
    expect(res.ok).toBe(false);
  });
});
