import { describe, it, expect, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: { getConfiguration: () => undefined } }));
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse } from "../src/providers/providerTypes";
import { AgentRouter } from "../src/router/agentRouter";

function makeMockProvider(
  id: string,
  available: boolean,
  failOnComplete = false
): { provider: AIProvider; calls: string[] } {
  const calls: string[] = [];
  const provider: AIProvider = {
    id,
    displayName: id,
    listModels: async () => [{ id: `${id}-model`, label: `${id}-model`, providerId: id }],
    checkHealth: async () => ({ available, reason: available ? undefined : `${id} unavailable` }),
    complete: async (_req: AgentRequest): Promise<AgentResponse> => {
      calls.push(id);
      if (failOnComplete) {
        throw new Error(`${id} request failed`);
      }
      return { content: `response from ${id}`, model: `${id}-model`, toolCalls: [] };
    }
  };
  return { provider, calls };
}

describe("JINN-AH-PROVIDERS-001-A1.2 manual routing integration", () => {
  it("routes directly to gemini in manual mode", async () => {
    const registry = new ProviderRegistry();
    const gemini = makeMockProvider("gemini", true);
    const ollama = makeMockProvider("ollama", true);
    registry.register(gemini.provider);
    registry.register(ollama.provider);

    const router = new AgentRouter(registry, 0, undefined, {
      autoSwitch: true,
      thresholdPercent: 10,
      localOnly: false,
      fallbackOrder: ["ollama"]
    });

    const res = await router.complete(
      "gemini",
      { model: "gemini-model", messages: [{ role: "user", content: "hi" }] },
      undefined,
      ["ollama"],
      undefined,
      "manual"
    );

    expect(res.content).toBe("response from gemini");
    expect(gemini.calls).toEqual(["gemini"]);
    expect(ollama.calls).toEqual([]);
  });

  it("routes directly to ollama in manual mode without calling gemini", async () => {
    const registry = new ProviderRegistry();
    const ollama = makeMockProvider("ollama", true);
    const gemini = makeMockProvider("gemini", true);
    registry.register(ollama.provider);
    registry.register(gemini.provider);

    const router = new AgentRouter(registry, 0, undefined, {
      autoSwitch: true,
      thresholdPercent: 10,
      localOnly: false,
      fallbackOrder: ["gemini"]
    });

    const res = await router.complete(
      "ollama",
      { model: "ollama-model", messages: [{ role: "user", content: "hi" }] },
      undefined,
      ["gemini"],
      undefined,
      "manual"
    );

    expect(res.content).toBe("response from ollama");
    expect(ollama.calls).toEqual(["ollama"]);
    expect(gemini.calls).toEqual([]);
  });

  it("routes directly to openai in manual mode without calling gemini", async () => {
    const registry = new ProviderRegistry();
    const openai = makeMockProvider("openai", true);
    const gemini = makeMockProvider("gemini", true);
    registry.register(openai.provider);
    registry.register(gemini.provider);

    const router = new AgentRouter(registry, 0, undefined, {
      autoSwitch: true,
      thresholdPercent: 10,
      localOnly: false,
      fallbackOrder: ["gemini"]
    });

    const res = await router.complete(
      "openai",
      { model: "openai-model", messages: [{ role: "user", content: "hi" }] },
      undefined,
      ["gemini"],
      undefined,
      "manual"
    );

    expect(res.content).toBe("response from openai");
    expect(openai.calls).toEqual(["openai"]);
    expect(gemini.calls).toEqual([]);
  });

  it("throws explicit error when ollama is unavailable in manual mode (no silent fallback to gemini)", async () => {
    const registry = new ProviderRegistry();
    const ollama = makeMockProvider("ollama", false);
    const gemini = makeMockProvider("gemini", true);
    registry.register(ollama.provider);
    registry.register(gemini.provider);

    const router = new AgentRouter(registry, 0, undefined, {
      autoSwitch: true,
      thresholdPercent: 10,
      localOnly: false,
      fallbackOrder: ["gemini"]
    });

    await expect(
      router.complete(
        "ollama",
        { model: "ollama-model", messages: [{ role: "user", content: "hi" }] },
        undefined,
        ["gemini"],
        undefined,
        "manual"
      )
    ).rejects.toThrow("ollama unavailable");

    expect(ollama.calls).toEqual([]);
    expect(gemini.calls).toEqual([]);
  });

  it("does not fall back to gemini when manual request fails on ollama", async () => {
    const registry = new ProviderRegistry();
    const ollama = makeMockProvider("ollama", true, true);
    const gemini = makeMockProvider("gemini", true);
    registry.register(ollama.provider);
    registry.register(gemini.provider);

    const router = new AgentRouter(registry, 0, undefined, {
      autoSwitch: true,
      thresholdPercent: 10,
      localOnly: false,
      fallbackOrder: ["gemini"]
    });

    await expect(
      router.complete(
        "ollama",
        { model: "ollama-model", messages: [{ role: "user", content: "hi" }] },
        undefined,
        ["gemini"],
        undefined,
        "manual"
      )
    ).rejects.toThrow("ollama request failed");

    expect(ollama.calls).toEqual(["ollama"]);
    expect(gemini.calls).toEqual([]);
  });

  it("allows fallback from unavailable ollama to gemini in automatic mode", async () => {
    const registry = new ProviderRegistry();
    const ollama = makeMockProvider("ollama", false);
    const gemini = makeMockProvider("gemini", true);
    registry.register(ollama.provider);
    registry.register(gemini.provider);

    const router = new AgentRouter(registry, 0, undefined, {
      autoSwitch: true,
      thresholdPercent: 10,
      localOnly: false,
      fallbackOrder: ["gemini"]
    });

    const res = await router.complete(
      "ollama",
      { model: "ollama-model", messages: [{ role: "user", content: "hi" }] },
      undefined,
      ["gemini"],
      undefined,
      "automatic"
    );

    expect(res.content).toBe("response from gemini");
    expect(ollama.calls).toEqual([]);
    expect(gemini.calls).toEqual(["gemini"]);
  });
});
