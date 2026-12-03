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
- [`src/scheduler.rs`](../../src/scheduler.rs#L2145-L2355): `TASK_LIST_MAX_CAPACITY = 64`, `#[repr(C)] pub struct TaskInfoUser` (48 bytes com padding explícito zerado e `const _: () = assert!(size_of::<TaskInfoUser>() == 48)`), `snapshot_task_list` (ordem crescente de PID, inclui `Zombie`/`Completed`, filtra `total_out` e `offset` por UID, libera `SCHED_LOCK` antes de retornar), `filter_task_list_slice`, `audit_user_task_uids_for_ps` e `run_task_list_selftests` (5 testes).
- [`src/syscall.rs`](../../src/syscall.rs#L3290-L3375): `sys_task_list` (valida `capacity <= 64` -> `-EINVAL`, `total_out_ptr`/`out_ptr` -> `-EFAULT` antes de escrever, `checked_mul`, permite `capacity == 0` para consulta de contagem, copia após liberar `SCHED_LOCK`) e despacho `100 => sys_task_list(...)`.
- [`sdk/aladdin-sdk/src/syscall.rs`](../../sdk/aladdin-sdk/src/syscall.rs#L54-L98): `SYS_TASK_LIST = 100`, `SYS_GETUID = 102`, `TaskInfoUser` e wrappers.
- [`apps/aladdin-server/src/main.rs`](../../apps/aladdin-server/src/main.rs#L1059-L1206): comando `ps [offset]` com `PS_PAGE_SIZE = TERM_HISTORY_MAX - 2` (`4`), rodapé `Mostrando A-B de N (UID <uid>). Use: ps <offset>`, tratamento de offset inválido/além do fim, `N=0`, `TODO(terminal-scrollback)`, `TODO(uid-isolation)` e testes unitários.
- [`docs/JINN_ABI_HARDENING_REPORT.md`](../../docs/JINN_ABI_HARDENING_REPORT.md#L160-L176): documentação da syscall 100 e layout de 48 bytes.
- **Commits na branch `wip/item2-sys-task-list`:** `b4b13db`, `0d401e0`, `672db2a`, `23a2835`.

### 3. Como foi validado
- **Compilação CI:** o job `Build kernel, apps, disk, and ISO` passou em todas as 4 iterações (`b4b13db`, `0d401e0`, `672db2a`, `23a2835`).
- **Boot CI (QEMU TCG):** **FALHA** nos cenários A–D em 4 execuções:
  - [Run `47112327659`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47112327659) (`b4b13db`)
  - [Run `47113082868`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47113082868) (`0d401e0`)
  - [Run `47114293904`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47114293904) (`672db2a`)
  - [Run `47115684402`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47115684402) (`23a2835`)
- **Não validado:** execução interativa de `ps` no desktop Aladdin, testes unitários de `aladdin-server` em host (`cargo` ausente no Windows) e leitura dos logs seriais do runner (endpoint `/actions/jobs/{id}/logs` retornou `HTTP 403` sem token).

### 4. Resultado
**FALHA (mantido em `wip/item2-sys-task-list`, fora da `main`).** Build compilou, mas `Run boot scenario` falhou em ~40–54 s nos cenários A–D.

### 5. O que deu errado e causa raiz
- Na 1ª iteração (`b4b13db`), `run_task_list_selftests()` estava posicionado antes do `sched.add_idle_task()`, causando `cnt == 0` no teste de `capacity == 0`.
- Nas iterações 2–4 (`0d401e0`, `672db2a`, `23a2835`), mesmo após mover os testes para depois do spawn das tarefas Ring 3, proteger `is_current_task_user()` antes do `yield_now()` e mover buffers temporários para `alloc::vec!`, os cenários A–D continuaram falhando em ~40–54 s.
- **Hipótese (não confirmada por ausência de acesso aos logs de job do CI):** ou `run_task_list_selftests()` / `audit_user_task_uids_for_ps()` emitiu `"FALHA"` no serial, ou ocorreu falha/triple-fault próximo ao fim de `_start` em `src/main.rs` antes de `READY_MARKER`.

### 6. Riscos remanescentes e pendências
- Branch `wip/item2-sys-task-list` (`23a2835`) requer inspeção do log serial `serial-A.log` / `boot-evidence-A` no GitHub Actions para identificar a linha exata da falha antes de qualquer merge na `main`.
- `TODO(uid-isolation)`: todos os processos Ring 3 executam com UID `1000`.

### 7. Como reproduzir
```bash
git checkout wip/item2-sys-task-list
bash scripts/ci_build.sh
python3 scripts/ci_qemu_boot.py --scenario A --memory 512M --iso jinn.iso --commit 23a2835 --run-url local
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
**SUCESSO.** Escrita em Ext2 desabilitada por padrão; documentação alinhada; cenários A–D verdes no CI e integrados na `main` (`b8012d1`).

### 5. O que deu errado e causa raiz
Nada deu errado no build ou boot.

### 6. Riscos remanescentes e pendências
Executar `cargo test` para `tests/vfs_fat32_ext2_stress_tests.rs` em ambiente Linux para confirmar se algum teste unitário offline de `SimulatedExt2` ou `Ext2Fs` precisa de ajuste para o opt-in explícito.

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
| **2 — `SYS_TASK_LIST=100` + `ps`** | `wip/item2-sys-task-list` (`23a2835`) | [`47115684402`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47115684402) | **FALHA** (Boot A–D) | Não (`wip`) |
| **3 — Ext2 Read-Only Default** | `main` (`b8012d1`) | [`47117477836`](https://github.com/GeovaneEstanislau/Jinn_Project/actions/runs/47117477836) | **SUCESSO** | Sim |

---

## Decisões que dependem de você

1. **Inspeção do log `serial-A.log` do Item 2 (`47115684402`):** baixar o artefato `boot-evidence-A` autenticado no GitHub Actions para confirmar a linha exata da falha em `wip/item2-sys-task-list` (`23a2835`).
2. **Artigos legados (9 arquivos):** decidir se deseja uma passada dedicada apenas para adicionar `<meta name="article:tag">` / `<meta name="article:published_time">` nos 8 artigos antigos e reconstruir `automacao-publicacao-artigos-multiplataforma-jinn.html`.
3. **Broadcast (`BROADCAST_DRY_RUN`):** permanece configurado como `'true'` por padrão no workflow; decidir quando habilitar publicação ativa após revisão visual.
