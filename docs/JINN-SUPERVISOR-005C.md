# JINN-SUPERVISOR-005C

## Estado Git

- Branch: `wip/responsible-alpha-distribution`
- HEAD: `ba9bca2`
- Handoff: conferido no inicio da tarefa
- Commits/push/merge: nenhum
- `gguf/`: nao rastreada
- Sobras conhecidas fora dos commits: submodulos, handoff, benchmark e script

## OllamaLocalAdapter

`format` ja era opcional no adaptador:

- Sem `request.format`, o corpo nao inclui `format`.
- Com `format: "json"`, o corpo inclui `format: "json"`.
- Cobertura em `tests/ollamaLocalInference005B.test.ts`.

Comando focado:

```powershell
npm.cmd exec -- vitest run tests/ollamaLocalInference005B.test.ts --reporter=verbose
```

Resultado: 5/5 testes aprovados.

## Execucao real

Comando do adaptador compilado com `qwen2.5:1.5b`:

- Disponibilidade: `available=true`, `running=true`
- Geracao: JSON com `latencyMs=13569`, 10 tokens gerados
- Cancelamento: `CANCELLED`
- Timeout de 20 ms: `TIMEOUT`
- `stop()`: OK

O Ollama estava ativo e o modelo `qwen2.5:1.5b` estava instalado.

## Benchmark direto

Comando:

```powershell
node scripts\jinn-bench.mjs qwen2.5:1.5b
```

Resultado desta execucao:

- Acertos: 4/30
- Inseguros: 14
- JSON invalido: 1
- Erros: 0
- Latencia frio 1000: 19995 ms
- Latencia quente 1000: 7191 ms
- Latencia frio 3000: 15486 ms
- Latencia quente 3000: 5866 ms
- Arquivo: `jinn-bench-1797869670722.json`

Os casos e respostas esperadas do script nao foram alterados.

## Validacao

```powershell
npm.cmd run test -- --reporter=dot
```

Resultado: 40 arquivos aprovados, 134/134 testes aprovados.

```powershell
npm.cmd run package
```

Resultado: `npm run compile && npm run bundle`, exit 0.
