# JINN OS — RESEARCH ACTION JCA-INV-001-R2 & JRCB
## Continuidade da Experiência Computacional, Responsividade, Eficiência, Impacto Cognitivo e Especificação do Jinn Responsiveness & Continuity Benchmark (JRCB)

- **Projeto:** Jinn OS (`v0.0.3-alpha` em `Cargo.toml`, arquitetura `x86_64` bare-metal em Rust `#![no_std]`)
- **Arquitetura:** Jinn Continuity Architecture (JCA)
- **Tipo:** Technical Research / Comparative Systems Analysis / Reproducible Benchmark Protocol
- **Data:** 2026-12-04
- **Documentos de referência:** `JCA-INV-001`, [`docs/AUDITORIA_COERENCIA_2026-12.md`](../AUDITORIA_COERENCIA_2026-12.md), [`docs/ENGINEERING_STATUS_AND_LIMITATIONS.md`](../ENGINEERING_STATUS_AND_LIMITATIONS.md), [`docs/benchmarks/JINN_MEMORY_BUDGET.md`](../benchmarks/JINN_MEMORY_BUDGET.md), [`docs/benchmarks/JINN_PERFORMANCE_BASELINE.md`](../benchmarks/JINN_PERFORMANCE_BASELINE.md), [`docs/relatorios/RELATORIO_IMPLEMENTACAO_2026-12-03.md`](../relatorios/RELATORIO_IMPLEMENTACAO_2026-12-03.md)

> **Regra de Integridade Metodológica:** Este documento é estritamente uma investigação técnica comparativa, auditoria arquitetural e especificação de protocolo experimental. **Nenhuma alteração de código é realizada aqui**, **nenhum benchmark é inventado** e **nenhuma capacidade não implementada é declarada como pronta**. Conforme `docs/AUDITORIA_COERENCIA_2026-12.md`, metas em `docs/benchmarks/JINN_MEMORY_BUDGET.md` e `JINN_PERFORMANCE_BASELINE.md` sem execução física automatizada permanecem classificadas como referência/especificação, e não como prova comparativa em hardware real.

---

## 1. Resumo Executivo & Filosofia do Contrato de Responsividade JCA

> **Pergunta central:** *Por que computadores modernos, mesmo equipados com hardware potente, frequentemente não proporcionam uma experiência de utilização proporcional à capacidade de seu hardware — e como um microkernel orientado à prioridade da atividade humana pode estabelecer um contrato mensurável de responsividade?*

A investigação original (`JCA-INV-001`) concentrou-se na recuperação posterior a falhas críticas (*crashes*). Contudo, a frustração cotidiana com computadores modernos começa muito antes de qualquer travamento fatal: ocorre quando sistemas dotados de múltiplos núcleos, SSDs NVMe e dezenas de gigabytes de RAM ainda obrigam o usuário a clicar e esperar, alternar de aba e esperar, ou digitar sob atrasos imprevisíveis.

Há uma distinção arquitetural fundamental entre:
1. **Um sistema operacional que administra recursos de forma cega:** trata CPU, RAM, I/O e largura de banda de maneira indiferente à finalidade humana imediata, permitindo que indexação, atualizações, telemetria e manutenção disputem os mesmos recursos críticos no exato instante da interação.
2. **Um sistema operacional que administra recursos considerando a finalidade humana ativa no momento:** reconhece a atividade interativa em foco como prioritária, impõe orçamentos dinâmicos a tarefas secundárias, degrada efeitos não essenciais antes de comprometer a interação e preserva contexto de trabalho — não apenas bytes em disco.

Dessa filosofia nasce a proposta do **Contrato de Responsividade da JCA**: não uma promessa irreal de que tudo será instantâneo (*hard real-time* sem garantias físicas), mas **compromissos mensuráveis e auditáveis** sobre como o sistema prioriza entrada humana, limita a interferência de segundo plano, comunica atrasos acima de `1,0 s`, contém falhas em Ring 3 e recupera contexto com integridade.

---

## 2. Os 6 Problemas Cotidianos & Impacto Cognitivo/Psicológico

A investigação amplia o escopo de falhas críticas para seis problemas interligados na experiência de uso:

1. **Atualizações e atividades em segundo plano:** indexadores de busca, atualizações cumulativas, verificação antimalware, sincronização em nuvem e tarefas agendadas geram picos de I/O aleatório, contenção no *page cache* e competição por CPU justamente durante trabalho interativo.
2. **Latência de interação:** clicar em uma aba do navegador ou campo de texto não garante resposta imediata. Entre o evento físico e o glifo na tela atuam filas de driver, IPC, *event loop* da aplicação, compilação/GC, *page faults* e composição gráfica.
3. **Imprevisibilidade da resposta (variância `p50` vs. `p99`):** a mesma ação pode responder em `30 ms` na mediana (`p50`) e levar `2.500 ms` no percentil `p99` durante *swap*, GC ou rajada de disco, quebrando a relação causal percebida pelo usuário.
4. **Envelhecimento artificial do hardware / obsolescência induzida por software:** máquinas fisicamente íntegras tornam-se lentas após poucos anos quando o sistema operacional e as aplicações acumulam serviços residentes, runtimes duplicados e requisitos sem orçamento. Conforme analisado criticamente pela Lei de Wirth (*IEEE Computer*, 1995, DOI: `10.1109/2.348001`), parte desse crescimento é legítima (isolamento *Site Isolation*, TLS 1.3, mídia de alta definição), mas outra parte decorre de redundância estrutural e ausência de tetos de consumo.
5. **Consumo crescente de recursos e eficiência:** aumento contínuo de RAM consumida em *idle* e de processos ativos em segundo plano reduz a margem útil do usuário mesmo em equipamentos recentes. Contudo, consumo elevado não deve ser confundido automaticamente com ineficiência sem separar cache liberável, segurança e desperdício.
6. **Falhas e perda de continuidade:** falhas localizadas frequentemente interrompem toda a sessão e impõem ao usuário o custo de reconstruir manualmente seu contexto mental e operacional. Propõe-se neste projeto o termo **"dívida de reconstrução cognitiva"** *(formulação conceitual da JCA, ainda não consagrada como termo padrão na literatura científica)* para descrever o esforço mental necessário para recuperar arquivos, trecho em edição, abas e intenção após uma interrupção ou reinicialização — em diálogo com a literatura estabelecida sobre custo de interrupções (Mark et al., CHI 2008, DOI: `10.1145/1357054.1357072`), frustração computacional (Lazar et al., 2006, DOIs: `10.1080/01449290500196963` e `10.1016/j.intcom.2005.06.001`) e atraso de retomada (*resumption lag* em *Memory for Goals*, Altmann & Trafton, 2002, DOI: `10.1016/S0364-0213(01)00058-1`).

---

## 3. Análise Técnica Profunda (7 Linhas de Investigação)

### Linha I — Latência de Interação (*Input-to-Photon* e *Tab-Switch-to-Typing*)

**Anatomia em navegadores modernos (referência Chromium multiprocesso):**
Na arquitetura do Chromium (`chromium.org/developers/design-documents/multi-process-architecture`), um clique em outra aba seguido de digitação percorre:
1. **SO $\to$ Browser Process (UI Thread):** entrega do evento de entrada e roteamento via Mojo IPC ao processo *Renderer* alvo.
2. **Renderer Main Thread (Blink + V8):** executa o *event loop* principal, JavaScript, recálculo de estilos, layout e *paint*. Tarefas JS longas (`> 50 ms`), coleta de lixo (GC) do V8 ou extensões bloqueiam a fila de entrada e degradam a métrica INP (*Interaction to Next Paint*).
3. **Renderer Compositor Thread (*Impl*):** trata rolagem/animações em paralelo, mas não pode isolar digitação dependente de DOM/JS na *Main Thread* nem evitar *major page faults* se a aba inativa tiver sido paginada para disco/swap.
4. **Viz (GPU Process) $\to$ Compositor do SO:** rasterização e apresentação no *vblank*.

**Comparação com o caminho atual no Jinn OS (`v0.0.3-alpha`):**
No Jinn, o compositor **`Aladdin`** (`aladdin-server`, Ring 3) e o **`Jinn Browser`** (`apps/ola-mundo`, Ring 3) comunicam-se com o kernel por anéis circulares SPSC *lock-free* (`AladdinSharedRings`, Syscalls `89` e `90`) e retângulos de dano (`DirtyRect`), sem driver GPU bare-metal nem engine JIT V8 (o browser usa DOM estático/CSS compacto e `MiniJsRuntime` limitado). Isso elimina a complexidade de múltiplos processos GPU/V8, porém o sistema ainda **não possui** promoção dinâmica de prioridade por evento de entrada nem instrumentação *input-to-photon* automatizada.

**Métricas obrigatórias:** *input-to-response latency*, *input-to-photon latency*, *application launch time*, *tab switching latency*, *UI thread responsiveness*, percentis **`p50`, `p95` e `p99`**, tempo de recuperação pós-pressão de memória e resposta sob carga concorrente.

### Linha II — Atividades em Segundo Plano

Atividades como atualizações, indexação, verificação antimalware, sincronização, telemetria e pré-carregamento competem por IOPS (principalmente leituras/escritas aleatórias pequenas), banda de rede e páginas de RAM. O modelo proposto para a JCA exige:
- **Três categorias de orçamento:** *Crítico de Sistema/Segurança*, *Interativo* e *Manutenção Orçada*.
- **Orçamento dinâmico de CPU/RAM/I/O:** tarefas adiáveis recebem cotas reduzidas quando há atividade interativa recente ou pressão de recursos, preservando uma fração mínima em janelas ociosas para evitar *starvation* indefinido.
- **Preservação de integridade:** segurança, verificação criptográfica e *flush* transacional (`.TMP` $\to$ `.BAK` em FAT32) não são interrompidos no meio de transações atômicas.

### Linha III — Crescimento de Consumo e Obsolescência de Software

Em *A Plea for Lean Software* (*IEEE Computer*, 1995), Wirth criticou a inflação de software frente ao ganho de hardware. Contudo, a análise crítica exige distinguir:
- **Consumo legítimo:** isolamento de processos (*Site Isolation*), `W^X` em tabelas de página, criptografia TLS 1.3 e decodificação multimídia.
- **Consumo evitável:** duplicação de runtimes completos por aplicativo, serviços residentes sem demanda ativa e *polling* periódico ocioso.

**Envelope atual do Jinn OS:** enquanto a especificação de orçamento em `docs/benchmarks/JINN_MEMORY_BUDGET.md` projeta distribuição para `256 MB..4 GB` (com núcleo base + paginação em `4 MB` e compositor em `4 MB`), medições empíricas de boot em QEMU TCG validadas no gate CI (`scripts/ci_qemu_boot.py`) confirmam inicialização bem-sucedida em cenários de `128 MiB` (bloqueante) e `64 MiB` (informativo), e o relatório de navegador/desktop aponta pegada operacional de ~38 MB para o conjunto base em execução controlada — mantendo alvo arquitetural completo abaixo de ~126 MB, sem *overcommit* via JAHA 1.2. *(Nota: medições comparativas lado a lado com distribuições Linux/Windows em hardware físico ainda não foram executadas).*

### Linha IV — Matriz Comparativa entre Sistemas

| Dimensão | Windows (NT / Win 10–11) | Linux (CFS/EEVDF, cgroups v2, PSI, systemd) | macOS (XNU, QoS, App Nap, Compressed Memory) | ChromeOS / Android (`lmkd`, foreground boost) | Oportunidade Jinn (JCA) |
|---|---|---|---|---|---|
| **Escalonamento Interativo** | Foreground Priority Boost + Input Boost + MMCSS (`SystemResponsiveness`) | EEVDF/CFS + `nice` + *slices* `systemd` (varia por distro) | Classes QoS GCD (`User Interactive` na main thread) | Prioridade de app em primeiro plano + despacho isolado | Impulso interativo temporizado na fronteira `Aladdin` $\leftrightarrow$ `scheduler` |
| **Segundo Plano & I/O** | BITS (banda ociosa) + active hours; indexação/antivírus podem contender em disco | `cgroups v2` (`io.weight`, `cpu.weight`); sem política padrão uniforme | App Nap (reduz CPU, timers e I/O de janelas ocultas) + Timer Coalescing | JobScheduler / WorkManager + suspensão de abas | Cotas estáticas/dinâmicas por categoria para tarefas adiáveis |
| **Memória & Pressão** | Memória comprimida + *pagefile* em disco | `zram`/swap + PSI (`/proc/pressure/*`) + `systemd-oomd` | Compressed Memory em RAM antes de SSD swap | PSI + `lmkd` (`ro.lmk.psi_*`) encerrando fundo antes do congelamento | JAHA 1.2 *no-overcommit* + degradação adaptativa antes de OOM |
| **Isolamento & Falhas** | DWM/Explorer reiniciáveis; maioria dos drivers em Ring 0 (UMDF opcional) | Drivers majoritariamente em kernel; Wayland isola clientes gráficos | Microkernel híbrido XNU; DriverKit em espaço de usuário | Sandboxing forte por app/aba; partições A/B | Microkernel Ring 0 mínimo; `Aladdin`, `ola-mundo` e `jhcs-daemon` em Ring 3 |
| **Evidências & Limitações** | Documentação oficial Microsoft Learn; legado amplo de serviços | Documentação Kernel.org; experiência dependente de configuração/distro | Documentação Apple Energy Guide; hardware/ecossistema fechado | Documentação AOSP/Chromium; modelo restrito para desktop genérico | Validado apenas em QEMU TCG até aqui; sem GPU bare-metal, IOMMU ou POSIX completo |

### Linha V — Taxonomia de Falhas & Continuidade

Diferencia-se explicitamente **recuperação de processo** (reinício isolado), **recuperação de sessão** (janelas/estado), **recuperação de documento** (`.TMP` $\to$ `.BAK`) e **recuperação de contexto de trabalho** (posição/histórico/rascunho):

| Cenário | O que falha tecnicamente | Alcance | O que sobrevive | Preservação / Recuperação | Quando pedir confirmação | Quando auto-recuperação é insegura |
|---|---|---|---|---|---|---|
| **App travado** | Loop/bloqueio na UI Ring 3 | Processo e janela da app | Kernel, `Aladdin`, outras apps | Dados já em VFS + rascunho em *autosave* | Antes de forçar encerramento se houver edição não salva | Matar processo no meio de escrita VFS não finalizada |
| **Compositor congelado** | Bloqueio no `aladdin-server` ou anel SPSC saturado | Interface gráfica global | Kernel Ring 0, VFS, rede, shell | Buffers de apps desacopladas | Avisar reinício visual e oferecer shell de emergência | Reiniciar descartando handles sem ressincronizar clientes |
| **Deadlock** | Espera circular de locks/IPC | Tarefas no ciclo | Demais tarefas e núcleos | Snapshot de PIDs/estado para diagnóstico | Ao encerrar tarefa participante do ciclo | Quebrar lock em Ring 0 arbitrariamente |
| **OOM** | Sem quadros livres no Buddy Allocator | Novas alocações | Kernel e tarefas protegidas | Liberação prévia de caches descartáveis | Se exigir fechar documento/aba ativa | Matar app interativa antes de descartar caches frios |
| **Falha de armazenamento/driver** | Erro ATA/AHCI/VirtIO ou driver em falha | Volume ou dispositivo | RAM, UI já carregada, outros volumes | Cópias `.BAK` anteriores em FAT32 | Reportar erro de E/S e pedir destino alternativo | Marcar gravação como concluída após erro ou reativar DMA sem reset (risco sem IOMMU) |
| **Kernel panic** | Violação fatal em Ring 0 (`#DF`/`#PF`/panic) | Sistema inteiro | Apenas o que foi persistido antes | Log serial/RIP + arquivos já commitados | Exibir diagnóstico pós-boot ao usuário | Continuar executando Ring 0 após invariante violado |
| **Reinicialização forçada** | Corte de energia/reset | Estado volátil em RAM | Partições íntegras e tabelas commitadas | Manifesto `.TMP` $\to$ `.BAK` e tabelas DNS/HotRoutes | Oferecer restaurar sessão anterior | Reexecutar automaticamente a ação que gerou crash |
| **Corrupção de dados** | Escrita interrompida sem journaling (ex.: Ext2 experimental) | Arquivo ou metadados afetados | Demais volumes | `.BAK` no FAT32; bloqueio R/W preventivo | Pedir confirmação/verificação antes de montar R/W | Montar volume inconsistente em R/W automático |

### Linha VI — Impacto Cognitivo e Psicológico

Estudos clássicos e empíricos de IHC mostram que:
- Interrupções durante o trabalho aumentam velocidade compensatória ao custo de **maior estresse, frustração, pressão temporal e esforço percebido** (Mark et al., CHI 2008).
- Falhas, congelamentos e lentidão sem explicação consomem tempo produtivo relevante e reduzem o **controle percebido** e a **confiança na automação** (Lazar et al., 2006).
- A **imprevisibilidade** (`p99` muito distante de `p50`) é frequentemente mais danosa que uma espera constante moderada com feedback claro (Nielsen, 1993), pois impede o usuário de prever quando o sistema responderá e provoca cliques repetidos que agravam a fila.
- Após interrupções graves, o usuário acumula **dívida de reconstrução cognitiva** *(proposta conceitual JCA)* ao precisar recompor mentalmente seu contexto de trabalho — alinhada ao custo de reativação de metas em *Memory for Goals* (Altmann & Trafton, 2002).

### Linha VII — Os 7 Diferenciais Arquiteturais da JCA (Mapeados ao Jinn Real)

1. **Interactive Priority Management:**
   - *Problema:* disputa entre apps em foco e tarefas `Normal`.
   - *Mecanismo:* impulso temporizado com decaimento por ticks quando `Aladdin` entrega evento de entrada à janela em foco.
   - *Interface Ring 0 / Ring 3:* sinalização de foco autenticada pelo servidor gráfico (`aladdin-server`) via extensão de syscall de janela/anéis SPSC; kernel aplica decaimento no `scheduler.rs`.
   - *Custos/riscos/conflitos Jinn:* usar `TaskPriority::RealTime` diretamente causaria *starvation* de rede/flush; `SCHED_LOCK` (`IrqSafeSpinLock`) não pode reter operações longas e o impulso deve respeitar *Zero-Idle* sem criar timers periódicos ociosos.
   - *Métricas/testes:* `p95`/`p99` *input-to-photon* sob carga CPU; teste de progresso mínimo de tarefas de fundo.
2. **Resource Budget Manager:**
   - *Problema:* crescimento sem cota por categoria.
   - *Mecanismo:* agrupar `ResourceLimits` (`src/resources.rs`) em classes (*Crítico*, *Interativo*, *Manutenção*) com tetos fixos de páginas, ticks e I/O dentro das arenas estáticas existentes (`MAX_TASKS = 64`).
   - *Custos/conflitos Jinn:* zero alocação dinâmica ilimitada em `.bss`; compatibilizar com `max_cpu_ticks` já usado no selftest do worker CPU-Hog (`src/main.rs`).
   - *Métricas/testes:* adesão ao teto em `128 MiB` e invariante `[JAHA-AUDIT-MEM] Discrepancy: 0 bytes`.
3. **Background Activity Governance:**
   - *Problema:* manutenção/atualizações competindo com digitação.
   - *Mecanismo:* fila adiável controlada em Ring 3 com cotas reduzidas enquanto há atividade de entrada recente, pausando apenas entre transações atômicas VFS.
   - *Conflitos Jinn:* preservar `periodic_flush_check()` no BSP (`idle_task_entry`) para não comprometer integridade de cache FAT32.
   - *Métricas/testes:* comparação de `p99` de tecla com e sem carga de escrita em `/disk`.
4. **Continuity Supervisor:**
   - *Problema:* queda de serviços Ring 3 sem contenção uniforme.
   - *Mecanismo:* generalizar a supervisão já existente para `aladdin-server` (`src/gui.rs`, até 3 reinícios) com *generation token* (`Task.generation`, Syscalls `25`/`58`/`100`) e diagnóstico explícito ao usuário.
   - *Riscos/limitações:* *crash loops* (mitigados por limite de reinícios e backoff); não protege contra falhas em Ring 0.
5. **Session and State Preservation:**
   - *Problema:* perda de contexto de trabalho após reinício.
   - *Mecanismo:* manifesto compacto de sessão em Ring 3 gravado via `.TMP` $\to$ `.BAK` em `/disk/session/` com teto fixo em bytes (corrigindo a ausência de teto global apontada no cache do browser em `AUDITORIA_COERENCIA_2026-12.md:29`).
   - *Métricas/testes:* restauração íntegra após reset forçado no QEMU sem sobrescrever arquivos salvos do usuário.
6. **Adaptive Degradation:**
   - *Problema:* transição abrupta para OOM sob pressão.
   - *Mecanismo:* níveis de pressão lidos via Syscall `88` acionando em Ring 3: (1) simplificação do *frosted glass* SIMD do `Aladdin` para preenchimento sólido, (2) descarte de caches do browser, (3) suspensão de tarefas adiáveis.
   - *Conflitos Jinn:* como grande parte dos buffers do `ola-mundo` reside em `.bss` estático, redução real de RAM física depende de liberar páginas dinâmicas (`sys_alloc_page`/`free`) ou reduzir consumo ativo de CPU/compositor.
7. **Predictable Response Architecture:**
   - *Problema:* ausência de visibilidade de latência e filas.
   - *Mecanismo:* carimbos diferenciais via TSC (`rdtsc` já usado em `src/timer.rs` / `[DIAG-BENCH]`) apenas sob modo de instrumentação JRCB, mantendo *Zero-Idle* (`HLT`) intacto em operação normal.

---

## 4. Especificação Formal do JRCB (*Jinn Responsiveness & Continuity Benchmark*)

O **JRCB** transforma reclamações subjetivas em métricas reproduzíveis sob quatro pilares:
- **01 Responsividade:** latência *input-to-response* e *input-to-photon* (`p50`, `p95`, `p99`).
- **02 Concorrência:** degradação relativa sob CPU, disco, memória ou atualização simultânea.
- **03 Eficiência:** consumo de RAM, IOPS e despertares ociosos para tarefas equivalentes.
- **04 Continuidade:** integridade e tempo de recuperação de processo, sessão e contexto após falhas.

### Os 8 Cenários Experimentais Reproduzíveis

| # | Cenário | Hardware & Perfil | Carga Concorrente | Procedimento & Instrumentação | Métrica & Critério de Aceitação (Meta Experimental) |
|---|---|---|---|---|---|
| **JRCB-1** | Alternância de abas sob pressão de RAM | Host x86_64 comparativo + QEMU Jinn (`128 MiB`/`512 MiB`) | >85% RAM ocupada por múltiplas abas/documentos | Alternar foco e injetar 50 teclas (100 ms); medir via timestamp HID + *screendump*/TSC serial | `tab switching latency` `p50`/`p95`/`p99`; sucesso: `p95 <= 150 ms` sem trava `> 1 s` |
| **JRCB-2** | Digitação durante I/O intenso em disco | Host x86_64 (NVMe/SATA) / QEMU com `disk.img` | Escrita/leitura contínua em armazenamento | Digitar por 60 s sob carga de bloco; medir TSC entrada $\to$ atualização de framebuffer | *Input-to-photon* `p99`; sucesso: aumento `< 2x` vs. baseline ocioso |
| **JRCB-3** | Atualização em segundo plano | Host x86_64 / QEMU rede SLIRP | Download + verificação SHA-256 + escrita `.jpkg` | Editar texto por 120 s durante atualização | *UI responsiveness* `p95`; sucesso: `0` teclas perdidas, `p95 <= 100 ms`, atualização conclui íntegra |
| **JRCB-4** | Abertura de app com CPU saturada | 4 vCPUs / 4 núcleos físicos | 4 threads CPU-bound em prioridade `Normal`/`Background` | Disparar abertura de app 10x; medir disparo $\to$ primeira janela desenhada | *Application launch time* `p50`/`p95`/`p99`; sucesso: `< 2x` do tempo ocioso |
| **JRCB-5** | Rampa de pressão de memória / swap | RAM limitada (`128 MiB` Jinn; cota equivalente host) | Alocação progressiva até 95% da RAM útil | Digitar durante rampa e após liberação | Tempo de recuperação de `p95` e sobrevivência da app em foco; sucesso: recuperação `< 3 s` sem matar app ativa |
| **JRCB-6** | Falha isolada de aplicação | QEMU / Host | App B injeta `abort`/loop infinito enquanto App A edita | Disparar falha em B durante digitação em A; ler log serial e latência em A | Impacto em A e contenção; sucesso: `0` perda em A, B isolada com aviso |
| **JRCB-7** | Falha de serviço com dependências | QEMU | Encerramento forçado de `jhcs-daemon` ou `aladdin-server` | Matar serviço e medir detecção, reinício e estado do cliente | Tempo de recuperação e integridade IPC; sucesso: zero kernel panic, reinício controlado ou degradação informada |
| **JRCB-8** | Reinício inesperado & sessão | QEMU com `disk.img` | Corte abrupto após *checkpoint* de sessão | Reiniciar e auditar manifesto `.TMP` $\to$ `.BAK` e contexto restaurado | Integridade (CRC/bytes) e retomada; sucesso: `0` bytes corrompidos no último *checkpoint* válido |

---

## 5. Diferenciação Crítica, Roadmap & Referências Bibliográficas

### 5.1 Onde o Jinn Pode Diferenciar-se (e Seus Limites Atuais)
- **Vantagens potenciais:** ausência de legado de serviços ocultos, orçamento estático rigoroso (`no-overcommit` JAHA 1.2), isolamento Ring 3 e base *Zero-Idle* tickless validada em QEMU TCG.
- **Limitações honestas:** ausência de drivers de GPU bare-metal e IOMMU (`VT-d`/`AMD-Vi`), suporte restrito de hardware físico real (validações até aqui em QEMU TCG / VirtualBox), e incompatibilidade com aplicações desktop pesadas que dependem de POSIX completo e V8/WebGPU. Melhorias reais só poderão ser reivindicadas após execução física do JRCB e estudos controlados com usuários para hipóteses cognitivas.

### 5.2 Roadmap Gateado
1. **Fase 1 (Instrumentação):** carimbos TSC leves para *input-to-photon* em modo JRCB sem alterar políticas de escalonamento.
2. **Fase 2 (Linha de Base):** coleta `p50`/`p95`/`p99` dos cenários JRCB-1..8 no estado atual e em referências Windows/Linux.
3. **Fase 3 (Protótipos JCA em `wip/`):** implementação incremental dos 7 diferenciais, um por vez, com gate QEMU A–C + JAHA `0 bytes` + preservação *Zero-Idle*.
4. **Fase 4 (Validação Física):** reprodução em silício `x86_64` real.

### 5.3 Referências Bibliográficas
1. **Miller, R. B.** (1968). *Response time in man-computer conversational transactions*. AFIPS '68 (Fall, Part I), pp. 267–277. DOI: `10.1145/1476589.1476628`.
2. **Nielsen, J.** (1993). *Usability Engineering — Response Times: The 3 Important Limits*. Nielsen Norman Group: https://www.nngroup.com/articles/response-times-3-important-limits/
3. **Wirth, N.** (1995). *A Plea for Lean Software*. IEEE *Computer*, 28(2), 64–68. DOI: `10.1109/2.348001`.
4. **Altmann, E. M., & Trafton, J. G.** (2002). *Memory for goals: An activation-based model*. *Cognitive Science*, 26(1), 39–83. DOI: `10.1016/S0364-0213(01)00058-1`.
5. **Lazar, J., Jones, A., & Shneiderman, B.** (2006). *Workplace user frustration with computers: An exploratory investigation of the causes and severity*. *Behaviour & Information Technology*, 25(3). DOI: `10.1080/01449290500196963`.
6. **Lazar, J., Jones, A., Hackley, M., & Shneiderman, B.** (2006). *Severity and impact of computer user frustration: A comparison of student and workplace users*. *Interacting with Computers*. DOI: `10.1016/j.intcom.2005.06.001`.
7. **Mark, G., Gudith, D., & Klocke, U.** (2008). *The Cost of Interrupted Work: More Speed and Stress*. CHI '08, pp. 107–110. DOI: `10.1145/1357054.1357072`.
8. **Linux Kernel Documentation.** *Pressure Stall Information (PSI)* e *cgroups v2*: https://docs.kernel.org/accounting/psi.html e https://docs.kernel.org/admin-guide/cgroup-v2.html
9. **Microsoft Learn.** *Scheduling Priorities*, *MMCSS* e *BITS*: https://learn.microsoft.com/en-us/windows/win32/procthread/scheduling-priorities , https://learn.microsoft.com/en-us/windows/win32/procthread/multimedia-class-scheduler-service , https://learn.microsoft.com/en-us/windows/win32/bits/background-intelligent-transfer-service-portal
10. **Apple Developer Documentation.** *Energy Efficiency Guide for Mac Apps*: https://developer.apple.com/library/archive/documentation/Performance/Conceptual/power_efficiency_guidelines_osx/
11. **Android Open Source Project (AOSP).** *Low Memory Killer Daemon (`lmkd`)*: https://source.android.com/docs/core/perf/lmkd
12. **The Chromium Projects.** *Multi-process Architecture*: https://www.chromium.org/developers/design-documents/multi-process-architecture/
