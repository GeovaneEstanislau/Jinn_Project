# JINN-CONTINUITY-ARCH-001
## Arquitetura de Continuidade, Supervisão Autônoma e Orquestração Multiplataforma

**Status:** PROPOSED (Spec before code)  
**Escopo:** `jinn-ai-agent-hub` (VS Code) → Jinn Mobile/Termux → Jinn OS  
**Princípio central:** *O executor pode falhar, ser substituído, perder a conexão ou esgotar sua cota. O estado, as diretrizes e a responsabilidade pela integridade da tarefa permanecem com o Jinn.*

---

## 1. Princípios Arquiteturais

1. **Determinismo antes de IA:** estado, integridade, permissões e checkpoints são responsabilidade do código determinístico (TypeScript / Rust), nunca de um LLM.
2. **Sem dependência obrigatória de Ollama ou modelo local:** a continuidade e a recuperação de tarefas funcionam 100% sem inferência local.
3. **Overhead mínimo e mensurável (nunca "0 MB"):** não prometer consumo nulo de memória; medir e registrar o footprint real de estado, runtime e cache.
4. **Integridade verificável:** timestamp e tamanho atuam como filtros rápidos; **SHA-256** e o **Event Journal** comprovam o estado real do conteúdo.
5. **Progresso baseado em evidências:** porcentagem de conclusão deriva de entregáveis ponderados e verificados, nunca da autodeclaração do executor.
6. **Segurança e privacidade:** gravação atômica, versionamento de schema, exclusão de segredos/tokens/credenciais e retenção configurável.

---

## 2. Componentes da Arquitetura Consolidada

| Componente | Natureza | Responsabilidade |
|---|---|---|
| **Jinn State Engine** | Determinístico | Autoridade sobre tarefas, estados, requisitos, checkpoints e recuperação. |
| **Development Timeline** | Determinístico | Histórico cronológico (`development.jsonl`), timestamps, hashes SHA-256 e alterações por arquivo. |
| **Event Journal** | Determinístico | Log durável *write-ahead* das operações (`TOOL_CALL_PREPARED` → `TOOL_CALL_COMPLETED`) e reconciliação após queda. |
| **Context Engine** | Determinístico | Primeiro nível de compactação: seleciona objetivo, decisões, diffs, erros abertos e próxima ação. |
| **Local Supervisor LLM** | Opcional (sob demanda / residente em sessão) | Interpretação semântica, fiscalização de desvios, validação contra requisitos e geração de *recovery briefings*. |
| **Execution Gateway** | Determinístico | Controla acesso dos executores (Gemini, Claude, OpenAI-compatible, locais) aos arquivos, ferramentas e provedores. |

> **Nota sobre modelos locais:** `Transformers.js`, `ONNX Runtime` e `llama.cpp` não são intercambiáveis. A estratégia inicial recomenda avaliar **`llama.cpp`** com uma interface agnóstica de motor, sem acoplar múltiplos runtimes na v1. O modelo (ex.: `SmolLM 135M/360M`, `Qwen2.5 0.5B`) só deve ser escolhido após benchmarks reais de RAM e latência.

---

## 3. Estrutura Canônica de Diretórios (`.jinn/`)

```text
.jinn/
├── state/
│   ├── current-task.json
│   ├── checkpoints/
│   └── integrity/
├── journal/
│   ├── events/
│   └── manifests/
├── timeline/
│   ├── development.jsonl
│   └── file-history/
├── supervisor/
│   ├── project-profile.json
│   ├── implementation-rules.md
│   ├── requirements.json
│   ├── decisions.json
│   └── recovery-briefings/
└── context/
    ├── project-index.json
    └── task-context/
```

---

## 4. Schemas JSON Versionados (v1)

### 4.1. Checkpoint de Tarefa (`.jinn/state/current-task.json`)

```json
{
  "schema_version": "1.0.0",
  "task_id": "JINN-AGENT-001",
  "goal": "Descrição objetiva da solicitação original",
  "status": "PAUSED",
  "stop_reason": "HTTP_429",
  "stopped_by": {
    "provider": "gemini",
    "model": "example-model",
    "timestamp": "2026-12-21T09:30:00Z"
  },
  "git_state": {
    "branch": "main",
    "head_commit": "d042e8d",
    "dirty": true
  },
  "completed_deliverables": [
    { "id": "req_analysis", "weight": 0.15, "status": "VERIFIED" },
    { "id": "architecture", "weight": 0.20, "status": "VERIFIED" }
  ],
  "pending_deliverables": [
    { "id": "implementation", "weight": 0.35, "status": "PARTIAL" },
    { "id": "tests", "weight": 0.20, "status": "PENDING" },
    { "id": "docs", "weight": 0.10, "status": "PENDING" }
  ],
  "modified_files": [
    {
      "path": "src/orchestrator/agentOrchestrator.ts",
      "last_seen_mtime": "2026-12-21T09:28:12Z",
      "size_bytes": 12345,
      "sha256": "sha256:...",
      "external_change_detected": false
    }
  ],
  "failed_attempts": 2,
  "next_action": "inspect_validation_error"
}
```

### 4.2. Event Journal (Write-Ahead)

Antes da execução:

```json
{
  "schema_version": "1.0.0",
  "event_id": "EVT-000184",
  "seq": 184,
  "task_id": "JINN-AGENT-001",
  "timestamp": "2026-12-21T09:28:10Z",
  "type": "TOOL_CALL_PREPARED",
  "operation": "replace_in_file",
  "target": "src/orchestrator/agentOrchestrator.ts",
  "status": "PENDING"
}
```

Após a execução:

```json
{
  "schema_version": "1.0.0",
  "event_id": "EVT-000185",
  "seq": 185,
  "task_id": "JINN-AGENT-001",
  "timestamp": "2026-12-21T09:28:12Z",
  "type": "TOOL_CALL_COMPLETED",
  "operation": "replace_in_file",
  "target": "src/orchestrator/agentOrchestrator.ts",
  "status": "SUCCESS",
  "result_hash": "sha256:..."
}
```

**Regra de reconciliação:** se existir `TOOL_CALL_PREPARED` sem `TOOL_CALL_COMPLETED` correspondente na retomada, o sistema **não presume sucesso nem falha** — inspeciona o arquivo real, compara o SHA-256 e reconcilia o estado.

---

## 5. Hierarquia de Autoridade e Validação

1. **Nível 1 — Intenção do usuário:** escopo, objetivos e resultados esperados.
2. **Nível 2 — Contrato de implementação:** requisitos, restrições, interfaces e critérios de aceitação.
3. **Nível 3 — Plano aprovado:** etapas, dependências e estratégias.
4. **Nível 4 — Decisões do executor:** escolhas técnicas permitidas dentro dos limites superiores.

**Gate de 4 etapas:**
1. *Pre-execution validation:* bloqueia ou solicita autorização para operações que violem restrições/escopo.
2. *Execution monitoring:* grava eventos no Journal e na Timeline.
3. *Post-execution validation:* verifica hashes, diffs e resultados reais.
4. *Acceptance validation:* compara evidências contra os critérios de aceitação.

O **Local Supervisor LLM** não pode alterar requisitos do usuário para justificar uma entrega inadequada.

---

## 6. Fases de Implementação

| Fase | Entrega | Prioridade |
|---|---|---|
| 1 | State Engine + Checkpoint atômico + Event Journal + integridade (mtime/size/SHA-256) | Crítica |
| 2 | Context Engine determinístico (evolução do `Recovery Step` existente, sem duplicar mecanismos) | Crítica |
| 3 | Recuperação e *handoff* entre provedores com reconciliação | Crítica |
| 4 | Local Supervisor LLM opcional (interface agnóstica, benchmark de `llama.cpp` com modelo compacto) | Alta |
| 5 | Portabilidade para Android / Termux | Média |
| 6 | Especificação Rust e integração futura no Jinn OS (sem assumir `jhcs-rs` pronto antes de validação) | Futuro |

---

## 7. Critérios de Aceitação Obrigatórios

1. **Continuidade:** uma tarefa interrompida (ex.: HTTP 429) é recuperável sem depender do histórico completo da conversa.
2. **Integridade:** o agente não sobrescreve silenciosamente alterações externas feitas após o checkpoint.
3. **Independência:** o sistema preserva, reconcilia e retoma tarefas sem Ollama e sem qualquer LLM local.
