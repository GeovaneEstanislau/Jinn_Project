import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {}, lm: undefined }));
import { PROVIDER_CATALOG, isLocalBaseUrl, validateRemoteBaseUrl } from "../src/providers/catalog";
import { VsCodeLmAdapter } from "../src/providers/vscodeLmAdapter";

describe("Provider catalog, URL security, and VsCodeLmAdapter localOnly guard", () => {
  it("ensures every catalog entry has docsUrl, valid family, explicit verified, and verified=false disabled by default", () => {
    const validFamilies = new Set(["openai-compatible", "anthropic", "gemini", "vscode-lm", "native-experimental"]);
    for (const entry of PROVIDER_CATALOG) {
      expect(entry.docsUrl).toMatch(/^https:\/\//);
      expect(validFamilies.has(entry.family)).toBe(true);
      expect(typeof entry.verified).toBe("boolean");
      if (!entry.verified) {
        expect(entry.enabledByDefault).toBe(false);
        expect(entry.todoNote).toBeTruthy();
      }
    }
  });

  it("derives isLocal strictly from host and rejects non-https remote baseUrls", () => {
    expect(isLocalBaseUrl("http://localhost:11434/v1")).toBe(true);
    expect(isLocalBaseUrl("http://127.0.0.1:1234/v1")).toBe(true);
    expect(isLocalBaseUrl("http://[::1]:11434/v1")).toBe(true);
    expect(isLocalBaseUrl("https://api.openai.com/v1")).toBe(false);

    expect(validateRemoteBaseUrl("http://example.com/v1").ok).toBe(false);
    const remoteHttps = validateRemoteBaseUrl("https://api.openrouter.ai/v1/");
    expect(remoteHttps.ok).toBe(true);
    if (remoteHttps.ok) {
      expect(remoteHttps.isLocal).toBe(false);
      expect(remoteHttps.url).toBe("https://api.openrouter.ai/v1");
    }
  });

  it("blocks VsCodeLmAdapter completely when localOnly is true", async () => {
    const adapter = new VsCodeLmAdapter(() => true);
    expect(await adapter.listModels()).toEqual([]);
    const health = await adapter.checkHealth();
    expect(health.available).toBe(false);
    await expect(
      adapter.complete({ model: "copilot-gpt-4o", messages: [{ role: "user", content: "hi" }] })
    ).rejects.toThrow(/localOnly/i);
  });
});
