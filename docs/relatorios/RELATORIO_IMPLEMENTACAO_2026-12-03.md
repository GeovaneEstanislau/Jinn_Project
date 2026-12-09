# Relatório de Implementação — Jinn OS (`2026-12-03`)

Referência de auditoria: [`docs/AUDITORIA_COERENCIA_2026-12.md`](../AUDITORIA_COERENCIA_2026-12.md)

---

## Item 0: Layout dos Artigos, Template Único e Validador

### 1. Objetivo e por que importa
O artigo `web/artigos/gate-ci-qemu-boot-jinn-os.html` foi publicado sem cabeçalho Observatory, sem etiquetas visuais, sem Tailwind CSS, sem tema escuro (`bg-slate-950`) e sem largura máxima de leitura (`max-w-4xl`). A criação de um template único e de um validador automático evita regressões visuais e de metadados em publicações futuras.

### 2. O que foi feito
- **Template único criado:** [`web/templates/artigo.html`](../../web/templates/artigo.html), extraído da identidade visual de `web/artigos/jinn-os-versao-unica-terminal-ring3.html`, com função `render_article_from_template` adicionada em [`web/build_feed.py`](../../web/build_feed.py#L1682-L1729).
- **Artigo reconstruído no lugar:** [`web/artigos/gate-ci-qemu-boot-jinn-os.html`](../../web/artigos/gate-ci-qemu-boot-jinn-os.html) editado sem renomear nem recriar o arquivo.
- **Validador criado:** [`scripts/check_article_layout.py`](../../scripts/check_article_layout.py), verificando `<header>` Observatory, `cdn.tailwindcss.com`, `bg-slate-950`, `max-w-4xl`, pills `rounded-full`, `<meta name="article:tag">`, `<title>`, `description`, `canonical`, `article:published_time`, `og:title` e `/feed.xml`.
- **Integração no CI e broadcast:** adicionado em [`.github/workflows/boot-qemu.yml`](../../.github/workflows/boot-qemu.yml#L26-L31) e [`.github/workflows/broadcast.yml`](../../.github/workflows/broadcast.yml#L77).
- **Commit na `main`:** `c6efc19`.
- **Alternativa descartada:** reescrever os 10 artigos legados fora do padrão sem solicitação explícita; optou-se por listar os arquivos fora do padrão sem alterar artigos antigos lateralmente.

### 3. Como foi validado
- Execução local de `python scripts/check_article_layout.py --all`: `27/37` artigos aprovados, `10` reprovados (antes da reconstrução de `gate-ci-qemu-boot-jinn-os.html`). Os 9 artigos legados restantes fora do padrão são:
  - `web/artigos/automacao-publicacao-artigos-multiplataforma-jinn.html` (sem layout Observatory/Tailwind/max-w-4xl)
  - `web/artigos/arquitetura-tls13-nostd-soberana.html` (sem `article:tag` / `article:published_time`)
  - `web/artigos/compositor-aladdin-zero-gpu-frosted-glass.html` (sem `article:tag` / `article:published_time`)
  - `web/artigos/ecossistema-pacotes-jpkg-offline-shutdown.html` (sem `article:tag` / `article:published_time`)
  - `web/artigos/glassmorphism-simd-e1000-virtualbox.html` (sem `article:tag` / `article:published_time`)
  - `web/artigos/isolamento-drivers-ring3-supervisor-jaha.html` (sem `article:tag` / `article:published_time`)
  - `web/artigos/navegador-web-nativo-microkernel-jinn.html` (sem `article:tag` / `article:published_time`)
  - `web/artigos/post-mortem-pic-eoi-zero-gpu.html` (sem `article:tag` / `article:published_time`)
  - `web/artigos/resiliencia-vfs-multiparticao-fat32-ext2.html` (sem `article:tag` / `article:published_time`)
- Pós-reconstrução: `check_article_layout.py`, `check_claims.py --validate-sitemap` e parsing XML (`rss.xml`, `feed.xml`, `sitemap.xml`) aprovados.
- **CI:** [Run `47110117051`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47110117051) (`Jinn OS QEMU Boot Gate`, `success`), [Run `47110117121`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47110117121) (`Deploy Pages`, `success`), [Run `47110117076`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47110117076) (`Broadcast`, `success`, `BROADCAST_DRY_RUN=true`).

### 4. Resultado
**SUCESSO.** `gate-ci-qemu-boot-jinn-os.html` aprovado em layout, claims e sitemap; CI verde.

### 5. O que deu errado e causa raiz
Nenhum erro na execução final. Apenas o push inicial exigiu `git pull --rebase` porque `origin/main` havia avançado (`229344c`).

### 6. Riscos remanescentes e pendências
9 artigos legados permanecem fora do padrão completo de `check_article_layout.py` (8 apenas por ausência de `article:tag`/`article:published_time` e 1 por layout simples).

### 7. Como reproduzir
```bash
python scripts/check_article_layout.py --all
python scripts/check_claims.py web/artigos/gate-ci-qemu-boot-jinn-os.html --validate-sitemap
```

---

## Item 1: Versão Única do OS (`0.0.3-alpha`)

### 1. Objetivo e por que importa
`Cargo.toml` declarava `0.0.1` enquanto `src/main.rs` e `src/shell.rs` usavam literais `"0.0.3-userspace"`. Centralizar a versão em `Cargo.toml` via `env!("CARGO_PKG_VERSION")` elimina divergência entre manifesto e binário.

### 2. O que foi feito
- Busca prévia com `git grep -nE "0\.0\.3-userspace|KERNEL_VERSION"` em `tools/`, `tests/`, `scripts/`, `.github/workflows/`, `docs/`, `src/`, `apps/`: nenhuma dependência em `scripts/ci_qemu_boot.py` ou workflows sobre a string `0.0.3-userspace`.
- [`Cargo.toml`](../../Cargo.toml#L3): alterado `version = "0.0.1"` para `version = "0.0.3-alpha"`.
- [`src/main.rs`](../../src/main.rs#L47-L49): definido `pub const KERNEL_VERSION: &str = env!("CARGO_PKG_VERSION");` e `pub const KERNEL_CODENAME: &str = "userspace";`, mantendo o formato `Jinn Microkernel v0.0.3-alpha-userspace` no banner de boot (`src/main.rs:112-117`).
- [`src/shell.rs`](../../src/shell.rs#L220-L229): `cmd_uname` e o dispatcher `"uname"` (`src/shell.rs:3245-3253`) passaram a consumir `crate::KERNEL_NAME`, `crate::KERNEL_VERSION` e `crate::KERNEL_CODENAME`.
- **Commit na `main` (fast-forward):** `d7f814a`.

### 3. Como foi validado
- **CI (`wip/item1-version`):** [Run `47110843494`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47110843494) (`Jinn OS QEMU Boot Gate`) — **A (512M), B (512M), C (128M) e D (64M) todos `success`**.
- **Não validado:** boot em hardware real e KVM (runner utilizou QEMU TCG). Memória `[MEM]`/`[JAHA-AUDIT-MEM]` não inspecionada diretamente nos logs protegidos do runner; sem alteração de estruturas de dados no kernel.

### 4. Resultado
**SUCESSO.** Cenários A–D verdes no CI; integrado via fast-forward em `main` (`d7f814a`).

### 5. O que deu errado e causa raiz
Nada deu errado.

### 6. Riscos remanescentes e pendências
As ocorrências históricas em `docs/` (`AUDITORIA_COERENCIA_2026-12.md`, `MARCO_PRIMEIRO_LIMITE_OPERACIONAL.md`, `JINN_WEB_INTERACTIVE_SHELL_AUDIT.md`) documentam o estado anterior e podem ser atualizadas em revisão documental.

### 7. Como reproduzir
```bash
git checkout d7f814a
bash scripts/ci_build.sh
python3 scripts/ci_qemu_boot.py --scenario B --memory 512M --iso jinn.iso --disk disk.img --commit d7f814a --run-url local
```

---

## Item 2: `ps` via `SYS_TASK_LIST = 100` (Ring 3 + Syscall Mínima)

### 1. Objetivo e por que importa
Transferir o comando `ps` para o host Ring 3 (`aladdin-server`) por meio de uma syscall mínima de leitura (`SYS_TASK_LIST = 100`) com validação estrita de ponteiros, isolamento de lock (`SCHED_LOCK` liberado antes de `copy_to_user`) e filtragem por UID no kernel.

### 2. O que foi feito (em `wip/item2-sys-task-list`, NÃO integrado à `main`)
- [`src/scheduler.rs`](../../src/scheduler.rs#L2143-L2218): limite de 64 entradas, `TaskInfoUser` de 48 bytes com padding zerado, filtro por UID antes da paginação e liberação de `SCHED_LOCK` após o snapshot. O autoteste agora contabiliza 13 casos e imprime nome, esperado e obtido em cada falha.
- [`src/syscall.rs`](../../src/syscall.rs#L3290-L3375): valida o limite e os ponteiros, usa `checked_mul`, permite consultar só a contagem com `capacity == 0`, obtém o UID da tarefa corrente e copia o snapshot depois da seção protegida pelo scheduler.
- [`src/main.rs`](../../src/main.rs#L262-L285): imprime resultado do autoteste Ext2 e contagem `SYS_TASK_LIST` no formato `OK (N/N)` ou `FALHA (X/N)`.
- [`src/vfs/ext2.rs`](../../src/vfs/ext2.rs#L1265-L1315): autoteste dentro do kernel tenta escrever em `/ext2/SERVER.TXT` com Ext2 read-only e confirma que os bytes permanecem iguais.
- [`scripts/ci_qemu_boot.py`](../../scripts/ci_qemu_boot.py): exige os marcadores FAT32 e Ext2, falha em `FALHA`, panic, exceção não tratada, triple fault, timeout ou saída antecipada do QEMU e grava JSON de evidência também na saída antecipada.
- [`tests/test_ci_qemu_boot.py`](../../tests/test_ci_qemu_boot.py): seis testes locais de classificação dos logs, incluindo erros fatais e saída prematura.
- [`sdk/aladdin-sdk/src/syscall.rs`](../../sdk/aladdin-sdk/src/syscall.rs): documentação da ABI e das regras de paginação.
- **Commits antecedentes na branch:** `b4b13db`, `0d401e0`, `672db2a`, `23a2835`; o merge local da correção de `main` é `166a535`. As alterações desta continuação ainda aguardam commit e execução no CI.

### Auditoria das oito condições de `SYS_TASK_LIST`
1. **Cópia fora de `SCHED_LOCK`: atendida.** [`src/scheduler.rs`](../../src/scheduler.rs#L2217-L2242) libera o guard ao terminar o snapshot; [`src/syscall.rs`](../../src/syscall.rs#L3337-L3365) copia depois.
2. **Validação prévia dos ponteiros Ring 3: atendida.** [`src/syscall.rs`](../../src/syscall.rs#L3303-L3334) valida `total_out_ptr` e, quando há capacidade, `out_ptr` antes da primeira cópia.
3. **Registro zerado e tamanho fixo: atendida.** [`src/scheduler.rs`](../../src/scheduler.rs#L2146-L2159) inicializa registros com `TaskInfoUser::zeroed()` e contém `assert` de 48 bytes.
4. **Filtro UID antes do offset: atendida.** [`src/scheduler.rs`](../../src/scheduler.rs#L2187-L2214) filtra primeiro e aplica `offset` sobre a lista filtrada.
5. **UID vindo da tarefa corrente: atendida.** [`src/syscall.rs`](../../src/syscall.rs#L3337-L3340) consulta `current_uid_gid()`.
6. **Capacidade limitada a 64: atendida.** [`src/syscall.rs`](../../src/syscall.rs#L3297-L3305) rejeita valores acima do limite antes da alocação.
7. **Multiplicações verificadas: atendida.** [`src/syscall.rs`](../../src/syscall.rs#L3312-L3320) e [`src/syscall.rs`](../../src/syscall.rs#L3343-L3348) usam `checked_mul`.
8. **Documentação da ABI: atendida.** [`src/syscall.rs`](../../src/syscall.rs#L3289-L3296) e [`sdk/aladdin-sdk/src/syscall.rs`](../../sdk/aladdin-sdk/src/syscall.rs#L443-L451) documentam visibilidade, paginação, limite e erros.

### 3. Como foi validado
- **Evidência anterior:** os runs [47112327659](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47112327659), [47113082868](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47113082868), [47114293904](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47114293904) e [47115684402](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47115684402) compilaram, mas a etapa de boot falhou. O diagnóstico serial informado posteriormente confirma `ready=True` nos quatro cenários e falha no autoteste `[TASK-LIST] SYS_TASK_LIST=100 Selftests: FALHA`.
- **Correção anterior da `main`:** a alteração `fa43bda` deixou `SimulatedFat32` com referências a `write_enabled` sem o campo correspondente; `ed6029f` reverteu a edição incompleta e `46345e7` restabeleceu os checks em branches `wip/**`. A `main` passou nos runs [47209928796](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47209928796) (`ci`) e [47209928912](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47209928912) (QEMU A–D).
- **Validação local desta continuação:** `python -m unittest discover -s tests -p "test_ci_qemu_boot.py"` aprovou `6/6`; `python -m py_compile scripts/ci_qemu_boot.py tests/test_ci_qemu_boot.py` aprovou; `git -c core.whitespace=cr-at-eol diff --check` aprovou. `cargo` e `rustc` não estão disponíveis neste Windows.
- **Pendente:** build Rust e testes host no CI, QEMU A–D com o novo teste Ext2 e a automação de `ps`, e inspeção da captura do terminal. Nenhum desses novos comportamentos é declarado validado até a execução.

### 4. Resultado
**PARCIAL (mantido em `wip/item2-sys-task-list`, fora da `main`).** A correção do autoteste e as verificações locais da lógica do gate foram feitas; o build Rust e o novo boot QEMU ainda não foram executados nesta continuação.

### 5. O que deu errado e causa raiz
- O diagnóstico serial informado confirma que os quatro boots chegaram ao marcador de pronto e falharam na linha de autoteste `[TASK-LIST] SYS_TASK_LIST=100 Selftests: FALHA`.
- **Causa provável, não prova de falha na syscall:** o autoteste reutilizava o buffer entre chamadas dos UIDs 1000, 2000 e root; chamadas posteriores sobrescreviam a página antes da asserção do caso UID 1000. O autoteste atualizado usa buffers distintos e relata os resultados individuais; o CI ainda precisa confirmar a correção.
- A revisão estática das oito condições acima não encontrou uma falha real na syscall. A hipótese anterior de boot incompleto/triple-fault está superada pela evidência `ready=True`; isso ainda não substitui execução dinâmica.

### 6. Riscos remanescentes e pendências
- Testar no CI o autoteste real do Ext2 e a interação de `ps` por monitor, e inspecionar `screenshot-B.png` antes de declarar a saída visual confirmada.
- `TODO(uid-isolation)`: todos os processos Ring 3 executam com UID `1000`.

### 7. Como reproduzir
```bash
git checkout wip/item2-sys-task-list
bash scripts/ci_build.sh
python3 scripts/ci_qemu_boot.py --scenario B --memory 512M --iso jinn.iso --disk disk.img --commit <sha> --run-url local --test-ps
```

---

## Item 3: Ext2, Escrita Não Documentada

### 1. Objetivo e por que importa
A auditoria apontou contradição entre a documentação ("Ext2 somente leitura") e o código (`src/vfs/ext2.rs` permitia `write`, `create`, `mkdir`, `remove` com limite de blocos diretos `0..11`).

### 2. O que foi feito
- **Auditoria de dependências:** `git grep` em `src/` e `apps/` confirmou que `keystore` (`apps/ola-mundo/src/wallet.rs`), `navegador` (`apps/ola-mundo/src/main.rs`, apenas leitura de `/ext2/`) e `jhcs` **não dependem** de escrita em Ext2. Os únicos usos de escrita encontrados são testes em `tests/vfs_fat32_ext2_stress_tests.rs` e `tools/elf-tests/tests/disk_image_tests.rs`.
- [`src/vfs/ext2.rs`](../../src/vfs/ext2.rs#L85-L115): adicionado campo `pub write_enabled: bool` inicializado como `false` em `Ext2Fs::new()` e método explícito `pub fn set_write_enabled(&mut self, enabled: bool)`. `write`, `create`, `mkdir` e `remove` retornam `Err(VfsError::ReadOnlyFilesystem)` quando `!self.write_enabled`; `capabilities()` e `statvfs()` refletem `!self.write_enabled`.
- Documentação atualizada: [`docs/JINN_STORAGE_AUDIT_REPORT.md`](../../docs/JINN_STORAGE_AUDIT_REPORT.md#L96-L113), [`README.md`](../../README.md#L53) e [`README.en.md`](../../README.en.md#L53), removendo a alegação de "integridade absoluta" e descrevendo Ext2 como somente leitura por padrão com escrita experimental (blocos diretos `0..11`, sem journaling) apenas via opt-in explícito.
- **Commit na `main` (fast-forward):** `b8012d1`.

### 3. Como foi validado
- **CI (`wip/item3-ext2`):** [Run `47117477836`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47117477836) (`Jinn OS QEMU Boot Gate`) — **A (512M), B (512M), C (128M) e D (64M) todos `success`**.
- **Não validado:** boot em hardware real/KVM e execução de `cargo test` nos testes de estresse Ext2 no host Windows.

### 4. Resultado
**PARCIAL.** Escrita em Ext2 está desabilitada por padrão e os cenários A–D anteriores passaram no CI (`b8012d1`), mas a nova prova de boot no kernel ainda não foi executada.

### 5. O que deu errado e causa raiz
A implementação anterior passou nos boots registrados; o novo autoteste dentro do kernel ainda não foi executado.

### 6. Riscos remanescentes e pendências
Executar os testes host do CI e o autoteste Ext2 real em QEMU. Os testes `SimulatedExt2` validam somente o modelo simulado, não o driver do kernel.

### 7. Como reproduzir
```bash
git checkout b8012d1
bash scripts/ci_build.sh
python3 scripts/ci_qemu_boot.py --scenario B --memory 512M --iso jinn.iso --disk disk.img --commit b8012d1 --run-url local
```

---

## Tabela-Resumo

| Item | Branch / Commit | Run CI | Resultado | Na `main`? |
|---|---|---|---|---|
| **0 — Layout & Template** | `main` (`c6efc19`) | [`47110117051`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47110117051) | **SUCESSO** | Sim |
| **1 — Versão Única `0.0.3-alpha`** | `main` (`d7f814a`) | [`47110843494`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47110843494) | **SUCESSO** | Sim |
| **2 — `SYS_TASK_LIST=100` + `ps`** | `wip/item2-sys-task-list` (continuação pendente) | execuções anteriores falharam no autoteste; nova execução pendente | **PARCIAL** | Não (`wip`) |
| **3 — Ext2 Read-Only Default** | `main` (`b8012d1`) | [`47117477836`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47117477836); novo autoteste pendente | **PARCIAL** | Sim |

---

## Decisões que dependem de você

1. **Inspeção do log `serial-A.log` do Item 2 (`47115684402`):** baixar o artefato `boot-evidence-A` autenticado no GitHub Actions para confirmar a linha exata da falha em `wip/item2-sys-task-list` (`23a2835`).
2. **Artigos legados (9 arquivos):** decidir se deseja uma passada dedicada apenas para adicionar `<meta name="article:tag">` / `<meta name="article:published_time">` nos 8 artigos antigos e reconstruir `automacao-publicacao-artigos-multiplataforma-jinn.html`.
3. **Broadcast (`BROADCAST_DRY_RUN`):** permanece configurado como `'true'` por padrão no workflow; decidir quando habilitar publicação ativa após revisão visual.

---

## Instrumentação do Jinn Browser (continuação)

### O que foi implementado
- Marcadores `BROWSER-PERF`, `BROWSER-MEM` e `BROWSER-TRUNC` no fluxo de navegação Ring 3.
- Medidas de DNS, TCP, TLS, TTFB, recebimento, parse, layout, pintura e total usando `sys_clock_gettime(CLOCK_MONOTONIC)`.
- Protocolo de benchmark para VirtualBox em `docs/benchmarks/BROWSER_PERF_PROTOCOL.md`, com resultados iniciais de smoke test separados e identificados como QEMU TCG.
- Analisador Python em `scripts/parse_browser_perf.py` e teste sintético em `tests/test_parse_browser_perf.py`.

### Validação executada
- `python -m unittest tests/test_parse_browser_perf.py -v`: passou `1/1`; `python -m py_compile` também passou.
- `scripts/run.ps1 -NoRun`: passou com MinGW completo do WinLibs e `RUSTUP_TOOLCHAIN=nightly-x86_64-pc-windows-gnu`; compilou kernel e apps, gerou `disk.img` e `jinn.iso`.
- QEMU TCG 512 MiB/4 vCPU/e1000/user network: bootou, montou FAT32 `/disk` e Ext2 `/ext2`; FAT32 5/5, DNS 16/16, HotRoute 10/10, `SYS_TASK_LIST` 13/13, e navegação HTTPS de duas URLs com HTTP 200. QEMU encerrou com status 0.
- `python scripts/test_jaha_12_integrity.py`: passou com `[JAHA-AUDIT-MEM] ... Discrepancy: 0 bytes`.
- Evidências: `docs/benchmarks/qemu-tcg-browser-perf.log`, `qemu-tcg-browser-perf.json` e `qemu-tcg-browser-perf.md`.

### Medições e limitações
- Uma amostra por URL, não uma campanha de dez execuções e não VirtualBox: `jinn-os.dev.br` total 1650 ms e `example.com` total 673 ms. Etapas e estatísticas completas estão no relatório do analisador; mínimo/mediana/máximo coincidem porque há apenas uma amostra por URL.
- Estruturas medidas: sessão 901.904 B, DOM 758.864 B, layout 101.728 B, CSS 8.344 B, buffer 216.000 B. Frames: 8.520 usados de 124.512 antes/depois das cargas; não há medida independente de RSS nem variação de frames observada nesta amostra.
- Um truncamento `node_text` com limite de 192 foi registrado em `https://jinn-os.dev.br`.
- O relógio monotônico interpola TSC calibrado em relação aos ticks de 10 ms; erro absoluto não foi calibrado. A linha de benchmark usa milissegundos inteiros e pode exibir 0 para duração menor que 1 ms.
- ISO gerada: 14.630.912 bytes, SHA-256 `BB15334EF246F59667D80862B3DE99F76B5A6B33B0634C0903B8174133A645EA`.
- Pendentes: 10 amostras frias/quentes por URL, validação VirtualBox, outros domínios da lista, CI remoto e revisão do estado pré-existente antes de commit/merge. Nada foi enviado à `main`.
