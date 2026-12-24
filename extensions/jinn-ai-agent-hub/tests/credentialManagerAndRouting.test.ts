import { describe, it, expect } from "vitest";
import { CredentialManager, MetadataStore, SecretStore } from "../src/providers/credentialManager";
import { resolveEffectiveSelection } from "../src/router/routingMode";

function createMemoryStores() {
  const secretMap = new Map<string, string>();
  const metaMap = new Map<string, unknown>();
  const secrets: SecretStore = {
    get: async (k) => secretMap.get(k),
    store: async (k, v) => { secretMap.set(k, v); },
    delete: async (k) => { secretMap.delete(k); }
  };
  const metadata: MetadataStore = {
    get: <T>(k: string) => metaMap.get(k) as T | undefined,
    update: async (k, v) => { metaMap.set(k, v); }
  };
  return { secrets, metadata, secretMap, metaMap };
}

describe("JINN-AH-PROVIDERS-001-A/B CredentialManager & RoutingMode", () => {
  it("supports more than 10 credentials with no artificial limit of 5", async () => {
    const { secrets, metadata } = createMemoryStores();
    const mgr = new CredentialManager(secrets, metadata);
    for (let i = 0; i < 12; i++) {
      await mgr.addCredential({
        providerId: i % 2 === 0 ? "openrouter" : "groq",
        displayName: `Key ${i + 1}`,
        secretValue: `dummy-secret-value-${i + 1}`
      });
    }
    expect(mgr.listCredentials().length).toBe(12);
    expect(mgr.listCredentials("openrouter").length).toBe(6);
    expect(mgr.listCredentials("groq").length).toBe(6);
  });

  it("never stores secret values in metadata JSON", async () => {
    const { secrets, metadata, metaMap } = createMemoryStores();
    const mgr = new CredentialManager(secrets, metadata);
    await mgr.addCredential({
      providerId: "openai",
      displayName: "OpenAI Main",
      secretValue: "super-secret-dummy-token-xyz"
    });
    const serialized = JSON.stringify([...metaMap.values()]);
    expect(serialized).not.toContain("super-secret-dummy-token-xyz");
  });

  it("handles preferred, disable, and delete cleanly", async () => {
    const { secrets, metadata } = createMemoryStores();
    const mgr = new CredentialManager(secrets, metadata);
    const c1 = await mgr.addCredential({ providerId: "gemini", displayName: "G1", secretValue: "s1" });
    const c2 = await mgr.addCredential({ providerId: "gemini", displayName: "G2", secretValue: "s2" });
    expect(mgr.getPreferredCredential("gemini")?.credentialId).toBe(c1.credentialId);

    await mgr.setPreferred(c2.credentialId);
    expect(mgr.getPreferredCredential("gemini")?.credentialId).toBe(c2.credentialId);

    await mgr.setEnabled(c2.credentialId, false);
    expect(mgr.getPreferredCredential("gemini")?.credentialId).toBe(c1.credentialId);

    await mgr.removeCredential(c1.credentialId);
    expect(mgr.listCredentials("gemini").length).toBe(1);
    expect(await mgr.getSecret(c1.credentialId)).toBeUndefined();
  });

  it("renames credentials and updates validation status without exposing secrets", async () => {
    const { secrets, metadata, metaMap } = createMemoryStores();
    const mgr = new CredentialManager(secrets, metadata);
    const cred = await mgr.addCredential({
      providerId: "openrouter",
      displayName: "OR Temp",
      secretValue: "dummy-or-secret-999"
    });
    const renamed = await mgr.renameCredential(cred.credentialId, "OR Principal");
    expect(renamed.displayName).toBe("OR Principal");
    const validated = await mgr.updateStatus(cred.credentialId, "valid");
    expect(validated.status).toBe("valid");
    expect(validated.lastValidatedAt).toBeDefined();
    expect(JSON.stringify([...metaMap.values()])).not.toContain("dummy-or-secret-999");
  });

  it("preserves manual selection (Ollama stays Ollama) and blocks silent override", () => {
    const res = resolveEffectiveSelection(
      { providerId: "ollama", modelId: "qwen2.5-coder", routingMode: "manual" },
      { providerId: "gemini", modelId: "gemini-2.5-pro" }
    );
    expect(res.providerId).toBe("ollama");
    expect(res.modelId).toBe("qwen2.5-coder");
    expect(res.routingMode).toBe("manual");
  });

  it("allows automatic routing when routingMode is automatic", () => {
    const res = resolveEffectiveSelection(
      { providerId: "ollama", modelId: "qwen2.5-coder", routingMode: "automatic" },
      { providerId: "openrouter", modelId: "meta-llama/llama-3.3-70b" }
    );
    expect(res.providerId).toBe("openrouter");
    expect(res.modelId).toBe("meta-llama/llama-3.3-70b");
  });
});
