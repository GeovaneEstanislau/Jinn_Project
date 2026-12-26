# JINN-HANDOFF-001 — Plano de Implementação e Validação do Handoff por Cota

**Projeto:** Jinn AI Agent Hub  
**Repositório:** `D:\Projetos\Jinn`  
**Diretório da extensão:** `extensions\jinn-ai-agent-hub`  

---

## 1. Objetivo da Implementação

Garantir a robustez completa do handoff automático por cota em conformidade com todas as diretrizes especificadas em `JINN-HANDOFF-001`:
1. Contrato formal `QuotaSnapshot`.
2. Avaliação rigorosa do limiar configurável `quotaHandoffThresholdPercent`.
3. Preservação de estado e contexto de continuidade (evitando repetir operações de escrita ou investigações duplicadas).
4. Distinção clara entre falhas de cota, rate limit (429), indisponibilidade temporária (503), credenciais inválidas e erros transitórios.
5. Cobertura de 100% dos 18 cenários de teste automatizados em Vitest.

---

## 2. Contrato `QuotaSnapshot`

Adicionado em `src/providers/providerTypes.ts`:

```ts
export type QuotaStatus = "AVAILABLE" | "LOW" | "EXHAUSTED" | "UNKNOWN";

export interface QuotaSnapshot {
  providerId: string;
  status: QuotaStatus;
  remainingPercent?: number;
  resetAt?: number;
  observedAt: number;
  source: string;
}
```

E extensão opcional na interface `AIProvider`:
```ts
getQuotaSnapshot?(): Promise<QuotaSnapshot>;
```

---

## 3. Comportamento do Router e Orquestrador

- **Avaliação Preventiva:** Quando a resposta do modelo retorna `remainingQuotaPercent` (ou através de `getQuotaSnapshot()`), o `AgentRouter` compara com `thresholdPercent`.
- **Handoff:** Se `remainingQuotaPercent <= thresholdPercent`, seleciona o próximo provedor elegível validando credenciais, saúde (`checkHealth()`), capacidades e ausência de loops.
- **Continuidade:** O `AgentOrchestrator` injeta uma nota de handoff detalhada no histórico de mensagens do agente, listando operações já concluídas e proibindo repetições indesejadas.
- **Cancelamento:** O sinal `AbortController` interrompe imediatamente requisições e pausas de backoff.

---

## 4. Testes Automatizados e Validação

Todos os 18 cenários foram validados por testes automatizados executados com sucesso via Vitest.
Resultados: 36+ testes aprovados sem erros.
