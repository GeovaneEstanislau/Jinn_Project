import { describe, expect, it, vi } from "vitest";
import { OllamaLocalAdapter } from "../src/inference/ollamaLocalInference";

describe("JINN-SUPERVISOR-INFERENCE-005B — OllamaLocalAdapter (simulated)", () => {
  it("rejects non-loopback baseUrl and cloud models", () => {
    expect(() => new OllamaLocalAdapter({ model: "qwen2.5:1.5b", baseUrl: "http://example.com:11434" })).toThrow();
    expect(() => new OllamaLocalAdapter({ model: "qwen3:cloud" })).toThrow();
  });

  it("distinguishes SERVICE_STOPPED from MODEL_MISSING", async () => {
    const down = new OllamaLocalAdapter(
      { model: "qwen2.5:1.5b" },
      vi.fn(async () => { throw new Error("ECONNREFUSED"); }) as any
    );
    const s1 = await down.checkAvailability();
    expect(s1.available).toBe(false);
    expect(s1.running).toBe(false);
    expect(s1.reason).toContain("SERVICE_STOPPED");

    const missing = new OllamaLocalAdapter(
      { model: "qwen2.5:1.5b" },
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ models: [{ name: "other:7b" }] }) })) as any
    );
    const s2 = await missing.checkAvailability();
    expect(s2.available).toBe(false);
    expect(s2.running).toBe(true);
    expect(s2.reason).toContain("MODEL_MISSING");
  });

  it("generates with stream:false, num_ctx, flags truncation, and keeps stop() non-destructive", async () => {
    const fakeFetch = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.redirect).toBe("error");
      const parsed = JSON.parse(String(init.body));
      expect(parsed.stream).toBe(false);
      expect(parsed.options.num_ctx).toBe(4096);
      expect(parsed.format).toBe("json");
      return {
        ok: true,
        status: 200,
        json: async () => ({ response: '{"next_action":"INVESTIGATE_UNKNOWN"}', eval_count: 10, done_reason: "length" })
      };
    }) as any;

    const adapter = new OllamaLocalAdapter({ model: "qwen2.5:1.5b" }, fakeFetch);
    const res = await adapter.generate({ prompt: "Check briefing", format: "json" });
    expect(res.truncated).toBe(true);
    expect(res.doneReason).toBe("length");
    expect(res.tokensGenerated).toBe(10);
    await expect(adapter.stop()).resolves.toBeUndefined();
  });

  it("omits format when the request does not require JSON", async () => {
    const fakeFetch = vi.fn(async (_url: string, init: RequestInit) => {
      const parsed = JSON.parse(String(init.body));
      expect(parsed).not.toHaveProperty("format");
      return {
        ok: true,
        status: 200,
        json: async () => ({ response: "plain text", eval_count: 3, done_reason: "stop" })
      };
    }) as any;

    const adapter = new OllamaLocalAdapter({ model: "qwen2.5:1.5b" }, fakeFetch);
    await expect(adapter.generate({ prompt: "Summarize without JSON" })).resolves.toMatchObject({
      text: "plain text",
      truncated: false
    });
  });

  it("rejects prompt overflow, HTTP error, invalid response, timeout, and cancellation", async () => {
    const overflow = new OllamaLocalAdapter({ model: "qwen2.5:1.5b", numCtx: 100 }, vi.fn() as any);
    await expect(overflow.generate({ prompt: "a".repeat(500), maxTokens: 50 })).rejects.toMatchObject({ code: "CONTEXT_OVERFLOW" });

    const httpErr = new OllamaLocalAdapter({ model: "qwen2.5:1.5b" }, vi.fn(async () => ({ ok: false, status: 500 })) as any);
    await expect(httpErr.generate({ prompt: "hi" })).rejects.toMatchObject({ code: "HTTP_ERROR" });

    const invalid = new OllamaLocalAdapter(
      { model: "qwen2.5:1.5b" },
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ foo: 1 }) })) as any
    );
    await expect(invalid.generate({ prompt: "hi" })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    const abortFetch = vi.fn((_u: string, init: RequestInit) =>
      new Promise((_res, rej) => {
        init.signal?.addEventListener("abort", () => {
          const e = new Error("Aborted");
          e.name = "AbortError";
          rej(e);
        });
      })
    ) as any;
    const timingOut = new OllamaLocalAdapter({ model: "qwen2.5:1.5b" }, abortFetch);
    await expect(timingOut.generate({ prompt: "slow", timeoutMs: 20 })).rejects.toMatchObject({ code: "TIMEOUT" });

    const ac = new AbortController();
    ac.abort();
    await expect(timingOut.generate({ prompt: "cancel", signal: ac.signal })).rejects.toMatchObject({ code: "CANCELLED" });
  });
});
