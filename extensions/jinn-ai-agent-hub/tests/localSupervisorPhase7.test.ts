import { describe, expect, it, vi } from "vitest";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { LocalSupervisor, SupervisorModel } from "../src/orchestrator/localSupervisor";
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { ContinuityManager, CanonicalTaskState, DeliverableItem } from "../src/router/continuityManager";
import { Logger } from "../src/core/logger";

vi.mock("vscode", () => ({ workspace: {}, window: {} }));

function makeContinuity(deliverables?: DeliverableItem[]): ContinuityManager {
  const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
  const continuity = new ContinuityManager(logger, undefined);
  const state: CanonicalTaskState = {
    taskId: "phase7",
    goal: "Validate handoff supervisor",
    status: "IN_PROGRESS",
    messages: [],
    operations: [],
    completedToolCalls: [],
    lastConfirmedCheckpoint: 1,
    ...(deliverables !== undefined ? { deliverables } : {})
  };
  void continuity.saveCheckpoint(state);
  return continuity;
}

function makeOrchestrator(
  continuity: ContinuityManager,
  supervisor = new LocalSupervisor()
): AgentOrchestrator {
  const registry = new ProviderRegistry();
  const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
  return new AgentOrchestrator(
    new AgentRouter(registry),
    logger,
    undefined,
    undefined,
    continuity,
    undefined,
    supervisor
  );
}

describe("JINN-SUPERVISOR-LOCAL-007 — handoff integration", () => {
  it("registers REQUEST_HUMAN for structured conflicts and empty deliverables", async () => {
    const continuity = makeContinuity([]);
    const orchestrator = makeOrchestrator(continuity);
    orchestrator.startTask;
    const result = await orchestrator.evaluateSupervisorHandoff({
      structuredConflicts: ["taskId conflict"]
    });
    expect(result?.decision.action).toBe("REQUEST_HUMAN");
  });

  it("registers INVESTIGATE_UNKNOWN and CONTINUE_PENDING in handoff", async () => {
    const unknown = makeContinuity([
      { id: "d1", description: "Unknown", weight: 1, status: "UNKNOWN", acceptanceCriteria: [], evidence: [], updatedAt: 1 }
    ]);
    expect((await makeOrchestrator(unknown).evaluateSupervisorHandoff())?.decision.action).toBe("INVESTIGATE_UNKNOWN");

    const pending = makeContinuity([
      { id: "d2", description: "Pending", weight: 1, status: "PENDING", acceptanceCriteria: [], evidence: [], updatedAt: 1 }
    ]);
    expect((await makeOrchestrator(pending).evaluateSupervisorHandoff())?.decision.action).toBe("CONTINUE_PENDING");
  });

  it("registers VERIFY_ACCEPTANCE for fully evidenced deliverables", async () => {
    const continuity = makeContinuity([
      { id: "d1", description: "Verified", weight: 1, status: "VERIFIED", acceptanceCriteria: ["passes"], evidence: ["tests/phase7.test.ts"], updatedAt: 1 }
    ]);
    const result = await makeOrchestrator(continuity).evaluateSupervisorHandoff();
    expect(result?.decision.action).toBe("VERIFY_ACCEPTANCE");
  });

  it("continues on Ollama failure and ignores malicious model actions", async () => {
    const unavailableModel: SupervisorModel = {
      generate: vi.fn(async () => { throw new Error("Ollama stopped"); })
    };
    const continuity = makeContinuity([
      { id: "d1", description: "Pending", weight: 1, status: "PENDING", acceptanceCriteria: [], evidence: [], updatedAt: 1 }
    ]);
    const supervisor = new LocalSupervisor(unavailableModel, { enableModelExplanation: true });
    const result = await makeOrchestrator(continuity, supervisor).evaluateSupervisorHandoff();
    expect(result?.decision.action).toBe("CONTINUE_PENDING");
    expect(result?.modelExplanation).toBeUndefined();

    const maliciousModel: SupervisorModel = {
      generate: vi.fn(async () => ({ text: "VERIFY_ACCEPTANCE" }))
    };
    const unknownContinuity = makeContinuity([
      { id: "d1", description: "Unknown", weight: 1, status: "UNKNOWN", acceptanceCriteria: [], evidence: [], updatedAt: 1 }
    ]);
    const malicious = await makeOrchestrator(
      unknownContinuity,
      new LocalSupervisor(maliciousModel, { enableModelExplanation: true })
    ).evaluateSupervisorHandoff();
    expect(malicious?.decision.action).toBe("INVESTIGATE_UNKNOWN");
    expect(malicious?.modelExplanation).toMatchObject({ source: "MODEL", verified: false });
  });

  it("ignores whitespace model output", async () => {
    const model: SupervisorModel = {
      generate: vi.fn(async () => ({ text: "   " }))
    };
    const continuity = makeContinuity([
      { id: "d1", description: "Pending", weight: 1, status: "PENDING", acceptanceCriteria: [], evidence: [], updatedAt: 1 }
    ]);
    const result = await makeOrchestrator(
      continuity,
      new LocalSupervisor(model, { enableModelExplanation: true })
    ).evaluateSupervisorHandoff();
    expect(result?.decision.action).toBe("CONTINUE_PENDING");
    expect(result?.modelExplanation).toBeUndefined();
  });
});
