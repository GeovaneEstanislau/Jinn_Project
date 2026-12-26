# JINN-RESPONSIVENESS-002 — Benchmark e Métricas de Desempenho

**Projeto:** Jinn AI Agent Hub  
**Data:** 17/12/2026  

---

## 1. Cenários de Benchmark

Os testes de benchmark medem os caminhos críticos da extensão em ambiente simulado e integrado (Vitest):

1. **Cenário A — Inicialização e Ativação:** Tempo de carga do Extension Host e registro de comandos (< 100 ms).
2. **Cenário B — Início de Tarefa (`startTask`):** Reconhecimento imediato, criação de checkpoint canônico e primeiro estado propagado (< 50 ms).
3. **Cenário C — Execução de Ferramentas & Workspace:** Leitura seletiva de arquivos e detecção O(1) de duplicidade (< 10 ms).
4. **Cenário D — Cancelamento (`AbortController`):** Interrupção imediata de requisições in-flight e backoffs de retry (< 15 ms).
5. **Cenário E — Handoff de Cota (`HANDOFF-001/002`):** Transição de provedores com preservação de contexto e estado de continuidade (< 20 ms).

---

## 2. Metodologia

Medições baseadas em relógios monotônicos de alta precisão (`performance.now()` / `Date.now()`) em suítes automatizadas executadas via Vitest. Nenhum dado sensível ou credencial é registrado ou transmitido.
