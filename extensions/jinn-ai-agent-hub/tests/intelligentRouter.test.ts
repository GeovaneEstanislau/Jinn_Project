import { describe, expect, it } from "vitest";
import { IntelligentProviderRouter, TaskClassifier } from "../src/router/intelligentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider } from "../src/providers/providerTypes";

function makeProvider(id: string, available = true): AIProvider {
  return {
    id,
    displayName: id,
    listModels: async () => [],
    checkHealth: async () => ({ available, checkedAt: Date.now() }),
    complete: async () => ({ content: "ok", model: "m" })
  };
}

describe("JINN-HANDOFF-003: Intelligent Provider Routing", () => {
  it("classifies tasks correctly", () => {
    const classifier = new TaskClassifier();
    expect(classifier.classify("Fix bug in parser").taskType).toBe("BUG_FIX");
    expect(classifier.classify("Write unit test for router").taskType).toBe("TEST_GENERATION");
    expect(classifier.classify("Refactor database service").taskType).toBe("CODE_REFACTORING");
  });

  it("selects the best eligible provider based on capabilities and preferences", async () => {
    const registry = new ProviderRegistry();
    registry.register(makeProvider("gemini"));
    registry.register(makeProvider("openai"));

    const router = new IntelligentProviderRouter(registry, [
      { providerId: "gemini", modelId: "gemini-3.5-flash", contextWindow: 1000000, supportsToolCalling: true, qualityScoreForTask: { BUG_FIX: 92 } as any },
      { providerId: "openai", modelId: "gpt-4o", contextWindow: 128000, supportsToolCalling: true, qualityScoreForTask: { BUG_FIX: 85 } as any }
    ]);

    const decision = await router.selectProvider("Fix bug in parser", ["gemini", "openai"]);
    expect(decision.selectedProviderId).toBe("gemini");
  });

  it("respects localOnly preference", async () => {
    const registry = new ProviderRegistry();
    registry.register(makeProvider("ollama"));
    registry.register(makeProvider("openai"));

    const router = new IntelligentProviderRouter(registry, []);
    const decision = await router.selectProvider("Refactor code", ["ollama", "openai"], new Map(), { localOnly: true });
    expect(decision.selectedProviderId).toBe("ollama");
  });
});
