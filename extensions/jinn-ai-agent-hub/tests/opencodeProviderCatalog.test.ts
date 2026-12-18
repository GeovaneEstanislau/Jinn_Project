import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({
  workspace: {
    getConfiguration: () => ({
      get: (key: string) => {
        if (key === "agentProfiles") return undefined;
        return undefined;
      }
    })
  }
}));
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse } from "../src/providers/providerTypes";
import { OpenCodeAdapter } from "../src/providers/opencodeAdapter";
import { getAgentProfiles, isAgentProfileLocal, DEFAULT_AGENT_PROFILES } from "../src/router/agentProfiles";
import { sanitizeAuditMeta } from "../src/orchestrator/auditEvents";

function makeProvider(id: string, completeImpl: (req: AgentRequest, signal?: AbortSignal) => Promise<AgentResponse>): AIProvider {
  return {
    id,
    displayName: id,
    listModels: async () => [{ id: "model-1", displayName: "Model 1", capabilities: { chat: true, streaming: true, toolCalling: true, vision: true } }],
    checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
    complete: completeImpl
  };
}

describe("OpenCode Provider & Expanded Agent Catalog", () => {
  it("registers and retrieves agent profiles including opencode", () => {
    const profiles = getAgentProfiles();
    expect(profiles.some(p => p.providerId === "opencode")).toBe(true);
    expect(isAgentProfileLocal("opencode-default")).toBe(false);
    expect(isAgentProfileLocal("opencode-local")).toBe(true);
    expect(isAgentProfileLocal("ollama-local")).toBe(true);
  });

  it("OpenCode adapter initializes and lists models correctly", async () => {
    const adapter = new OpenCodeAdapter(undefined, "https://api.opencode.ai/v1");
    expect(adapter.id).toBe("opencode");
    expect(adapter.displayName).toBe("OpenCode");
    const models = await adapter.listModels();
    expect(models.length).toBeGreaterThan(0);
    expect(models[0].id).toBe("opencode-coder-v1");
  });

  it("switches automatically when quota exhausted (429) following fallbackOrder without ping-pong", async () => {
    let openCodeCalls = 0;
    let fallbackCalls = 0;

    const pOpenCode = makeProvider("opencode", async () => {
      openCodeCalls++;
      const err = new (await import("../src/providers/providerTypes")).ProviderRequestError("Rate limit exceeded", 429, undefined, "rate_limit");
      throw err;
    });

    const pFallback = makeProvider("openai", async () => {
      fallbackCalls++;
      return {
        content: "Completed by OpenAI fallback after OpenCode limit.",
        model: "gpt-4o-mini"
      };
    });

    const registry = new ProviderRegistry();
    registry.register(pOpenCode);
    registry.register(pFallback);

    const router = new AgentRouter(registry, 0, undefined, {
      autoSwitchOnQuotaLow: true,
      quotaHandoffThresholdPercent: 10,
      fallbackOrder: ["openai"]
    });

    const res = await router.complete("opencode", { model: "opencode-coder-v1", messages: [{ role: "user", content: "hello" }] }, undefined, ["openai"]);
    expect(res.content).toBe("Completed by OpenAI fallback after OpenCode limit.");
    expect(res.quotaHandoff?.fromProviderId).toBe("opencode");
    expect(res.quotaHandoff?.toProviderId).toBe("openai");
    expect(openCodeCalls).toBe(1);
    expect(fallbackCalls).toBe(1);
  });

  it("blocks remote opencode when localOnly is true, but allows local opencode", async () => {
    const registry = new ProviderRegistry();
    registry.register(makeProvider("opencode", async () => ({ content: "ok", model: "m1" })));

    // Remote opencode (isLocal = false) should be blocked when localOnly = true
    const routerRemote = new AgentRouter(registry, 0, undefined, { localOnly: true });
    await expect(routerRemote.complete("opencode", { model: "m1", messages: [] })).rejects.toThrow(/Local-only mode is active/i);

    // Local opencode or instance should pass if marked local
    expect(isAgentProfileLocal("opencode-local")).toBe(true);
  });

  it("sanitizes apiKey and openCode secrets in audit events meta", () => {
    const meta = {
      apiKey: "secret-api-key-12345",
      opencodeKey: "opencode_secret_abc987",
      token: "bearer secret-token",
      normalField: "safe value"
    };
    const sanitized = sanitizeAuditMeta(meta);
    expect(sanitized?.apiKey).toBe("[REDACTED]");
    expect(sanitized?.opencodeKey).toBe("[REDACTED]");
    expect(sanitized?.token).toBe("[REDACTED]");
    expect(sanitized?.normalField).toBe("safe value");
  });
});
