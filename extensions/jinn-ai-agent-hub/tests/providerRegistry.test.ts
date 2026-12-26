import { describe, expect, it } from "vitest";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider } from "../src/providers/providerTypes";

const fakeProvider = (id: string): AIProvider => ({
  id,
  displayName: id,
  async listModels() { return []; },
  async checkHealth() { return { available: true, checkedAt: Date.now() }; },
  async complete() { return { content: "ok", model: "fake" }; }
});

describe("ProviderRegistry", () => {
  it("registers and retrieves a provider", () => {
    const registry = new ProviderRegistry();
    const provider = fakeProvider("provider-a");
    registry.register(provider);
    expect(registry.get("provider-a")).toBe(provider);
  });

  it("rejects duplicate provider identifiers", () => {
    const registry = new ProviderRegistry();
    registry.register(fakeProvider("provider-a"));
    expect(() => registry.register(fakeProvider("provider-a"))).toThrow(/already registered/);
  });
});
