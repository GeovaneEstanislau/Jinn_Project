# JINN-SUPERVISOR-INFERENCE-005
## Fase 5 — Local Inference Runtime (`ILocalInference` + `LlamaCppAdapter`)

**Status:** VERIFIED (runtime simulado e build); **execução com modelo real: `UNKNOWN`**.

## 1. Decisão: `llama-server` vs. binding nativo
| Critério | Subprocesso `llama-server` (`127.0.0.1`) | Binding nativo Node (`.node`) |
|---|---|---|
| Empacotamento `.vsix` no Windows | **Simples:** extensão continua 100% JS/TS | **Complexo:** exige ABI/rebuild por versão do Electron/VS Code |
| Isolamento de falha / RAM | Processo separado (`stop()` libera 100% da RAM) | Crash no runtime derruba o Extension Host |
| Segurança | Loopback estrito (`127.0.0.1` / `localhost` / `::1`) | Memória compartilhada com o host |

**Escolha:** subprocesso `llama-server` restrito a loopback, atrás da interface agnóstica `ILocalInference`.

## 2. Arquivos Criados
- [localInference.ts](file:///D:/Projetos/Jinn/extensions/jinn-ai-agent-hub/src/inference/localInference.ts): `ILocalInference`, `LlamaCppAdapter`, `LocalInferenceError` (rejeita hosts não-loopback, verifica binário/modelo, timeout, cancelamento via `AbortSignal`, encerramento limpo `stop()` e erros explícitos).
- [localInferencePhase5.test.ts](file:///D:/Projetos/Jinn/extensions/jinn-ai-agent-hub/tests/localInferencePhase5.test.ts): 4 testes com processo/fetch simulados (sem rede externa, sem modelo real).

## 3. Adaptador Ollama Local (`INFERENCE-005B`)
- **Criado:** [ollamaLocalInference.ts](file:///D:/Projetos/Jinn/extensions/jinn-ai-agent-hub/src/inference/ollamaLocalInference.ts) implementando `ILocalInference`.
  - Loopback estrito: somente `http://127.0.0.1:11434` com `redirect: "error"`.
  - Distingue `SERVICE_STOPPED` de `MODEL_MISSING`; rejeita modelos em nuvem (`CLOUD_MODEL_REJECTED`).
  - `generate()` usa `/api/generate` com `stream: false`, `num_ctx: 4096`, `num_predict`, `temperature`, `format: "json"`, timeout maior para carregamento a frio, cancelamento, detecção de `CONTEXT_OVERFLOW` e sinalização de `truncated: true` (`done_reason === "length"`).
  - `stop()` é no-op (não encerra o serviço Ollama do usuário).
- **Testes simulados:** [ollamaLocalInference005B.test.ts](file:///D:/Projetos/Jinn/extensions/jinn-ai-agent-hub/tests/ollamaLocalInference005B.test.ts) (4 suítes cobrindo todos os cenários simulados).
- **Ignorados:** `gguf/` adicionado em `.gitignore` e `.vscodeignore`.
- **Pendências:** teste real com `qwen2.5:1.5b` e execução real do `llama.cpp` (`FIX-005`) permanecem `UNKNOWN`.

## 4. Próximo Passo
Interrompido ao final da Fase 5B. Aguardando autorização explícita para a **Fase 6 (Local Supervisor)**.
