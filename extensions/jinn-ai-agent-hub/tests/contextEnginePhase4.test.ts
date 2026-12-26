import { describe, expect, it } from "vitest";
import { ContextEngine } from "../src/orchestrator/contextEngine";
import { CanonicalTaskState } from "../src/router/continuityManager";
import { TaskLedger } from "../src/orchestrator/taskLedger";

function makeCheckpoint(): CanonicalTaskState {
  return {
    schemaVersion: "1.0.0",
    taskId: "JINN-CTX-001",
    goal: "Deliver safe handoff without losing requirements",
    status: "IN_PROGRESS",
    messages: [],
    operations: [],
    completedToolCalls: [],
    lastConfirmedCheckpoint: 100,
    deliverables: [
      { id: "d1", description: "State Engine", weight: 50, status: "VERIFIED", acceptanceCriteria: ["atomic"], evidence: ["tests/stateEnginePhase2.test.ts"], updatedAt: 1 },
      { id: "d2", description: "Unverified Claim", weight: 20, status: "VERIFIED", acceptanceCriteria: ["ev"], evidence: [], updatedAt: 1 },
      { id: "d3", description: "Orchestrator Hooks", weight: 30, status: "PENDING", acceptanceCriteria: ["hooks"], evidence: [], updatedAt: 1 }
    ]
  };
}

describe("JINN-SUPERVISOR-CONTEXT-004 — ContextEngine", () => {
  it("builds a deterministic handoff briefing preserving CRITICAL, UNKNOWN, and downgrading VERIFIED without evidence", () => {
    const engine = new ContextEngine();
    const ledger = new TaskLedger("Deliver safe handoff");
    ledger.recordFailure("replace_in_file", "target not found", 2);

    const briefing = engine.buildHandoffBriefing({
      checkpoint: makeCheckpoint(),
      constraints: ["GPL-3.0-or-later", "localOnly"],
      reconciliation: {
        taskId: "JINN-CTX-001",
        lastValidSequence: 4,
        pendingOperations: [],
        unknownOperations: ["op-99"],
        requiresIntervention: true,
        operations: [
          { operationId: "op-99", status: "UNKNOWN", autoRetryAllowed: false, lastEventType: "TOOL_CALL_STARTED", evidenceRefs: [] }
        ]
      },
      ledger,
      budget: { maxTokens: 4000, reserveForResponse: 500, systemTokens: 300 }
    });

    expect(briefing.status).toBe("OK");
    expect(briefing.verifiedProgressPercent).toBe(50);
    expect(briefing.rendered).toContain("Original goal: Deliver safe handoff");
    expect(briefing.rendered).toContain("GPL-3.0-or-later");
    expect(briefing.unknownItems.some(i => i.id === "op:op-99")).toBe(true);
    expect(briefing.unknownItems.some(i => i.id === "deliv:d2")).toBe(true);
    expect(briefing.diagnostics.some(d => d.includes("d2"))).toBe(true);
    expect(briefing.nextAction).toContain("UNKNOWN");
  });

  it("returns BUDGET_INSUFFICIENT instead of silently truncating CRITICAL context", () => {
    const engine = new ContextEngine();
    const briefing = engine.buildHandoffBriefing({
      checkpoint: makeCheckpoint(),
      constraints: ["Constraint A", "Constraint B"],
      budget: { maxTokens: 50, reserveForResponse: 20, systemTokens: 20 }
    });

    expect(briefing.status).toBe("BUDGET_INSUFFICIENT");
    expect(briefing.diagnostics.some(d => d.includes("exceeds available budget"))).toBe(true);
    expect(briefing.rendered).toContain("Original goal:");
  });

  it("never omits UNKNOWN due to budget, downgrades divergent hashes, sanitizes free-text secrets, flags partial journal, and preserves goal across successive compactions", () => {
    const engine = new ContextEngine();
    const secret = "sk-1234567890abcdefghijklmnop";
    const cp = makeCheckpoint();
    cp.goal = `Implement auth with key ${secret}`;

    const first = engine.buildHandoffBriefing({
      checkpoint: cp,
      constraints: [`Do not expose ${secret}`],
      timelineDiffs: [
        {
          path: "src/auth.ts",
          kind: "MODIFIED",
          previous: { path: "src/auth.ts", status: "PRESENT", sha256: "aaaa", checkedAt: 1, observedAt: 1 },
          current: { path: "src/auth.ts", status: "PRESENT", sha256: "bbbb", checkedAt: 2, observedAt: 2 }
        }
      ],
      budget: { maxTokens: 4000, reserveForResponse: 200, systemTokens: 100 }
    });

    // Secrets redacted in both typed structure and rendered output
    expect(first.goal).not.toContain(secret);
    expect(first.rendered).not.toContain(secret);
    expect(first.constraints[0]).not.toContain(secret);
    // Partial journal declared
    expect(first.diagnostics.some(d => d.includes("PARTIAL"))).toBe(true);
    // Divergent hash downgraded to UNKNOWN, never VERIFIED
    expect(first.unknownItems.some(i => i.id === "file:src/auth.ts" && i.text.includes("HASH_DIVERGED"))).toBe(true);
    expect(first.verifiedItems.some(i => i.id === "file:src/auth.ts")).toBe(false);

    const second = engine.buildHandoffBriefing({
      checkpoint: cp,
      budget: { maxTokens: 85, reserveForResponse: 20, systemTokens: 20 }
    });
    expect(second.rendered).toContain("Original goal:");
    expect(second.unknownItems.length).toBeGreaterThan(0);
    expect(second.status).toBe("BUDGET_INSUFFICIENT");
  });

  it("includes diagnostics in rendered, downgrades deliverables tied to divergent files, recalculates progress, and separates OBSERVED_FILES", () => {
    const engine = new ContextEngine();
    const cp = makeCheckpoint();
    cp.deliverables = [
      { id: "d1", description: "Auth", weight: 100, status: "VERIFIED", acceptanceCriteria: ["no leaks"], evidence: ["src/auth.ts"], updatedAt: 1 }
    ];

    const briefing = engine.buildHandoffBriefing({
      checkpoint: cp,
      timelineDiffs: [
        {
          path: "src/auth.ts",
          kind: "MODIFIED",
          previous: { path: "src/auth.ts", status: "PRESENT", sha256: "1111", checkedAt: 1, observedAt: 1 },
          current: { path: "src/auth.ts", status: "PRESENT", sha256: "2222", checkedAt: 2, observedAt: 2 }
        },
        {
          path: "src/new.ts",
          kind: "CREATED",
          current: { path: "src/new.ts", status: "PRESENT", sha256: "3333", checkedAt: 2, observedAt: 2 }
        }
      ],
      budget: { maxTokens: 4000, reserveForResponse: 200, systemTokens: 100 }
    });

    expect(briefing.rendered).toContain("DIAGNOSTICS:");
    expect(briefing.rendered).toContain("PARTIAL");
    expect(briefing.rendered).toContain("OBSERVED_FILES:");
    expect(briefing.rendered).toContain("Acceptance (d1): no leaks");
    expect(briefing.verifiedProgressPercent).toBe(0);
    expect(briefing.unknownItems.some(i => i.id === "deliv:d1")).toBe(true);
    expect(briefing.estimatedTokens).toBeLessThanOrEqual(briefing.availableTokens);
  });

  it("FIX-004B: downgrades REMOVED and MODIFIED_NO_HASH with backslash/slash normalization, renders evidenceRefs, flags taskId mismatch, and reserves omission notice space", () => {
    const engine = new ContextEngine();
    const cp = makeCheckpoint();
    cp.deliverables = [
      { id: "d1", description: "Removed evidence", weight: 50, status: "VERIFIED", acceptanceCriteria: [], evidence: ["src\\gone.ts"], updatedAt: 1 },
      { id: "d2", description: "No hash evidence", weight: 50, status: "VERIFIED", acceptanceCriteria: [], evidence: ["src/nohash.ts"], updatedAt: 1 }
    ];

    const briefing = engine.buildHandoffBriefing({
      checkpoint: cp,
      reconciliation: {
        taskId: "OTHER-TASK",
        lastValidSequence: 1,
        pendingOperations: [],
        unknownOperations: [],
        requiresIntervention: false,
        operations: [
          { operationId: "op-ev", status: "COMPLETED", autoRetryAllowed: false, lastEventType: "TOOL_CALL_COMPLETED", evidenceRefs: ["sha256:deadbeef"] }
        ]
      },
      timelineDiffs: [
        {
          path: "src/gone.ts",
          kind: "REMOVED",
          current: { path: "src/gone.ts", status: "MISSING", checkedAt: 2, observedAt: 2 }
        },
        {
          path: "src\\nohash.ts",
          kind: "MODIFIED",
          previous: { path: "src\\nohash.ts", status: "PRESENT", checkedAt: 1, observedAt: 1 },
          current: { path: "src\\nohash.ts", status: "PRESENT", checkedAt: 2, observedAt: 2 }
        }
      ],
      budget: { maxTokens: 4000, reserveForResponse: 200, systemTokens: 100 }
    });

    expect(briefing.verifiedProgressPercent).toBe(0);
    expect(briefing.unknownItems.some(i => i.id === "deliv:d1")).toBe(true);
    expect(briefing.unknownItems.some(i => i.id === "deliv:d2")).toBe(true);
    expect(briefing.rendered).toContain("[evidence: sha256:deadbeef]");
    expect(briefing.rendered).toContain("does not match checkpoint taskId");
  });

  it("FIX-004C: returns BUDGET_INSUFFICIENT when omission notice pushes final rendered text over budget", () => {
    const engine = new ContextEngine();
    const cp = makeCheckpoint();
    const run = (maxTokens: number) => engine.buildHandoffBriefing({
      checkpoint: cp,
      budget: { maxTokens, reserveForResponse: 0, systemTokens: 0 }
    });
    const b = run(run(0).estimatedTokens);
    expect(b.omittedCount).toBeGreaterThan(0);
    expect(b.rendered).toContain("omitted due to budget");
    expect(b.status).toBe("BUDGET_INSUFFICIENT");
  });
});
