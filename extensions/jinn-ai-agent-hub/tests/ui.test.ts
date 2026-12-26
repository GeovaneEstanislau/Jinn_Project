import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  EventEmitter: class { event = () => ({ dispose: () => {} }); fire = () => {}; },
  Uri: { parse: (value: string) => ({ toString: () => value }) }
}));

import { DiffContentProvider } from "../src/ui/diffContentProvider";
import { HubViewProvider } from "../src/ui/hubViewProvider";
import { isWebviewMessage, toAgentViewModel } from "../src/ui/uiProtocol";

describe("Jinn M2 UI protocol", () => {
  it("serializes waiting approval state without arbitrary task messages", () => {
    const view = toAgentViewModel({
      id: "task-1", goal: "Edit sample", state: "WAITING_FOR_APPROVAL", messages: [{ role: "user", content: "secret should not be exposed" }],
      evidences: ["diff prepared"], pendingApproval: { operationId: "op-1", idempotencyKey: "key-1", summary: "Write src/sample.ts", risk: { level: "REQUIRE_APPROVAL", reason: "write" } }
    }, "WAITING_FOR_APPROVAL", [], "configured", "openai", "gpt-test", true);
    expect(view.pendingApproval?.riskLevel).toBe("REQUIRE_APPROVAL");
    expect(JSON.stringify(view)).not.toContain("secret should not be exposed");
    expect(view.apiKeyStatus).toBe("configured");
  });

  it("accepts only known webview message shapes", () => {
    expect(isWebviewMessage({ type: "approve" })).toBe(true);
    expect(isWebviewMessage({ type: "reject", reason: "not now" })).toBe(true);
    expect(isWebviewMessage({ type: "stealSecrets" })).toBe(false);
    expect(isWebviewMessage({ type: "approve", reason: 42 })).toBe(false);
    expect(isWebviewMessage({ type: "submitTask", goal: "Inspect the project" })).toBe(true);
    expect(isWebviewMessage({ type: "submitTask", goal: "" })).toBe(false);
    expect(isWebviewMessage({ type: "selectProviderModel", providerId: "openai", modelId: "gpt-4o-mini" })).toBe(true);
    expect(isWebviewMessage({ type: "selectProviderModel", providerId: "openai", modelId: 1 })).toBe(false);
  });

  it("serves virtual diff content without touching a workspace file", () => {
    const provider = new DiffContentProvider();
    const uri = { toString: () => "jinn-diff:/proposed/src/sample.ts" } as any;
    provider.set(uri, "export const value = 2;");
    expect(provider.provideTextDocumentContent(uri)).toContain("value = 2");
  });

  it("posts initial state, handles ready, and refreshes API-key status", async () => {
    let received: (message: unknown) => void = () => {};
    const messages: any[] = [];
    let keyStatus: "configured" | "missing" = "missing";
    const view = { webview: {
      options: {}, html: "", postMessage: async (message: unknown) => { messages.push(message); },
      onDidReceiveMessage: (listener: (message: unknown) => void) => { received = listener; return { dispose: () => {} }; }
    } } as any;
    const hub = new HubViewProvider({} as any, { getCurrentTask: () => undefined, getState: () => "IDLE" } as any, {
      list: () => [{ id: "openai", displayName: "OpenAI", listModels: async () => [{ id: "gpt-4o-mini", displayName: "GPT-4o mini" }] }]
    } as any, {} as any, async () => {}, async () => {}, async () => {}, async () => {}, async () => keyStatus);
    hub.resolveWebviewView(view);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(view.webview.html).toContain("Ready for an engineering task.");
    expect(messages.at(-1).state.apiKeyStatus).toBe("missing");
    keyStatus = "configured";
    received({ type: "ready" });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(messages.at(-1).state.apiKeyStatus).toBe("configured");
  });
});