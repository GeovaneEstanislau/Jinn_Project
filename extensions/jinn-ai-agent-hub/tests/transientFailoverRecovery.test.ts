import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse, ProviderRequestError } from "../src/providers/providerTypes";
import { sanitizeAuditMeta } from "../src/orchestrator/auditEvents";

function makeProvider(id: string, completeImpl: (req: AgentRequest, signal?: AbortSignal) => Promise<AgentResponse>): AIProvider {
  return {
    id,
    displayName: id,
    listModels: async () => [],
    checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
    complete: completeImpl
  };
}

describe("Transient failover, degraded cooldown, cloud probe, and localOnly", () => {
  it("tracks degraded backoffTurns 1 -> 2 -> 4 (cap 8) and clears on recovery", () => {
    const router = new AgentRouter(new ProviderRegistry(), 0);
    const s1 = router.markDegraded("gemini", "gemini-4-hydrogen-low");
    expect(s1.backoffTurns).toBe(1);
    const s2 = router.markDegraded("gemini", "gemini-4-hydrogen-low");
    expect(s2.backoffTurns).toBe(2);
    const s3 = router.markDegraded("gemini", "gemini-4-hydrogen-low");
    expect(s3.backoffTurns).toBe(4);
    const s4 = router.markDegraded("gemini", "gemini-4-hydrogen-low");
    expect(s4.backoffTurns).toBe(8);
    const s5 = router.markDegraded("gemini", "gemini-4-hydrogen-low");
    expect(s5.backoffTurns).toBe(8);

    router.clearDegraded("gemini", "gemini-4-hydrogen-low");
    expect(router.isDegraded("gemini", "gemini-4-hydrogen-low")).toBe(false);
  });

  it("enforces localOnly=true without calling external providers", async () => {
    const externalSpy = vi.fn(async () => ({ content: "ext", model: "m" }));
    const registry = new ProviderRegistry();
    registry.register(makeProvider("gemini", externalSpy));

    const router = new AgentRouter(registry, 0, undefined, { localOnly: true });
    await expect(
      router.complete("gemini", { model: "m", messages: [{ role: "user", content: "hi" }] })
    ).rejects.toThrow(/Local-only mode is active/i);
    expect(externalSpy).not.toHaveBeenCalled();
  });

  it("does not retry or failover on permanent 400/401/403 errors", async () => {
    let calls = 0;
    const registry = new ProviderRegistry();
    registry.register(makeProvider("gemini", async () => {
      calls += 1;
      throw new ProviderRequestError("Unauthorized", 401);
    }));

    const router = new AgentRouter(registry, 2, async () => {});
    await expect(
      router.complete("gemini", { model: "m", messages: [{ role: "user", content: "hi" }] })
    ).rejects.toThrow(/Unauthorized/i);
    expect(calls).toBe(1);
  });

  it("sanitizes audit metadata to never leak API keys or bearer tokens", () => {
    const clean = sanitizeAuditMeta({ apiKey: "sk-1234567890123456789012345", note: "Bearer abcdefghijklmnop" });
    expect(clean?.apiKey).toBe("[REDACTED]");
    expect(clean?.note).toBe("[REDACTED]");
  });
});
