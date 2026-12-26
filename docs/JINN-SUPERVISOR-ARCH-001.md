# JINN-SUPERVISOR-ARCH-001
## Documento Mestre — Jinn Autonomous Development Supervisor

**Status:** PROPOSED (Aguardando aprovação antes de alterar código)  
**Relação:** Evolução formal de `docs/JINN-CONTINUITY-ARCH-001.md`  
**Alvo inicial:** `D:\Projetos\Jinn\extensions\jinn-ai-agent-hub` (GPL-3.0-or-later)  
**Compatibilidade futura:** Android/Termux e Jinn OS (protocolo JSON independente de linguagem)

---

## 1. Objetivo do Produto

Transformar o `jinn-ai-agent-hub` de um roteador de provedores em um **ambiente de desenvolvimento supervisionado**:

> *O Jinn é responsável pela entrega. Os modelos são recursos utilizados para produzir essa entrega.*

O Supervisor Local (SmolLM) **interpreta, fiscaliza, classifica, identifica inconsistências e prepara instruções de continuidade**. O TypeScript determinístico mantém **execução, integridade, permissões e estado real**.

---

## 2. Estratégia de Modelo e Runtime

### 2.1. Candidatos SmolLM (escolha orientada por benchmark)

| Modelo | Perfil | Papel | Observação |
|---|---|---|---|
| **SmolLM2-135M** | Muito baixo | Não recomendado para supervisão | Limitações severas de idioma e consistência (`IFEval ~29.9%`). |
| **SmolLM2-360M-Instruct** | Compacto (primeiro teste) | Compactação e classificação estruturada | Limitações fora do inglês; testar se atinge meta com prompts controlados. |
| **SmolLM2-1.7B-Instruct** | Intermediário | Supervisão e interpretação | Treinado para *function calling*. |
| **SmolLM3-3B** | Referência multilíngue | Benchmark de qualidade em português | Suporte nativo a PT (`IFEval 76.7%`, `BFCL 92.3%` sem *extended thinking*). |

### 2.2. Runtime e Política de Memória

- **Runtime preferencial:** `llama.cpp` (GGUF quantizado, CPU/AVX2) como processo auxiliar local restrito a `127.0.0.1` — sem obrigar Ollama, Python ou embutir pesos no `.vsix`.
- **Alternativa experimental:** `Transformers.js` em Node.js, atrás da interface agnóstica `ILocalInference`.
- **Orçamentos experimentais iniciais (a medir com RSS real, KV cache e buffers):**
  - Compacto (`SmolLM2 360M Q4`): meta RSS ≤ `512 MB`, contexto `2048` tokens.
  - Intermediário (`SmolLM2 1.7B Q4`): meta RSS ≤ `1.8 GB`, contexto `2048` tokens.
  - Referência (`SmolLM3 3B Q4`): apenas benchmark, não padrão.
- **Modos de memória:** `PINNED` (pesos residentes na sessão), `ADAPTIVE` (padrão de distribuição: descarrega sob pressão de RAM), `ON_DEMAND` (carrega apenas para inferência).

---

## 3. Arquitetura em 4 Camadas

1. **User Intent Engine:** registra solicitação original e gera o contrato de entrega.
2. **Jinn State Engine:** autoridade determinística sobre estado, requisitos, checkpoints, progresso por entregáveis, **Development Timeline** (mtime + size + SHA-256), **Event Journal** (*write-ahead*), **Context Engine** e **Knowledge Base**.
3. **Local Supervisor (SmolLM):** interpreta, fiscaliza desvios, analisa evidências e produz planos de recuperação em JSON estrito.
4. **Execution Gateway:** valida operações pré e pós-execução contra o contrato, permissões, escopo e integridade antes de repassar aos executores (`Gemini`, `Anthropic`, `OpenAI-compatible`, modelos locais).

### 3.1. Estrutura-Alvo no Repositório

```text
extensions/jinn-ai-agent-hub/src/
├── core/
│   ├── contracts/   (RequirementContract, AcceptanceCriteria, TaskSpecification)
│   ├── state/       (JinnStateEngine, TaskState, CheckpointManager, ProgressCalculator)
│   ├── journal/     (EventJournal, EventStore, EventReconciler)
│   ├── timeline/    (DevelopmentTimeline, FileIntegrity, ChangeDetector)
│   ├── context/     (ContextEngine, ContextRetriever, DeterministicCompactor, ContextBudget)
│   ├── knowledge/   (ProjectKnowledgeBase, ArchitectureIndexer, RuleRegistry)
│   └── supervisor/  (LocalSupervisor, SupervisorPolicy, SupervisorDecision, ComplianceChecker, DeviationDetector, RecoveryPlanner)
├── inference/       (ILocalInference, LocalModelManager, LlamaCppAdapter, ModelRegistry, InferenceHealth)
├── execution/       (ExecutionGateway, OperationValidator, PermissionPolicy, ExecutionEvidence)
├── orchestrator/    (agentOrchestrator, AgentRouter, IntelligentProviderRouter — reutilizar existentes)
└── evaluation/      (BenchmarkRunner, SupervisorEvaluator, RecoveryEvaluator, ComplianceEvaluator)
```

> **Regra anti-duplicação:** módulos existentes (`AgentOrchestrator`, `ContinuityManager`, `AgentRouter`, `TaskClassifier`, `IntelligentProviderRouter`, `HANDOFF-001..003`) devem ser auditados e evoluídos, nunca duplicados.

---

## 4. Plano de Implementação (9 Fases com Portões)

| Fase | Entrega | Portão de saída |
|---|---|---|
| 1 | Auditoria e baseline (módulos, testes, build, RAM/CPU/latência) | Baseline reproduzível |
| 2 | Jinn State Engine (contratos, checkpoints atômicos, progresso ponderado) | Recuperação sem LLM |
| 3 | Development Timeline + Event Journal (*write-ahead*, hashes, reconciliação) | Integridade verificável |
| 4 | Context Engine + Knowledge Base (indexação, orçamento de tokens, compactação) | Briefing reproduzível |
| 5 | Local Inference Runtime (`ILocalInference` + `llama.cpp` + GGUF) | Inferência local funcional |
| 6 | Local Supervisor (interpretação, desvios, evidências, recuperação) | Benchmark semântico |
| 7 | Execution Gateway (validação pré/pós, bloqueio de violações) | Violações bloqueadas |
| 8 | Integração e testes de resiliência (429, crash, alteração externa, troca de provedor) | Testes E2E aprovados |
| 9 | Release candidata (UI, docs, segurança, VSIX) | Release candidata |

Cada fase exige: código + testes automatizados + relatório de execução + evidências + atualização de schemas + validação de regressão.

---

## 5. Programa de Avaliação (`JINN-SUPERVISOR-EVAL-001`)

Conjunto inicial proposto de **500 cenários** (separados em *dev / validação / teste final* intocável):

| Indicador | Meta proposta |
|---|---|
| Classificação de operações estruturadas | ≥ 99% |
| Recuperação correta de estados | ≥ 99% |
| Identificação de violações conhecidas | ≥ 95% |
| Aderência aos requisitos em testes controlados | ≥ 95% |
| Recuperação sem perda de eventos confirmados | 100% |

### 5.1. Schema JSON Estrito de Decisão do Supervisor

```json
{
  "task_id": "JINN-001",
  "decision": "BLOCK",
  "confidence": 0.97,
  "violations": [
    {
      "requirement_id": "RF-004",
      "reason": "Public interface was removed",
      "evidence": ["src/api/auth.ts"]
    }
  ],
  "next_action": "REQUEST_CORRECTION",
  "requires_user_approval": false
}
```

Se a evidência ou o schema não puder ser validado, o sistema exige retorno **`UNCERTAIN`** (abstenção segura em vez de alucinação).

---

## 6. Diretrizes Congeladas e Restrições de Repositório

- O **State Engine** é a autoridade sobre o estado real; o **Event Journal** é independente da inferência.
- Timestamps otimizam verificações; **SHA-256** valida integridade.
- O **Supervisor Local** é independente dos executores e não tem autoridade irrestrita sobre ferramentas.
- Os requisitos originais não podem ser modificados silenciosamente.
- Progresso é medido por entregáveis comprovados.
- `localOnly` estrito; núcleo comunitário **GPL-3.0-or-later**.
- Preservar alterações/arquivos *staged* existentes; sem merge na `main`, push ou publicação sem autorização.
- **Próxima ação imediata (Fase 1):** somente auditoria read-only do estado atual do `jinn-ai-agent-hub`.
