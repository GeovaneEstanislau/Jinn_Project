import * as crypto from "crypto";
import * as vscode from "vscode";
import { AgentOrchestrator } from "../orchestrator/agentOrchestrator";
import { ProviderRegistry } from "../providers/providerRegistry";
import { DiffContentProvider } from "./diffContentProvider";
import { CredentialStatus, ExtensionToWebviewMessage, WebviewToExtensionMessage, isWebviewMessage, toAgentViewModel } from "./uiProtocol";

export class HubViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = "jinnAgentHub.sidebar";
  private view?: vscode.WebviewView;
  private activeProviderId?: string;
  private activeModelId?: string;
  private fallbackProviderIds: string[] = [];
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly orchestrator: AgentOrchestrator,
    private readonly registry: ProviderRegistry,
    private readonly diffProvider: DiffContentProvider,
    private readonly configureApiKey: (providerId?: string) => Promise<void>,
    private readonly clearApiKey: (providerId?: string) => Promise<void>,
    private readonly openDiff: () => Promise<void>,
    private readonly submitTask: (goal: string, providerId: string, modelId: string, fallbackProviderIds?: string[]) => Promise<void>,
    private readonly apiKeyStatus: (providerId?: string) => Promise<CredentialStatus>
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [this.extensionUri] };
    this.disposables.push(
      view.webview.onDidReceiveMessage(message => void this.receive(message)),
      view.onDidChangeVisibility?.(() => {
        if (view.visible !== false) void this.postState();
      }) ?? { dispose: () => {} }
    );
    view.webview.html = this.getHtml();
    if (view.visible !== false) void this.postState();
  }

  setActiveProvider(providerId?: string, modelId?: string): void {
    this.activeProviderId = providerId;
    this.activeModelId = modelId;
    this.refresh();
  }

  refresh(): void {
    if (this.view?.visible !== false) void this.postState();
  }

  dispose(): void {
    this.disposables.splice(0).forEach(disposable => disposable.dispose());
    this.view = undefined;
  }

  private async receive(value: unknown): Promise<void> {
    if (!isWebviewMessage(value)) {
      await this.post({ type: "error", message: "Rejected malformed webview message." });
      return;
    }
    const message: WebviewToExtensionMessage = value;
    try {
      if (message.type === "ready") {
        await this.postState();
      } else if (message.type === "approve") {
        await this.orchestrator.resolveApproval(true);
      } else if (message.type === "reject") {
        await this.orchestrator.resolveApproval(false);
      } else if (message.type === "openDiff") {
        await this.openDiff();
      } else if (message.type === "configureApiKey") {
        await this.configureApiKey(message.providerId ?? this.activeProviderId);
      } else if (message.type === "clearApiKey") {
        await this.clearApiKey(message.providerId ?? this.activeProviderId);
      } else if (message.type === "cancelTask") {
        this.orchestrator.cancelTask();
      } else if (message.type === "newTask") {
        this.orchestrator.resetTask();
      } else if (message.type === "setFallbackProviders") {
        this.fallbackProviderIds = message.providerIds.filter(id => id !== this.activeProviderId);
      } else if (message.type === "selectProviderModel") {
        this.activeProviderId = message.providerId;
        this.activeModelId = message.modelId;
        this.fallbackProviderIds = this.fallbackProviderIds.filter(id => id !== message.providerId);
      } else if (message.type === "submitTask") {
        const trimmedGoal = message.goal.trim();
        if (!trimmedGoal || /^describe an? engineering task$/i.test(trimmedGoal)) {
          await this.post({ type: "error", message: "Digite uma instrução." });
          return;
        }
        if (!this.activeProviderId || !this.activeModelId) {
          throw new Error("Select a provider and model before running a task.");
        }
        await this.submitTask(
          trimmedGoal,
          this.activeProviderId,
          this.activeModelId,
          message.fallbackProviderIds ?? this.fallbackProviderIds
        );
      }
      await this.postState();
    } catch (error) {
      await this.post({ type: "error", message: error instanceof Error ? error.message : "Jinn action failed." });
      await this.postState();
    }
  }

  private async postState(): Promise<void> {
    if (this.view?.visible === false) return;
    try {
      const providers = await Promise.all(
        this.registry.list().map(async provider => ({
          id: provider.id,
          displayName: provider.displayName,
          models: await provider.listModels(),
          credentialStatus: await this.apiKeyStatus(provider.id)
        }))
      );
      const task = this.orchestrator.getCurrentTask();
      await this.post({
        type: "state",
        state: toAgentViewModel(
          task,
          this.orchestrator.getState(),
          providers,
          await this.apiKeyStatus(this.activeProviderId),
          this.activeProviderId,
          this.activeModelId,
          Boolean(task?.pendingApproval?.summary.includes("--- a/")),
          this.fallbackProviderIds
        )
      });
    } catch (error) {
      await this.post({
        type: "error",
        message: `Unable to load Jinn state: ${error instanceof Error ? error.message : "unknown error"}`
      });
    }
  }

  private async post(message: ExtensionToWebviewMessage): Promise<void> {
    const view = this.view;
    if (view && view.visible !== false) await Promise.resolve(view.webview.postMessage(message));
  }

  private getHtml(): string {
    const nonce = crypto.randomBytes(16).toString("base64");
    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<title>Jinn AI Agent Hub</title>
<style nonce="${nonce}">
  :root {
    --jinn-radius: 10px;
    --jinn-radius-sm: 7px;
    --jinn-border: var(--vscode-widget-border, var(--vscode-panel-border, rgba(128,128,128,0.28)));
    --jinn-surface: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
    --jinn-muted: var(--vscode-descriptionForeground);
  }
  * { box-sizing: border-box; }
  body {
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size, 13px);
    color: var(--vscode-foreground);
    background: var(--vscode-sideBar-background);
    margin: 0;
    padding: 12px;
    line-height: 1.45;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
    flex-wrap: wrap;
  }
  .brand {
    font-weight: 700;
    font-size: 14px;
    letter-spacing: 0.2px;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    font-weight: 600;
    padding: 3px 9px;
    border-radius: 999px;
    border: 1px solid var(--jinn-border);
    background: var(--jinn-surface);
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--jinn-muted);
  }
  .badge.active .dot { background: var(--vscode-progressBar-background, #3794ff); animation: pulse 1.2s ease-in-out infinite; }
  .badge.done .dot { background: var(--vscode-testing-iconPassed, #2ea043); }
  .badge.warn .dot { background: var(--vscode-editorWarning-foreground, #cca700); }
  .badge.fail .dot { background: var(--vscode-errorForeground, #f14c4c); }
  @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }
  .card {
    background: var(--jinn-surface);
    border: 1px solid var(--jinn-border);
    border-radius: var(--jinn-radius);
    padding: 10px;
    margin-bottom: 10px;
  }
  .card-title {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: var(--jinn-muted);
    margin-bottom: 6px;
  }
  label {
    display: block;
    font-size: 11px;
    color: var(--jinn-muted);
    margin: 6px 0 3px;
  }
  select, input, textarea {
    width: 100%;
    padding: 7px 9px;
    border-radius: var(--jinn-radius-sm);
    border: 1px solid var(--jinn-border);
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    font-family: inherit;
    font-size: inherit;
    outline: none;
  }
  select:focus, input:focus, textarea:focus {
    border-color: var(--vscode-focusBorder);
  }
  textarea {
    min-height: 76px;
    resize: vertical;
  }
  .btn-row {
    display: flex;
    gap: 6px;
    margin-top: 8px;
    flex-wrap: wrap;
  }
  button {
    flex: 1 1 auto;
    padding: 7px 12px;
    border-radius: var(--jinn-radius-sm);
    border: 1px solid transparent;
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: opacity 0.15s ease, transform 0.05s ease;
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }
  button:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
  button:active:not(:disabled) { transform: scale(0.99); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  button.secondary {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border-color: var(--jinn-border);
  }
  button.secondary:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
  button.danger {
    background: transparent;
    color: var(--vscode-errorForeground, #f14c4c);
    border-color: var(--vscode-errorForeground, #f14c4c);
  }
  .banner {
    border-radius: var(--jinn-radius-sm);
    padding: 8px 10px;
    margin-bottom: 10px;
    font-size: 12px;
    border: 1px solid var(--jinn-border);
  }
  .banner.handoff {
    border-color: var(--vscode-editorWarning-foreground, #cca700);
    background: rgba(204, 167, 0, 0.09);
  }
  .banner.error {
    border-color: var(--vscode-errorForeground, #f14c4c);
    color: var(--vscode-errorForeground, #f14c4c);
    background: rgba(241, 76, 76, 0.08);
  }
  .msg {
    border-radius: var(--jinn-radius-sm);
    padding: 7px 9px;
    margin: 5px 0;
    font-size: 12px;
    white-space: pre-wrap;
    word-break: break-word;
    border: 1px solid var(--jinn-border);
  }
  .msg.user { background: var(--vscode-input-background); }
  .msg.assistant { background: var(--vscode-editor-background); }
  .msg.system { font-size: 11px; color: var(--jinn-muted); border-style: dashed; }
  .msg-role {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--jinn-muted);
    margin-bottom: 2px;
  }
  .meta {
    font-size: 11px;
    color: var(--jinn-muted);
    margin-top: 4px;
  }
  pre {
    margin: 4px 0 0;
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 11px;
    max-height: 180px;
    overflow-y: auto;
  }
  .hidden { display: none; }
</style>
</head>
<body>
  <div class="header">
    <span class="brand">Jinn AI Agent Hub</span>
    <div style="display:flex;align-items:center;gap:6px">
      <span id="statusBadge" class="badge"><span class="dot"></span><span id="statusText">IDLE</span></span>
      <button id="newTaskBtn" class="secondary" style="flex:0 0 auto;padding:3px 8px;font-size:11px">Nova tarefa</button>
    </div>
  </div>
  <div id="elapsed" class="meta hidden"></div>
  <div id="handoffBanner" class="banner handoff hidden"></div>
  <div id="errorBanner" class="banner error hidden"></div>
  <div id="app">Ready for an engineering task.</div>

<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
let s = { state: 'IDLE', providers: [], fallbackProviderIds: [], conversation: [], evidences: [] };
let lastGoal = '';
let timerId = null;

const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isBusy = st => !['IDLE','COMPLETED','FAILED','CANCELLED','BLOCKED','WAITING_FOR_APPROVAL'].includes(st);

function badgeClass(st) {
  if (st === 'COMPLETED') return 'badge done';
  if (st === 'FAILED' || st === 'BLOCKED') return 'badge fail';
  if (st === 'WAITING_FOR_APPROVAL' || st === 'CANCELLED') return 'badge warn';
  if (isBusy(st)) return 'badge active';
  return 'badge';
}

function updateTimer() {
  const el = document.getElementById('elapsed');
  if (!el) return;
  if (s.startedAt && isBusy(s.state)) {
    const secs = Math.max(0, Math.floor((Date.now() - s.startedAt) / 1000));
    el.textContent = 'Tempo em execução: ' + secs + 's · Turno ' + (s.currentTurn || 0);
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

function render() {
  const p = s.providers.find(x => x.id === s.providerId) || s.providers[0];
  const models = p?.models || [];
  const busy = isBusy(s.state);

  const badge = document.getElementById('statusBadge');
  badge.className = badgeClass(s.state);
  const statusLabel = s.state === 'WAITING_FOR_USER' ? 'Aguardando sua resposta' : s.state;
  document.getElementById('statusText').textContent = statusLabel;

  const handoff = document.getElementById('handoffBanner');
  if (s.handoffNotice) {
    handoff.textContent = s.handoffNotice;
    handoff.classList.remove('hidden');
  } else {
    handoff.classList.add('hidden');
  }

  const errEl = document.getElementById('errorBanner');
  if (s.lastError && s.state === 'FAILED') {
    errEl.textContent = 'Erro: ' + s.lastError;
    errEl.classList.remove('hidden');
  } else if (!errEl.dataset.transient) {
    errEl.classList.add('hidden');
  }

  const missingKeyBanner = (p && p.credentialStatus === 'missing')
    ? (() => {
        const avail = s.providers.filter(x => x.id !== p.id && x.credentialStatus !== 'missing');
        if (!avail.length) {
          return '<div class="banner error">Nenhum provedor está configurado. Cadastre uma chave de API ou inicie o Ollama local.</div>';
        }
        return '<div class="banner handoff">O provedor <b>' + esc(p.displayName) + '</b> está sem chave. Você pode continuar com: ' +
          avail.map(x => '<button class="secondary switch-avail" data-id="' + esc(x.id) + '" style="display:inline-flex;width:auto;margin:4px 4px 0 0;padding:3px 8px;font-size:11px">Assumir com ' + esc(x.displayName) + '</button>').join('') +
          '</div>';
      })()
    : '';

  const userMsgHtml = s.goal
    ? '<div class="msg user"><div class="msg-role">Você</div>' + esc(s.goal) + '</div>'
    : '';
  const streamHtml = s.streamingText
    ? '<div class="msg assistant"><div class="msg-role">Assistente (gerando...)</div>' + esc(s.streamingText) + '</div>'
    : '';
  const convHtml = (userMsgHtml || (s.conversation || []).length || streamHtml)
    ? '<div class="card"><div class="card-title">Conversa</div>' +
      userMsgHtml +
      (s.conversation || []).map(m => '<div class="msg ' + esc(m.role) + '"><div class="msg-role">' + esc(m.role) + '</div>' + esc(m.content) + '</div>').join('') +
      streamHtml +
      '</div>'
    : '';

  const approvalHtml = s.pendingApproval
    ? '<div class="card"><div class="card-title">Aprovação necessária (' + esc(s.pendingApproval.riskLevel) + ')</div><pre>' +
      esc(s.pendingApproval.summary) + '</pre><div class="btn-row">' +
      (s.pendingApproval.canOpenDiff ? '<button id="diff" class="secondary">Abrir diff</button>' : '') +
      '<button id="ok">Aprovar</button><button id="no" class="danger">Recusar</button></div></div>'
    : '';

  const is503 = s.state === 'FAILED' && /503|high demand|temporarily unavailable/i.test(s.lastError || '');
  const nextAlt = is503 ? s.providers.find(x => x.id !== s.providerId && x.credentialStatus !== 'missing') : null;
  const switch503Btn = nextAlt
    ? '<button id="switch503" class="secondary">Continuar com ' + esc(nextAlt.displayName) + '</button>'
    : '';
  const retryBtn = (s.state === 'FAILED' || s.state === 'CANCELLED') && (s.goal || lastGoal)
    ? '<button id="retry" class="secondary">Tentar novamente</button>' + switch503Btn
    : '';

  document.getElementById('app').innerHTML =
    missingKeyBanner +
    '<div class="card">' +
      '<div class="card-title">Agente</div>' +
      '<label for="p">Provedor</label>' +
      '<select id="p">' + s.providers.map(x => '<option ' + (x.id === p?.id ? 'selected' : '') + ' value="' + esc(x.id) + '">' + esc(x.displayName) + ' (' + esc(x.credentialStatus) + ')</option>').join('') + '</select>' +
      '<label for="m">Modelo</label>' +
      '<select id="m">' + models.map(x => '<option ' + (x.id === s.modelId ? 'selected' : '') + ' value="' + esc(x.id) + '">' + esc(x.displayName) + '</option>').join('') + '</select>' +
      '<div class="btn-row">' +
        '<button id="key" class="secondary">Configurar chave</button>' +
        '<button id="clr" class="secondary">Limpar chave</button>' +
      '</div>' +
      '<label for="f">Fallback (ids separados por vírgula)</label>' +
      '<input id="f" value="' + esc((s.fallbackProviderIds || []).join(',')) + '" placeholder="ex: anthropic,gemini,ollama">' +
      '<label for="g">Tarefa</label>' +
      '<textarea id="g" placeholder="Descreva a tarefa de programação...">' + esc(lastGoal) + '</textarea>' +
      '<div class="btn-row">' +
        '<button id="run"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Executando...' : 'Executar tarefa') + '</button>' +
        (busy ? '<button id="stop" class="danger">Cancelar</button>' : '') +
        retryBtn +
      '</div>' +
    '</div>' +
    approvalHtml +
    convHtml +
    '<div class="card"><div class="card-title">Evidências (' + (s.evidences || []).length + ')</div><pre>' +
      esc((s.evidences || []).join('\\n')) +
    '</pre></div>';

  document.querySelectorAll('.switch-avail').forEach(btn => {
    btn.onclick = () => {
      const targetId = btn.dataset.id;
      const target = s.providers.find(x => x.id === targetId);
      if (target) {
        vscode.postMessage({ type: 'selectProviderModel', providerId: target.id, modelId: target.models?.[0]?.id || '' });
      }
    };
  });
  document.getElementById('p').onchange = () => {
    const q = document.getElementById('p').value;
    const z = s.providers.find(x => x.id === q);
    vscode.postMessage({ type: 'selectProviderModel', providerId: q, modelId: z?.models?.[0]?.id || '' });
  };
  document.getElementById('m').onchange = () => {
    if (p) vscode.postMessage({ type: 'selectProviderModel', providerId: p.id, modelId: document.getElementById('m').value });
  };
  document.getElementById('f').onchange = () => {
    const ids = document.getElementById('f').value.split(',').map(x => x.trim()).filter(Boolean);
    vscode.postMessage({ type: 'setFallbackProviders', providerIds: ids });
  };
  document.getElementById('key').onclick = () => { if (p) vscode.postMessage({ type: 'configureApiKey', providerId: p.id }); };
  document.getElementById('clr').onclick = () => { if (p) vscode.postMessage({ type: 'clearApiKey', providerId: p.id }); };
  document.getElementById('g').oninput = () => { lastGoal = document.getElementById('g').value; };
  document.getElementById('g').onkeydown = (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      if (isBusy(s.state)) {
        showError('Aguarde a resposta atual ou clique em Cancelar. Seu texto foi mantido.', true);
        return;
      }
      document.getElementById('run').click();
    }
  };
  document.getElementById('newTaskBtn').onclick = () => {
    lastGoal = '';
    clearError();
    vscode.postMessage({ type: 'newTask' });
  };
  document.getElementById('run').onclick = () => {
    const g = document.getElementById('g');
    const val = g.value.trim();
    if (!val) {
      showError('Digite uma instrução.', true);
      g.focus();
      return;
    }
    lastGoal = val;
    clearError();
    const fallbacks = document.getElementById('f').value.split(',').map(x => x.trim()).filter(Boolean);
    vscode.postMessage({ type: 'submitTask', goal: val, fallbackProviderIds: fallbacks });
  };
  if (document.getElementById('stop')) {
    document.getElementById('stop').onclick = () => vscode.postMessage({ type: 'cancelTask' });
  }
  if (document.getElementById('retry')) {
    document.getElementById('retry').onclick = () => {
      const val = (s.goal || lastGoal || '').trim();
      if (!val) return;
      clearError();
      const fallbacks = document.getElementById('f').value.split(',').map(x => x.trim()).filter(Boolean);
      vscode.postMessage({ type: 'submitTask', goal: val, fallbackProviderIds: fallbacks });
    };
  }
  if (document.getElementById('switch503') && nextAlt) {
    document.getElementById('switch503').onclick = () => {
      const val = (s.goal || lastGoal || '').trim();
      if (!val) return;
      clearError();
      vscode.postMessage({ type: 'selectProviderModel', providerId: nextAlt.id, modelId: nextAlt.models?.[0]?.id || '' });
      vscode.postMessage({ type: 'submitTask', goal: val, fallbackProviderIds: (s.fallbackProviderIds || []).filter(id => id !== nextAlt.id) });
    };
  }
  if (s.pendingApproval) {
    const diffBtn = document.getElementById('diff');
    if (diffBtn) diffBtn.onclick = () => vscode.postMessage({ type: 'openDiff' });
    document.getElementById('ok').onclick = () => vscode.postMessage({ type: 'approve' });
    document.getElementById('no').onclick = () => vscode.postMessage({ type: 'reject' });
  }

  updateTimer();
  if (timerId) clearInterval(timerId);
  if (isBusy(s.state)) timerId = setInterval(updateTimer, 1000);
}

function showError(msg, transient) {
  const errEl = document.getElementById('errorBanner');
  errEl.textContent = msg;
  errEl.dataset.transient = transient ? '1' : '';
  errEl.classList.remove('hidden');
}

function clearError() {
  const errEl = document.getElementById('errorBanner');
  errEl.dataset.transient = '';
  errEl.classList.add('hidden');
}

window.addEventListener('message', x => {
  if (x.data.type === 'state') {
    s = x.data.state;
    render();
  } else if (x.data.type === 'error') {
    showError(x.data.message, true);
  }
});

vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
  }
}
