# Arquitetura de Responsividade — Jinn AI Agent Hub

**Subsistema:** `extensions/jinn-ai-agent-hub`  

---

## 1. Princípios Aplicados na Extensão

- **Reconhecimento Imediato:** Comandos de abertura, inicialização de projeto e início de tarefas respondem instantaneamente na interface Webview e Extension Host.
- **Execução Progressiva:** Streaming de respostas e checkpointing assíncrono via `ContinuityManager`.
- **Cancelamento Assíncrono:** Botão Stop aciona `AbortController` cancelando chamadas de rede e backoffs de retry em andamento.
- **Transparência de Estado:** Estados claros (`PLANNING`, `INVESTIGATING`, `EXECUTING`, `WAITING_FOR_APPROVAL`, `COMPLETED`, `CANCELLED`, `FAILED`) sem percentuais fictícios.
