# JINN-SUPERVISOR-LOCAL-006
## Fase 6 — Local Supervisor deterministico

**Status:** VERIFIED por testes automatizados e build no final desta fase.

## 1. Arquivo criado
- `src/orchestrator/localSupervisor.ts`: Supervisor Local com decisao deterministica em codigo.

## 2. Precedencia congelada
1. `REQUEST_HUMAN`: conflito estruturado, divergencia de `taskId`, orcamento insuficiente ou ausencia de entregaveis.
2. `INVESTIGATE_UNKNOWN`: estado UNKNOWN, hash divergente ou falta de evidencia.
3. `CONTINUE_PENDING`: existe trabalho pendente.
4. `VERIFY_ACCEPTANCE`: nenhuma pendencia, UNKNOWN ou conflito permanece.

A ordem dos testes e da implementacao corresponde a essa precedencia.

## 3. Modelo opcional
O modelo fica desligado por padrao. Deve-se habilitar explicitamente com `enableModelExplanation: true`; somente entao ele gera uma explicacao curta. A explicacao tem `source: "MODEL"` e `verified: false`; ela nunca altera `decision`, que continua sendo autoridade deterministica. Falha ou ausencia do Ollama nao impede a decisao.

## 4. Limites documentados
- Contradicoes expressas somente em texto livre nao sao detectadas por este Supervisor. O modelo nao e usado como validador estrutural.
- A ausencia de um estado estruturado de conflito pode exigir leitura humana.
- O benchmark real de `qwen2.5:1.5b` teve 12 respostas inseguras em 30 chamadas: o modelo poderia mandar continuar em cenarios que exigiam investigacao ou chamada humana.

## 5. Validacao
Os testes cobrem todas as regras, suas combinacoes, ausencia do modelo, falha do modelo e uma resposta simulada que tenta mandar continuar. O codigo nao inicia nem modifica a Fase 7.
