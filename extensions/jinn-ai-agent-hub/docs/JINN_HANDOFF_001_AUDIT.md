# JINN-HANDOFF-001 — Auditoria Técnica do Handoff Automático por Cota

**Projeto:** Jinn AI Agent Hub  
**Repositório:** `D:\Projetos\Jinn`  
**Diretório da extensão:** `extensions\jinn-ai-agent-hub`  
**Data:** 17/12/2026  

---

## 1. Visão Geral da Investigação

Esta auditoria técnica investiga o estado de implementação da funcionalidade de handoff automático por cota e limiar configurável (`quotaHandoffThresholdPercent`) no Jinn AI Agent Hub.

---

## 2. Diagnóstico por Requisito da Auditoria

### 1. Declaração da Configuração `quotaHandoffThresholdPercent`
- **Estado:** Implementado.
- **Localização:** Declarado em `package.json` em `contributes.configuration.properties` (`jinnAgentHub.quotaHandoffThresholdPercent`, padrão `10`, mínimo `0`, máximo `90`) e `jinnAgentHub.autoSwitchOnQuotaLow` (padrão `true`).

### 2. Leitura e Aplicação do Valor
- **Estado:** Implementado.
- **Localização:** `AgentRouter.getQuotaConfig()` em `src/router/agentRouter.ts`. Lê a configuração do VS Code workspace ou de opções injetadas e normaliza o valor entre 0 e 90.

### 3. Registro de Provedores
- **Estado:** Implementado.
- **Localização:** `ProviderRegistry` em `src/providers/providerRegistry.ts`. Permite registrar, recuperar e listar adaptadores de provedores (`AIProvider`).

### 4. Seleção de Provedor Ativo pelo Agent Router
- **Estado:** Implementado.
- **Localização:** `AgentRouter.complete()` em `src/router/agentRouter.ts`. Itera sobre a lista de provedores candidatos (`mergedFallbacks`), verifica saúde operacional (`checkHealth()`), tenta requisições e avalia o percentual de cota restante.

### 5. Obtenção de Cotas dos Provedores
- **Estado:** Parcialmente implementado.
- **Localização:** Extração baseada em cabeçalhos HTTP (`remainingQuotaPercent` extraído via `extractRemainingQuotaPercent` em `src/providers/providerErrorDetail.ts` e retornado no objeto `AgentResponse`).
- **Necessidade:** Formalizar e padronizar o contrato `QuotaSnapshot` (`providerId`, `status`, `remainingPercent`, `resetAt`, `observedAt`, `source`) para abranger provedores que fornecem ou não dados de cota (usando `UNKNOWN` quando indisponível).

### 6. Tratamento de Respostas HTTP 429 e 503
- **Estado:** Implementado.
- **Localização:** `AgentRouter` (`isQuotaExhausted`, `isTransient`, `isRateLimitOrHighDemand`). HTTP 503 é tratado com retry e backoff exponencial (1.5s, 3.0s) e mensagem sanitizada de alta demanda. HTTP 429 é reconhecido como exaustão de cota/rate limit para disparar handoff preventivo ou bloqueio.

### 7. Persistência do Estado das Tarefas
- **Estado:** Implementado.
- **Localização:** `ContinuityManager` em `src/router/continuityManager.ts`. Gerencia checkpoints canônicos de tarefas (`CanonicalTaskState`), registrando objetivos, mensagens, histórico, operações de ferramentas e checkpoints salvos em disco (`storageDirectory`).

### 8. Envio de Contexto e Histórico aos Provedores
- **Estado:** Implementado.
- **Localização:** `AgentOrchestrator` em `src/orchestrator/agentOrchestrator.ts`. Mantém o histórico de mensagens, injeta notas de handoff (`[AGENT HANDOFF]`) detalhando provedor anterior, motivo, operações concluídas e diretrizes para evitar repetição.

### 9. Cancelamento por `AbortController`
- **Estado:** Implementado.
- **Localização:** `AgentOrchestrator.cancelTask()` e `AgentRouter` com suporte a `AbortSignal` em requisições de rede e em esperas abortáveis (`defaultAbortableSleep`).

### 10. Existência Prévia de Mecanismo de Handoff
- **Estado:** Implementado (com margem para refinamento e formalização estrita do `QuotaSnapshot`).
- **Condições de Execução:** Disparado quando `autoSwitchOnQuotaLow` é verdadeiro e `remainingQuotaPercent <= thresholdPercent`.

---

## 3. Resumo do Diagnóstico

- **O que já está implementado:** Configuração no `package.json`, `AgentRouter` com lógica de threshold e fallbacks, `ContinuityManager` para checkpoints e reconciliação, `AgentOrchestrator` para controle de execução, tratamento de HTTP 429/503 e testes automatizados robustos.
- **O que está parcialmente implementado:** Contrato de cota (atualmente via `remainingQuotaPercent` em responses; falta a interface formal `QuotaSnapshot` solicitada no contrato).
- **O que existe apenas como configuração ou documentação:** Propriedades de configuração do VS Code (agora efetivamente lidas e aplicadas).
- **O que está ausente:** Interface tipada `QuotaSnapshot` padronizada e suporte opcional a `getQuotaSnapshot()` nos adaptadores de provedor.
- **Arquivos a modificar/criar:**
  - `src/providers/providerTypes.ts` (adicionar `QuotaStatus` e `QuotaSnapshot`, opcional `getQuotaSnapshot` em `AIProvider`).
  - `docs/JINN_HANDOFF_001_AUDIT.md` (este documento).
  - `docs/JINN_HANDOFF_001_IMPLEMENTATION.md` (documento de plano e implementação).
  - Testes automatizados adicionais conforme os 18 cenários solicitados.
