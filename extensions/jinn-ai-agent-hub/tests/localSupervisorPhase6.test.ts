import { describe, expect, it, vi } from "vitest";
import { HandoffBriefing } from "../src/orchestrator/contextEngine";
import { LocalSupervisor } from "../src/orchestrator/localSupervisor";

function briefing(overrides: Partial<HandoffBriefing> = {}): HandoffBriefing {
  return {
    status: "OK",
    taskId: "task-1",
    goal: "Finish safely",
    taskStatus: "IN_PROGRESS",
    verifiedProgressPercent: 100,
    constraints: [],
    criticalItems: [],
    verifiedItems: [],
    pendingItems: [],
    observedItems: [],
    unknownItems: [],
    historicalItems: [],
    omittedCount: 0,
    estimatedTokens: 100,
    availableTokens: 1000,
    nextAction: "Verify acceptance",
    diagnostics: [],
    rendered: "JINN HANDOFF",
    ...overrides
  };
}

function item(priority: "PENDING" | "UNKNOWN" | "VERIFIED", id: string) {
  return { id, priority, text: id, source: "checkpoint" as const };
}

describe("JINN-SUPERVISOR-LOCAL-006", () => {
  it("uses REQUEST_HUMAN first for structured conflicts, insufficient budget, and no deliverables", () => {
    expect(new LocalSupervisor().evaluate({
      taskId: "task-1",
      briefing: briefing({ taskId: "task-2" }),
      deliverables: []
    }).action).toBe("REQUEST_HUMAN");

    expect(new LocalSupervisor().evaluate({
      taskId: "task-1",
      briefing: briefing({ status: "BUDGET_INSUFFICIENT" })
    }).action).toBe("REQUEST_HUMAN");

    expect(new LocalSupervisor().evaluate({
      taskId: "task-1",
      briefing: briefing(),
      deliverables: []
    }).action).toBe("REQUEST_HUMAN");

    expect(new LocalSupervisor().evaluate({
      taskId: "task-1",
      briefing: briefing(),
      reconciliationTaskId: "task-2"
    }).action).toBe("REQUEST_HUMAN");
  });

  it("uses INVESTIGATE_UNKNOWN for UNKNOWN, divergent hash, or missing evidence", () => {
    expect(new LocalSupervisor().evaluate({
      taskId: "task-1",
      briefing: briefing({ unknownItems: [item("UNKNOWN", "op-1")] })
    }).action).toBe("INVESTIGATE_UNKNOWN");

    expect(new LocalSupervisor().evaluate({
      taskId: "task-1",
      briefing: briefing({ pendingItems: [item("PENDING", "d2")], diagnostics: ["File src/auth.ts hash diverged"] })
    }).action).toBe("INVESTIGATE_UNKNOWN");

    expect(new LocalSupervisor().evaluate({
      taskId: "task-1",
      briefing: briefing({ unknownItems: [item("UNKNOWN", "d2")], pendingItems: [item("PENDING", "d3")] })
    }).action).toBe("INVESTIGATE_UNKNOWN");
  });

  it("uses CONTINUE_PENDING when only pending work remains", () => {
    expect(new LocalSupervisor().evaluate({
      taskId: "task-1",
      briefing: briefing({ pendingItems: [item("PENDING", "d2")], verifiedItems: [item("VERIFIED", "d1")] })
    }).action).toBe("CONTINUE_PENDING");
  });

  it("uses VERIFY_ACCEPTANCE only when everything else is clear", () => {
    expect(new LocalSupervisor().evaluate({
      taskId: "task-1",
      briefing: briefing({ verifiedItems: [item("VERIFIED", "d1")] })
    }).action).toBe("VERIFY_ACCEPTANCE");
  });

  it("combines rules in precedence order", () => {
    const supervisor = new LocalSupervisor();
    expect(supervisor.evaluate({
      taskId: "task-1",
      briefing: briefing({
        status: "BUDGET_INSUFFICIENT",
        unknownItems: [item("UNKNOWN", "op-1")],
        pendingItems: [item("PENDING", "d2")]
      }),
      structuredConflicts: ["acceptance criteria conflict"]
    }).action).toBe("REQUEST_HUMAN");

    expect(supervisor.evaluate({
      taskId: "task-1",
      briefing: briefing({
        unknownItems: [item("UNKNOWN", "op-1")],
        pendingItems: [item("PENDING", "d2")]
      })
    }).action).toBe("INVESTIGATE_UNKNOWN");
  });

  it("works with no model and ignores an Ollama failure", async () => {
    const supervisor = new LocalSupervisor();
    await expect(supervisor.supervise({
      taskId: "task-1",
      briefing: briefing({ pendingItems: [item("PENDING", "d2")] })
    })).resolves.toMatchObject({ decision: { action: "CONTINUE_PENDING" } });

    const unavailableModel = {
      generate: vi.fn(async () => { throw new Error("Ollama stopped"); })
    };
    const result = await new LocalSupervisor(unavailableModel, { enableModelExplanation: true }).supervise({
      taskId: "task-1",
      briefing: briefing({ pendingItems: [item("PENDING", "d2")] })
    });
    expect(result.decision.action).toBe("CONTINUE_PENDING");
    expect(result.modelExplanation).toBeUndefined();
  });

  it("does not enable model explanations by default and distinguishes undefined from an empty deliverable list", async () => {
    const model = {
      generate: vi.fn(async () => ({ text: "VERIFY_ACCEPTANCE" }))
    };
    const supervisor = new LocalSupervisor(model);
    const result = await supervisor.supervise({
      taskId: "task-1",
      briefing: briefing({ pendingItems: [item("PENDING", "d2")] }),
      deliverables: undefined
    });
    expect(result.decision.action).toBe("CONTINUE_PENDING");
    expect(result.modelExplanation).toBeUndefined();
    expect(model.generate).not.toHaveBeenCalled();

    expect(new LocalSupervisor().evaluate({
      taskId: "task-1",
      briefing: briefing(),
      deliverables: []
    }).action).toBe("REQUEST_HUMAN");
  });

  it("never lets a simulated model change the deterministic decision", async () => {
    const maliciousModel = {
      generate: vi.fn(async () => ({ text: "CONTINUE_PENDING" }))
    };
    const result = await new LocalSupervisor(maliciousModel, { enableModelExplanation: true }).supervise({
      taskId: "task-1",
      briefing: briefing({
        unknownItems: [item("UNKNOWN", "op-9")]
      })
    });
    expect(result.decision.action).toBe("INVESTIGATE_UNKNOWN");
    expect(result.modelExplanation).toEqual({
      text: "CONTINUE_PENDING",
      source: "MODEL",
      verified: false
    });
  });

  it("ignores empty and whitespace model explanations", async () => {
    const emptyModel = {
      generate: vi.fn(async () => ({ text: "   " }))
    };
    const result = await new LocalSupervisor(emptyModel, { enableModelExplanation: true }).supervise({
      taskId: "task-1",
      briefing: briefing({ pendingItems: [item("PENDING", "d2")] })
    });
    expect(result.decision.action).toBe("CONTINUE_PENDING");
    expect(result.modelExplanation).toBeUndefined();
  });
});
