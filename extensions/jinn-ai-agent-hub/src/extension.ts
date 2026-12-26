import * as vscode from "vscode";
import { randomUUID } from "crypto";
import { Logger } from "./core/logger";
import { AgentOrchestrator } from "./orchestrator/agentOrchestrator";
import { OpenAIAdapter } from "./providers/openaiAdapter";
import { AnthropicAdapter } from "./providers/anthropicAdapter";
import { GeminiAdapter } from "./providers/geminiAdapter";
import { OllamaAdapter } from "./providers/ollamaAdapter";
import { OpenCodeAdapter } from "./providers/opencodeAdapter";
import { ProviderRegistry } from "./providers/providerRegistry";
import { ProjectBibleService } from "./projectBible/projectBibleService";
import { AgentRouter } from "./router/agentRouter";
import { ContinuityManager } from "./router/continuityManager";
import { TerminalExecutor } from "./tools/terminalExecutor";
import { DiffContentProvider } from "./ui/diffContentProvider";
import { HubViewProvider } from "./ui/hubViewProvider";
import { WorkspaceService } from "./workspace/workspaceService";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const logger = new Logger();
  const bible = new ProjectBibleService(logger);
  const providerRegistry = new ProviderRegistry();
  const workspace = new WorkspaceService();
  const terminal = new TerminalExecutor(logger);
  const continuity = new ContinuityManager(logger, context.globalStorageUri.fsPath);
  const orchestrator = new AgentOrchestrator(new AgentRouter(providerRegistry), logger, workspace, terminal, continuity);
  const diffProvider = new DiffContentProvider();
  const openDiff = async (): Promise<void> => {
    const preview = orchestrator.getPendingWritePreview();
    if (!preview) { vscode.window.showWarningMessage("Jinn has no pending file diff to display."); return; }
    const encodedPath = encodeURIComponent(preview.path);
    const original = vscode.Uri.parse(`jinn-diff:/original/${encodedPath}`);
    const proposed = vscode.Uri.parse(`jinn-diff:/proposed/${encodedPath}`);
    diffProvider.set(original, preview.original);
    diffProvider.set(proposed, preview.modified);
    await vscode.commands.executeCommand("vscode.diff", original, proposed, `Jinn Proposed Change: ${preview.path}`);
  };
  const configureApiKey = async (providerId = "openai"): Promise<void> => {
    if (providerId === "ollama") { vscode.window.showInformationMessage("Ollama Local at localhost does not require an API key."); return; }
    const key = await vscode.window.showInputBox({ title: `Configure ${providerId} API key`, prompt: "Stored only in VS Code SecretStorage.", password: true, ignoreFocusOut: true });
    if (key === undefined) return;
    if (!key.trim()) { vscode.window.showWarningMessage("Jinn API key was not changed because an empty value was provided."); return; }
    await context.secrets.store(`jinn.provider.${providerId}.apikey`, key);
    vscode.window.showInformationMessage("Jinn provider API key stored in VS Code SecretStorage.");
    viewProvider.refresh();
  };
  providerRegistry.register(new OpenAIAdapter(context.secrets));
  providerRegistry.register(new OllamaAdapter());
  providerRegistry.register(new AnthropicAdapter(context.secrets));
  providerRegistry.register(new GeminiAdapter(context.secrets));
  providerRegistry.register(new OpenCodeAdapter(context.secrets));
  const savedConversation = context.globalState.get<any>("jinn.activeConversation");
  if (savedConversation) {
    orchestrator.restoreTaskSnapshot(savedConversation);
  }
  const runTask = async (goal: string, providerId: string, modelId: string, fallbackProviderIds: string[] = []): Promise<void> => {
    if (!goal.trim()) throw new Error("Task description must not be empty.");
    const provider = providerRegistry.get(providerId);
    if (!provider) throw new Error(`Unknown provider: ${providerId}`);
    const models = await provider.listModels();
    const selectedModel = modelId || models[0]?.id;
    if (!selectedModel || !models.some(model => model.id === selectedModel)) throw new Error("Select a model offered by the selected provider.");
    viewProvider.setActiveProvider(providerId, selectedModel);
    await orchestrator.sendUserMessage(goal.trim(), providerId, selectedModel, fallbackProviderIds);
  };
  const clearApiKey = async (providerId = "openai"): Promise<void> => {
    if (providerId === "ollama") { vscode.window.showInformationMessage("Ollama Local at localhost does not use an API key."); return; }
    await context.secrets.delete(`jinn.provider.${providerId}.apikey`);
    vscode.window.showInformationMessage(`Cleared ${providerId} API key from VS Code SecretStorage.`);
    viewProvider.refresh();
  };
  const clearApiKey = async (providerId = "openai"): Promise<void> => {
    if (providerId === "ollama") { vscode.window.showInformationMessage("Ollama Local at localhost does not use an API key."); return; }
    await context.secrets.delete(`jinn.provider.${providerId}.apikey`);
    vscode.window.showInformationMessage(`Cleared ${providerId} API key from VS Code SecretStorage.`);
    viewProvider.refresh();
  };
  const apiKeyStatus = async (providerId = "openai"): Promise<"configured" | "missing" | "not_required"> => providerId === "ollama" ? "not_required" : (await context.secrets.get(`jinn.provider.${providerId}.apikey`)) ? "configured" : "missing";
  const viewProvider = new HubViewProvider(context.extensionUri, orchestrator, providerRegistry, diffProvider, configureApiKey, clearApiKey, openDiff, runTask, apiKeyStatus);
  const selectInitialProvider = async (): Promise<void> => {
    const saved = orchestrator.getCurrentTask();
    const candidates = providerRegistry.list();
    if (saved?.activeProviderId) {
      const savedStatus = await apiKeyStatus(saved.activeProviderId);
      if (savedStatus !== "missing") {
        viewProvider.setActiveProvider(saved.activeProviderId, saved.activeModelId);
        return;
      }
    }
    for (const provider of candidates) {
      const status = await apiKeyStatus(provider.id);
      if (status !== "missing") {
        const models = await provider.listModels();
        viewProvider.setActiveProvider(provider.id, models[0]?.id);
        return;
      }
    }
    const first = candidates[0];
    if (first) {
      const models = await first.listModels();
      viewProvider.setActiveProvider(first.id, models[0]?.id);
    }
  };
  await selectInitialProvider();

  context.subscriptions.push(
    viewProvider,
    orchestrator.onDidChange(() => {
      void context.globalState.update("jinn.activeConversation", orchestrator.exportTaskSnapshot());
      viewProvider.refresh();
    }),
    vscode.workspace.registerTextDocumentContentProvider("jinn-diff", diffProvider),
    vscode.window.registerWebviewViewProvider(HubViewProvider.viewId, viewProvider, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand("jinnAgentHub.open", async () => vscode.commands.executeCommand("workbench.view.extension.jinnAgentHub")),
    vscode.commands.registerCommand("jinnAgentHub.initializeProject", async () => {
      const result = await bible.initializeWorkspace();
      result.ok ? vscode.window.showInformationMessage("Jinn Agent Hub: Project Bible initialized.") : vscode.window.showWarningMessage(result.message);
    }),
    vscode.commands.registerCommand("jinnAgentHub.showStatus", () => {
      const folder = vscode.workspace.workspaceFolders?.[0];
      vscode.window.showInformationMessage(folder ? `Jinn Agent Hub ready · Workspace: ${folder.name}` : "Open a workspace to use Jinn Agent Hub.");
    }),
    vscode.commands.registerCommand("jinnAgentHub.showAgentState", () => {
      const task = orchestrator.getCurrentTask();
      vscode.window.showInformationMessage(task ? `Jinn task ${task.id}: ${orchestrator.getState()}` : `Jinn agent state: ${orchestrator.getState()}`);
    }),
    vscode.commands.registerCommand("jinnAgentHub.configureProviderApiKey", configureApiKey),
    vscode.commands.registerCommand("jinnAgentHub.approvePendingAction", async () => { await orchestrator.resolveApproval(true); }),
    vscode.commands.registerCommand("jinnAgentHub.rejectPendingAction", async () => { await orchestrator.resolveApproval(false); })
  );
  logger.info("Jinn AI Agent Hub activated.");
}

export function deactivate(): void {}