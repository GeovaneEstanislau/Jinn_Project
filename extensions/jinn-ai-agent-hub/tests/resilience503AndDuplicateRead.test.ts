import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse, ProviderRequestError } from "../src/providers/providerTypes";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { Logger } from "../src/core/logger";
import { ContinuityManager } from "../src/router/continuityManager";

function makeProvider(id: string, completeImpl: (req: AgentRequest, signal?: AbortSignal) => Promise<AgentResponse>): AIProvider {
  return {
    id,
    displayName: id,
    listModels: async () => [],
    checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
    complete: completeImpl
  };
}

describe("AgentRouter 503/429 retry with backoff", () => {
  it("retries transient HTTP 503 with 1500ms/3000ms backoff and succeeds without fallback", async () => {
    const sleepCalls: number[] = [];
    const fallbackSpy = vi.fn(async () => ({ content: "paid-fallback", model: "paid" }));
    let attempts = 0;

    const primary = makeProvider("gemini", async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new ProviderRequestError("Gemini returned HTTP 503. High demand.", 503, undefined, "transient");
      }
      return { content: "ok-after-503", model: "gemini-3.5-flash" };
    });
    const paid = makeProvider("openai", fallbackSpy);

    const registry = new ProviderRegistry();
    registry.register(primary);
    registry.register(paid);

    const router = new AgentRouter(registry, 2, async ms => {
      sleepCalls.push(ms);
    });

    const response = await router.complete("gemini", { model: "gemini-3.5-flash", messages: [{ role: "user", content: "hi" }] }, undefined, ["openai"]);
    expect(response.content).toBe("ok-after-503");
    expect(attempts).toBe(2);
    expect(sleepCalls).toEqual([1500]);
    expect(fallbackSpy).not.toHaveBeenCalled();
  });

  it("throws sanitized unavailability message after exhausting 503 retries without triggering paid fallback", async () => {
    const sleepCalls: number[] = [];
    const fallbackSpy = vi.fn(async () => ({ content: "paid-fallback", model: "paid" }));

    const primary = makeProvider("gemini", async () => {
      throw new ProviderRequestError("Gemini returned HTTP 503. High demand.", 503, undefined, "transient");
    });
    const paid = makeProvider("openai", fallbackSpy);

    const registry = new ProviderRegistry();
    registry.register(primary);
    registry.register(paid);

    const router = new AgentRouter(registry, 2, async ms => {
      sleepCalls.push(ms);
    });

    await expect(
      router.complete("gemini", { model: "gemini-3.5-flash", messages: [{ role: "user", content: "hi" }] }, undefined, ["openai"])
    ).rejects.toThrow(/temporarily unavailable due to high demand/i);

    expect(sleepCalls).toEqual([1500, 3000]);
    expect(fallbackSpy).not.toHaveBeenCalled();
  });

  it("cancels 503 backoff immediately when AbortSignal aborts", async () => {
    const controller = new AbortController();
    const primary = makeProvider("gemini", async () => {
      throw new ProviderRequestError("Gemini returned HTTP 503.", 503, undefined, "transient");
    });
    const registry = new ProviderRegistry();
    registry.register(primary);

    const router = new AgentRouter(registry, 2);
    setTimeout(() => controller.abort(), 20);

    await expect(
      router.complete("gemini", { model: "gemini-3.5-flash", messages: [{ role: "user", content: "hi" }] }, controller.signal)
    ).rejects.toThrow(/aborted/i);
  });
});

describe("AgentOrchestrator duplicate read/list protection and list_tree cap", () => {
  it("breaks consecutive duplicate read_file calls without hasAppliedWrite and caps list_tree at 120 entries", async () => {
    const readFileSpy = vi.fn(async () => ({ ok: true as const, value: "file-content" }));
    const entries = Array.from({ length: 121 }, (_, idx) => ({ path: `file-${idx}.ts`, type: "file" as const }));
    const listTreeSpy = vi.fn(async () => ({ ok: true as const, value: entries }));

    const workspace = {
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      readFile: readFileSpy,
      listTree: listTreeSpy,
      searchText: async () => ({ ok: true as const, value: [] })
    } as any;

    const terminal = {
      preview: () => ({ risk: { level: "LOW_RISK_AUTO" as const, reason: "ok" } }),
      runCommand: async () => ({ ok: true as const, value: { stdout: "", stderr: "", exitCode: 0 } })
    } as any;

    let turn = 0;
    const provider = makeProvider("gemini", async () => {
      turn += 1;
      if (turn === 1) return { content: "", model: "m", toolCalls: [{ id: "c1", name: "list_tree", arguments: {} }] };
      if (turn === 2) return { content: "", model: "m", toolCalls: [{ id: "c2", name: "read_file", arguments: { path: "a.ts" } }] };
      if (turn === 3) return { content: "", model: "m", toolCalls: [{ id: "c3", name: "read_file", arguments: { path: "a.ts" } }] };
      if (turn === 4) return { content: "", model: "m", toolCalls: [{ id: "c4", name: "read_file", arguments: { path: "a.ts" } }] };
      return { content: "Final answer using gathered data.", model: "m" };
    });

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, terminal, continuity);

    const response = await orchestrator.startTask("t-dup-read", "Inspect repo", "gemini", "m");
    expect(response.content).toBe("Final answer using gathered data.");
    expect(readFileSpy).toHaveBeenCalledTimes(1);

    const task = orchestrator.getCurrentTask()!;
    const toolMessages = task.messages.filter(m => m.role === "tool");
    const listPayload = JSON.parse(toolMessages[0].content);
    expect(listPayload.truncated).toBe(true);
    expect(listPayload.entries).toHaveLength(120);

    expect(toolMessages[2].content).toBe(
      "This exact read/list operation was already executed in this task. Use the output already in context and proceed to the next step or answer directly."
    );
    expect(toolMessages[3].content).toContain("Duplicate read/list operation blocked.");
  });
});
