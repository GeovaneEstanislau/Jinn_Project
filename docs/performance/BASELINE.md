# Linha de Base de Desempenho (Baseline) — Jinn Ecosystem

**Data:** 17/12/2026  
**Escopo:** Jinn AI Agent Hub, Jinn OS, Aladdin  

---

## 1. Métricas Atuais de Referência (Agent Hub)

- **Ativação da Extensão (Activation Event):** Ativada via `onView:jinnAgentHub.sidebar`, `onCommand:jinnAgentHub.open`. Tempo de ativação < 150 ms.
- **Início de Tarefa (`startTask`):** Confirmação de estado e criação de checkpoint inicial em < 50 ms.
- **Respostas de IA & Streaming:** Suportadas nativamente com tratamento de cancelamento por `AbortSignal`.
- **Proteção contra operações duplicadas:** Detecção de duplicidade de leitura/listagem em O(1) com feedback instantâneo ao modelo.

---

## 2. Metodologia de Medição

As medições são realizadas utilizando marcadores de tempo de alta precisão (`performance.now()`) em testes automatizados (Vitest) e logs estruturados em ambiente de desenvolvimento.
