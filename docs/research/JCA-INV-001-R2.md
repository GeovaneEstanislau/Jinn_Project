# JINN OS — RESEARCH ACTION JCA-INV-001-R2
## Reestruturação da Investigação: Continuidade Computacional, Responsividade, Eficiência e Impacto Psicológico

- **Projeto:** Jinn OS (`v0.0.3-alpha` em `Cargo.toml`, arquitetura `x86_64` bare-metal em Rust `#![no_std]`)
- **Arquitetura:** Jinn Continuity Architecture (JCA)
- **Tipo:** Technical Research / Comparative Systems Analysis / Architecture Investigation
- **Prioridade:** Alta
- **Estado:** Research Report (Investigação Pré-Implementação)
- **Data:** 2026-12-04
- **Documento de referência:** `JCA-INV-001` (investigação anterior focada em recuperação após falhas críticas)
- **Referência de coerência do projeto:** [`docs/AUDITORIA_COERENCIA_2026-12.md`](../AUDITORIA_COERENCIA_2026-12.md) e [`docs/ENGINEERING_STATUS_AND_LIMITATIONS.md`](../ENGINEERING_STATUS_AND_LIMITATIONS.md)

> **Nota metodológica de integridade:** Este documento **não** afirma capacidades ainda não implementadas no Jinn OS, **não** inventa resultados de benchmarks ainda não executados e separa explicitamente **fatos documentados/medidos**, **mecanismos internos de sistemas comparados**, **inferências** e **hipóteses arquiteturais**. Nenhuma alteração de código é proposta antes da execução dos protocolos experimentais aqui definidos.

---

## 1. Resumo Executivo

A investigação anterior (`JCA-INV-001`) concentrou-se na recuperação após falhas críticas (*crashes*). Contudo, a perda de produtividade e a frustração cotidiana com computadores modernos iniciam-se muito antes de um travamento fatal: manifestam-se quando hardware abundante (múltiplos núcleos, SSDs NVMe, dezenas de gigabytes de RAM e GPUs dedicadas) entrega interação com atrasos perceptíveis, respostas imprevisíveis, competição silenciosa com tarefas de manutenção e degradação progressiva ao longo do tempo.

Este relatório reestrutura a investigação da **Jinn Continuity Architecture (JCA)** sob seis eixos integrados: (1) latência de interação em navegadores e interfaces gráficas; (2) governança de atividades em segundo plano; (3) crescimento do consumo de recursos e obsolescência induzida por software; (4) comparação técnica entre Windows, Linux, macOS, ChromeOS e Android; (5) taxonomia ampliada de falhas e preservação de contexto; e (6) impacto cognitivo e psicológico da imprevisibilidade e das interrupções.

A partir da análise comparativa e do estado real verificado do Jinn OS (`v0.0.3-alpha` — microkernel `x86_64` com isolamento Ring 3, paginação `W^X`, timer LAPIC *One-Shot* tickless validado em QEMU TCG, compositor Ring 3 `Aladdin` com `AladdinSharedRings` SPSC e contabilidade física JAHA 1.2), o estudo define sete propostas arquiteturais para a JCA e especifica o **Jinn Responsiveness & Continuity Benchmark (JRCB)** com oito cenários experimentais reproduzíveis, instrumentação ponta a ponta (*input-to-photon*) e critérios objetivos de aceitação.

---

## 2. Problema de Pesquisa

A questão central desta investigação é:

> **Por que computadores modernos, mesmo equipados com hardware potente, frequentemente não proporcionam uma experiência de utilização proporcional à capacidade física instalada?**

O usuário final não percebe diretamente filas de escalonamento de CPU, *page faults*, filas de I/O NVMe, trocas de contexto ou contenção de bloqueios no compositor. O usuário percebe sete fenômenos operacionais:
1. Clicar e esperar antes de qualquer reação visual.
2. Digitar em um campo de texto e notar atraso entre a tecla e o glifo.
3. Abrir uma aplicação e aguardar sem saber se o comando foi registrado.
4. Alternar entre janelas ou abas do navegador e enfrentar congelamentos breves.
5. Perder trabalho ou contexto de sessão quando uma falha ocorre.
6. Perceber o equipamento ocupado (ventoinha, disco, lentidão) sem visibilidade da causa.
7. Sentir que um computador fisicamente íntegro torna-se progressivamente mais lento após alguns anos de atualizações de sistema e aplicações.

A hipótese central investigada é que parcela relevante dessa degradação decorre não apenas de limites físicos de hardware, mas de **ausência de prioridade explícita para a interação humana**, **disputa não orçada entre tarefas interativas e manutenção em segundo plano**, **acoplamento entre falhas locais e estado global da sessão** e **crescimento acumulado de serviços e dependências sem teto orçamentário**.

---

## 3. Fundamentação Técnica

### 3.1 Da Latência de CPU à Latência Ponta a Ponta (*Input-to-Photon*)

Um erro comum em avaliações de desempenho de sistemas operacionais é medir apenas tempo de CPU ou *throughput* agregado. Uma requisição de interface pode consumir menos de 1 ms de CPU no kernel e, ainda assim, levar dezenas ou centenas de milissegundos para produzir alteração visível na tela. O caminho crítico completo envolve:

1. **Captura física e interrupção (Hardware $\to$ Ring 0):** varredura do controlador USB/PS2/HID, disparo de IRQ ou polling, leitura do evento pelo driver.
2. **Roteamento de janela e IPC (Ring 0 $\to$ Compositor/Display Server):** identificação da janela com foco e entrega do evento via fila/buffer compartilhado.
3. **Despacho para a aplicação (Compositor $\to$ Processo Cliente):** entrega do evento para o loop de eventos da aplicação alvo.
4. **Processamento lógico da aplicação:** execução de callbacks, scripts (ex.: JavaScript no navegador), alocação/GC, recálculo de estilo e layout.
5. **Submissão e composição gráfica:** rasterização/desenho do buffer do cliente, notificação ao compositor, composição de camadas e apresentação (*swap/present* alinhado ao *vblank* do display).

Em qualquer elo dessa cadeia, uma fila sem limite de tamanho, um bloqueio compartilhado, um *page fault* em memória paginada para disco ou uma tarefa em segundo plano competindo por largura de banda de I/O introduz latência de cauda (*tail latency*, `p95`/`p99`) perceptível ao humano.

### 3.2 Limiares Perceptuais Clássicos

Na literatura de Interação Humano-Computador (IHC), Robert B. Miller (1968, DOI: `10.1145/1476589.1476628`) demonstrou que não existe um único "tempo de resposta ideal": a tolerância humana depende do tipo de transação conversacional (eco de digitação, seleção por apontamento, solicitação de informação ou encerramento de tarefa). Jakob Nielsen (1993) sistematizou três limiares amplamente adotados na engenharia de interfaces:
- **$\le 0{,}1\text{ s}$ (`100 ms`):** limite para sensação de reação instantânea e manipulação direta.
- **$\le 1{,}0\text{ s}$ (`1000 ms`):** limite para manter o fluxo de pensamento contínuo, embora o atraso já seja notado.
- **$> 10\text{ s}$:** limite de manutenção da atenção na tarefa atual; acima desse valor sem retorno explícito, o usuário tende a abandonar ou alternar de contexto.

Em sistemas operacionais modernos, a média (`p50`) frequentemente permanece abaixo de `100 ms`, mas a cauda (`p95`/`p99`) ultrapassa `1 s` ou `10 s` durante rajadas de compilação JIT, *garbage collection*, paginação em disco ou manutenção concorrente — gerando exatamente a percepção de **imprevisibilidade**.

---

## 4. Comparação entre Sistemas Operacionais (Linha IV)

A comparação abaixo baseia-se em documentação oficial e arquitetura documentada de **Windows (NT / Windows 10–11)**, **Linux (kernel 5.x/6.x com cgroups v2 e PSI)**, **macOS (XNU / Grand Central Dispatch / App Nap)**, **ChromeOS** e **Android (10+ com `lmkd` baseado em PSI)**. Nenhuma plataforma é tratada como universalmente superior; cada uma apresenta compromissos distintos.

### 4.1 Windows (Arquitetura NT)

- **Escalonamento e Prioridade:** o escalonador NT utiliza 32 níveis de prioridade (`0..31`), sendo `1..15` dinâmicos e `16..31` de tempo real. Processos em `NORMAL_PRIORITY_CLASS` recebem aumento dinâmico (*Foreground Priority Boost*) quando sua janela vai para o primeiro plano, além de impulsos temporários após conclusão de I/O ou recepção de eventos de entrada (Microsoft Learn, *Scheduling Priorities*). O *Multimedia Class Scheduler Service* (MMCSS) reserva fatias garantidas para fluxos sensíveis a tempo (áudio/vídeo) por meio da chave `SystemResponsiveness`, evitando inanição (*starvation*) completa de tarefas secundárias.
- **Segundo Plano e Atualizações:** o *Background Intelligent Transfer Service* (BITS) utiliza largura de banda ociosa de rede e reduz taxa de transferência automaticamente quando aplicações em primeiro plano demandam rede, respeitando também redes medidas (*metered*) e estados de energia. Apesar disso, operações de atualização cumulativa, indexação de busca e varredura antimalware podem gerar contenção de I/O aleatório em armazenamento ou CPU em máquinas com poucos núcleos ou discos lentos.
- **Memória e Recuperação:** memória virtual paginada com compressão de memória introduzida no Windows 10; reinicialização de shell (`explorer.exe`) e DWM (*Desktop Window Manager*) isolada, mas atualização de sistema frequentemente exige reinicialização completa do kernel.

### 4.2 Linux (Kernel, cgroups v2, PSI e Ambientes Gráficos)

- **Observabilidade de Contenção (PSI):** a partir do kernel Linux 4.20, o subsistema **Pressure Stall Information (PSI)** expõe em `/proc/pressure/{cpu,memory,io}` e por cgroup (`*.pressure`) a fração de tempo de relógio em que ao menos uma tarefa (`some`) ou todas as tarefas não ociosas (`full`) ficam bloqueadas aguardando CPU, memória ou I/O (`kernel.org/doc/html/latest/accounting/psi.html`). Isso substitui heurísticas imprecisas de "uso de CPU" por medição direta de **atraso sofrido pelas tarefas**.
- **Orçamento via cgroups v2:** a hierarquia unificada de cgroups v2 permite proteger conjuntos de trabalho interativos com `memory.low` (proteção *best-effort* contra *reclaim* sob pressão de memória) e atribuir pesos proporcionais de disco com `io.weight` (`1..10000`).
- **Limitações em Desktop:** a experiência varia fortemente conforme distribuição, *init* (`systemd`), compositor (`Wayland` vs. `X11`), escalonador (CFS/EEVDF) e políticas do usuário (por exemplo, habilitação ou não de `systemd-oomd`). Sem configuração explícita de *slices* de usuário e proteção de memória, um processo em segundo plano (como compilação paralela ou indexador) ainda pode degradar a latência interativa.

### 4.3 macOS (XNU, QoS, App Nap e Compressed Memory)

- **Quality of Service (QoS):** o macOS exige/incentiva que tarefas sejam categorizadas em classes explícitas no *Grand Central Dispatch* (GCD): `User Interactive` (thread principal da UI, atualização imediata), `User Initiated`, `Utility` e `Background` (Apple *Energy Efficiency Guide for Mac Apps*).
- **App Nap e Timer Coalescing:** janelas totalmente ocultas ou minimizadas que não executam áudio/download ativo entram em *App Nap*, sofrendo redução de CPU, frequência de timers e I/O; o *Timer Coalescing* agrupa disparos de timers para manter a CPU em estados profundos de economia por mais tempo.
- **Memória Comprimida:** páginas frias são comprimidas em RAM antes de recorrer ao swap em SSD, reduzindo drasticamente a latência de retomada frente a I/O em disco.
- **Limitações:** forte dependência da integração controlada entre hardware Apple e APIs proprietárias; aplicações portadas que não respeitam classes QoS ou desabilitam App Nap podem ainda degradar o sistema.

### 4.4 ChromeOS e Android (Referências Complementares)

- **Android (`lmkd` + PSI):** a partir do Android 10+, o *Low Memory Killer Daemon* (`lmkd`) utiliza monitores PSI no kernel (`ro.lmk.psi_partial_stall_ms`, `ro.lmk.psi_complete_stall_ms`) para detectar *thrashing* real e encerrar processos em segundo plano antes que a interface congele (`source.android.com/docs/core/perf/lmkd`).
- **ChromeOS:** combina isolamento por processo/aba do Chromium com descarte agressivo de abas inativas sob pressão de memória e atualizações A/B em partição paralela para reduzir indisponibilidade percebida durante atualizações.

### 4.5 Matriz Comparativa e Oportunidade para o Jinn OS

| Dimensão | Windows (NT) | Linux (Desktop / cgroups v2) | macOS (XNU) | ChromeOS / Android | Oportunidade Arquitetural Jinn (JCA) |
|---|---|---|---|---|---|
| **Prioridade Interativa** | Foreground Boost + Input Boost + MMCSS | EEVDF/CFS + nice + slices `systemd` (varia por distro) | Classes QoS (`User Interactive` na main thread) | Foco em primeiro plano + `lmkd` orientado a PSI | Prioridade explícita de interação na fronteira `Aladdin` $\leftrightarrow$ `scheduler` |
| **Governança de Segundo Plano** | BITS + janelas ativas de Update | `cgroups v2` (`io.weight`, `cpu.weight`), depende de política | App Nap + Timer Coalescing + QoS `Background` | JobScheduler / WorkManager + limites de fundo | Orçamento dinâmico de CPU/I/O/rede com adiamento sob carga interativa |
| **Pressão de Memória** | Compressão + pagefile | `zram`/`swap` + PSI + `systemd-oomd` | Compressed Memory + swap | PSI + descarte de abas / `lmkd` | JAHA 1.2 *no-overcommit* + degradação controlada por orçamento antes de OOM |
| **Isolamento de Falhas** | DWM/Explorer reiniciáveis; drivers em Ring 0 (exceto UMDF) | Drivers majoritariamente em kernel; Wayland isola clientes | Microkernel híbrido XNU; drivers modernos com DriverKit | Processos isolados por app/aba | Drivers/serviços em Ring 3 (`Aladdin`, `ola-mundo`, `jhcs-daemon`); kernel mínimo |
| **Atualizações** | Reinicialização frequente; contenção possível em disco | Gerenciador de pacotes / ostree (varia) | Atualizações de sistema com reinicialização; apps isolados | Partições A/B (ChromeOS/Android) | Atualizações offline/orçadas sem disputa com sessão ativa (a investigar) |
| **Limitação Principal do Modelo** | Complexidade acumulada e serviços legados | Fragmentação de políticas entre distribuições | Ecossistema fechado em hardware específico | Modelo restritivo para cargas desktop genéricas | Ecossistema inicial (`x86_64`), sem GPU/IOMMU bare-metal nem POSIX completo |

---

## 5. Linha de Investigação I — Latência de Interação

### 5.1 Navegadores: Cenário das Múltiplas Abas e Atraso de Digitação

Considere o cenário proposto: um usuário mantém dezenas de abas abertas em um navegador baseado em Chromium, clica em outra aba e tenta digitar imediatamente em um campo de texto, percebendo atraso até o cursor responder.

Na arquitetura multiprocesso do Chromium (`chromium.org/developers/design-documents/multi-process-architecture`):
- **Browser Process (UI Thread):** recebe o evento do SO e encaminha via Mojo IPC para o processo *Renderer* correspondente.
- **Renderer Main Thread (Blink + V8):** executa o *event loop* principal, JavaScript, recálculo de estilos, layout e *paint*.
- **Renderer Compositor Thread (*Impl*):** mantém uma cópia da árvore de camadas para tratar rolagem e animações sem bloquear no *Main Thread*, exceto quando existem *event listeners* bloqueantes (`touchstart`/`wheel` sem `passive: true`).
- **Viz (GPU Process):** consolida quadros de múltiplos renderers e submete ao compositor do SO.

**Origem diferenciada dos atrasos:**
1. **Causados pelo próprio navegador/página:** fila longa na *Main Thread* do Blink (tarefas JavaScript longas $> 50\text{ ms}$ bloqueando o próximo *paint* e degradando métricas como INP — *Interaction to Next Paint*), ciclos de *Garbage Collection* do V8, recompilação JIT ou extensões injetadas na aba.
2. **Causados pelo sistema operacional/memória:** se a aba inativa teve suas páginas comprimidas ou movidas para *swap* em disco devido à pressão de memória de outras abas/serviços, o clique dispara uma rajada de *major page faults* síncronos para trazer código V8 e DOM de volta à RAM antes mesmo de a *Main Thread* processar a digitação.
3. **Causados por contenção externa:** se indexadores, antivírus ou atualizações saturam a fila de I/O do SSD ou a CPU, os *page faults* e o envio de quadros ao *Viz* sofrem espera adicional.

**Espaço de atuação do Jinn OS:** o kernel não deve alterar a semântica interna do *event loop* do navegador, mas pode (a) atribuir prioridade interativa ao processo da janela em foco e ao compositor `Aladdin`, (b) proteger memória de trabalho recente da sessão ativa contra despejo prematuro, e (c) limitar a taxa de I/O/CPU de processos sem foco visual quando há fila de entrada pendente.

### 5.2 Interface do Sistema Operacional

No estado atual do Jinn OS (`v0.0.3-alpha`), o caminho gráfico já separa responsabilidades entre Ring 0 e Ring 3:
- O compositor **`Aladdin`** executa em Ring 3 (`aladdin-server`), comunicando-se com o kernel por meio de buffers circulares SPSC *lock-free* (`AladdinSharedRings`, Syscalls `89` e `90`) e retângulos de dano (*damage tracking* `DirtyRect`), sem depender de GPU discreta em bare-metal.
- O escalonador do kernel opera em modo **LAPIC *One-Shot* tickless** (validado sob QEMU TCG `-smp 4`), reduzindo interrupções periódicas ociosas e mantendo `0.00%` de CPU ativa em `HLT` durante repouso.
- **Gap atual relevante para a JCA:** embora `AladdinSharedRings` reduza cópias de buffer e o kernel possua `TaskPriority` (`Idle = 0`, `Normal = 1`, `RealTime = 2` em `src/scheduler.rs`), ainda **não existe** promoção dinâmica baseada em evento de entrada humano, orçamento de I/O por categoria de tarefa nem telemetria *input-to-photon* instrumentada em milissegundos/microssegundos.

### 5.3 Métricas Obrigatórias (Protocolo Sem Benchmarks Inventados)

Como ainda não há medições comparativas em hardware físico no Jinn OS, definem-se as métricas obrigatórias que deverão ser coletadas pelo protocolo JRCB (Capítulo 12):
- **Input-to-response latency:** intervalo entre a interrupção/injeção do evento no dispositivo de entrada e o primeiro processamento pela aplicação alvo.
- **Input-to-photon latency:** intervalo total entre o evento físico/sintético de entrada e a efetiva alteração de pixel no *framebuffer* apresentado.
- **Application launch time:** tempo entre o disparo do comando/`spawn` e a primeira renderização útil da janela.
- **Tab switching latency:** tempo entre o clique de alternância de aba/contexto e o primeiro caractere visível digitado na nova aba.
- **UI thread responsiveness:** tempo máximo de bloqueio contínuo do loop de eventos da interface.
- **Percentis `p50`, `p95` e `p99`:** obrigatórios em todas as séries para expor imprevisibilidade de cauda, nunca apenas médias.
- **Tempo de recuperação após pressão de memória:** tempo até retorno de `p95` interativo normal após cessar pressão sintética de RAM.
- **Tempo de resposta sob carga concorrente:** comparação direta das métricas acima com e sem tarefa concorrente de disco/CPU/rede em segundo plano.

---

## 6. Linha de Investigação II — Atividades em Segundo Plano

Sistemas operacionais modernos executam um conjunto amplo de atividades não iniciadas diretamente pelo clique imediato do usuário: atualizações de sistema e aplicações, indexação de arquivos, verificação antimalware em tempo real, sincronização em nuvem, coleta de telemetria diagnóstica, aquecimento de caches e tarefas agendadas.

**Por que competem com o usuário?**
1. **Picos de I/O aleatório e contenção de fila:** varredura de milhares de arquivos pequenos (indexação/antivírus) ou aplicação de pacotes de atualização gera centenas/milhares de operações de metadados e `fsync`, aumentando a latência de leitura/escrita das aplicações interativas na mesma controladora NVMe/SATA.
2. **Pressão no *page cache* e na RAM:** leituras extensas em segundo plano podem poluir o cache de páginas ou consumir memória que desloca páginas ativas de aplicações interativas.
3. **Ausência de orçamento agregado:** muitos agendadores limitam apenas quando a tarefa *inicia* (ex.: "quando ocioso"), mas não aplicam um teto dinâmico contínuo de CPU, IOPS e banda de rede caso o usuário retome a digitação segundos depois.

**Modelo de Orçamento de Recursos Proposto para a JCA:**
- **Categorias explícitas:** (1) *Crítico de Sistema/Segurança* (integridade de VFS, IPC essencial, rede de controle); (2) *Interativo* (compositor, janela em foco, entrada humana); (3) *Manutenção Orçada* (indexação, limpeza, pré-carregamento, sincronização não urgente, atualizações).
- **Orçamento dinâmico e detecção de pressão:** tarefas de *Manutenção Orçada* recebem cotas máximas de CPU (ticks por janela), I/O e banda; ao detectar evento de entrada recente ou pressão de recursos, as cotas reduzem-se dinamicamente sem zerar indefinidamente tarefas de segurança (evitando *starvation* permanente por meio de garantia mínima configurável em janelas ociosas).
- **Respeito à integridade:** operações de `sync` transacional (`.TMP` $\to$ `.BAK` em FAT32 no Jinn) e verificação criptográfica não são interrompidas no meio de uma escrita crítica; o adiamento ocorre entre transações atômicas.

---

## 7. Linha de Investigação III — Consumo de Recursos e Obsolescência de Software

### 7.1 Lei de Wirth e Suas Limitações Metodológicas

Em *"A Plea for Lean Software"* (*IEEE Computer*, fev. 1995, DOI: `10.1109/2.348001`), Niklaus Wirth formulou a observação frequentemente chamada de Lei de Wirth: o software tende a tornar-se mais lento mais rapidamente do que o hardware torna-se mais rápido, citando o contraste entre sistemas de escritório da época que consumiam dezenas de megabytes e o sistema Oberon, construído com pegada de memória ordens de grandeza menor.

**Limitações críticas que impedem usar a Lei de Wirth como prova automática:**
1. **Mudança legítima de requisitos funcionais:** navegadores modernos executam aplicações web completas, decodificam vídeo em alta definição, renderizam tipografia Unicode complexa e mantêm isolamento multiprocesso (*Site Isolation*) ausente nos anos 1990.
2. **Custos reais de segurança e isolamento:** isolar cada origem em processo separado, manter tabelas de página `W^X`, randomizar layout de memória (ASLR) e validar cadeias PKI TLS 1.3 consome RAM e ciclos reais que **não** são "desperdício", mas proteção contra execução remota de código e vazamento entre abas.
3. **Comparações históricas descontextualizadas:** comparar uso bruto de RAM em repouso entre sistemas de épocas diferentes sem normalizar por segurança, cache útil (memória usada como cache liberável não é memória perdida) e capacidade de áudio/vídeo/rede induz a conclusões falsas.

### 7.2 Distinção Entre Consumo Necessário e Obsolescência Evitável

A investigação propõe separar o crescimento de consumo em três parcelas:
- **Parcela Funcional Legítima:** decodificação multimídia, conjuntos de dados do usuário, gráficos de alta resolução.
- **Parcela de Segurança e Isolamento:** separação de processos Ring 3, sandboxing, criptografia forte.
- **Parcela Evitável (Redundância / Ineficiência):** múltiplos runtimes duplicados por aplicação (ex.: empacotar um navegador inteiro por utilitário simples), serviços residentes em segundo plano sem atividade útil do usuário, ausência de liberação de caches frios e *polling* periódico que impede estados ociosos (`HLT`).

No Jinn OS, o orçamento de referência atual visa manter o sistema completo em torno de ~126 MB (meta de arquitetura), e o compositor `Aladdin` + `ola-mundo` já operam em cenários de boot QEMU com `64 MiB` (informativo) e `128 MiB` (bloqueante no gate CI) com contabilidade JAHA 1.2 sem *overcommit*. Evitar que o próprio sistema operacional seja fonte de obsolescência exige: (a) **orçamento declarado por subsistema**, (b) **zero serviços residentes sem justificativa**, e (c) **rejeição de *polling* ocioso** (já demonstrado pelo modo tickless LAPIC em QEMU).

---

## 8. Linha de Investigação VI — Impacto Psicológico e Cognitivo

A frustração computacional é amplamente documentada na literatura de IHC como fenômeno com custo operacional e emocional mensurável:

- **Impacto das interrupções (Mark, Gudith & Klocke, CHI 2008, DOI: `10.1145/1357054.1357072`):** em estudo empírico sobre trabalho interrompido, participantes interrompidos compensaram com maior velocidade ao retomar a tarefa, porém ao custo de **estresse significativamente maior, frustração mais alta, pressão temporal e esforço percebido**.
- **Severidade e causas da frustração (Lazar, Jones & Shneiderman, *Behaviour & Information Technology*, DOI: `10.1080/01449290500196963`; Lazar et al., *Interacting with Computers*, DOI: `10.1016/j.intcom.2005.06.001`):** investigações com usuários em ambiente de trabalho mostraram que congelamentos, lentidão inesperada, perda de trabalho e erros mal explicados consomem fração expressiva do tempo de uso (frequente perda de dezenas de minutos recuperando ou contornando falhas) e elevam o nível de frustração e sensação de impotência.
- **Atraso de retomada (*resumption lag*) na cognição (Altmann & Trafton, *Cognitive Science* 2002, DOI: `10.1016/S0364-0213(01)00058-1`):** o modelo *Memory for Goals* mostra que objetivos ativos decaem na memória de trabalho durante uma interrupção e exigem pistas ambientais e tempo cognitivo de reativação para serem retomados sem erro.

### 8.1 Imprevisibilidade vs. Tempo Absoluto e "Dívida de Reconstrução Cognitiva"

Uma hipótese central desta investigação é que **a variância da latência (imprevisibilidade)** degrada a experiência tanto quanto — ou mais que — o tempo médio de resposta: quando uma mesma ação leva `40 ms` em nove tentativas e `3.500 ms` na décima sem explicação visual, o usuário perde o modelo mental de causalidade e controle (*perceived control*), gerando hesitação e cliques repetidos que agravam a fila.

Propõe-se neste documento a expressão **"dívida de reconstrução cognitiva"** *(conceito proposto pelo projeto JCA, ainda não consagrado como termo padrão na literatura científica)* para descrever o esforço mental acumulado que o usuário precisa pagar após uma falha, congelamento ou reinicialização forçada para reconstruir manualmente quais arquivos estavam abertos, em qual trecho editava, quais abas consultava e o que já havia sido salvo antes da interrupção. Enquanto a recuperação tradicional de arquivos protege apenas bytes em disco, reduzir a dívida de reconstrução cognitiva exige preservar e comunicar o **contexto de trabalho** de forma transparente e verificável.

---

## 9. Taxonomia de Falhas e Continuidade Humana (Linha V)

A continuidade computacional exige distinguir quatro níveis de recuperação, em ordem crescente de valor para o humano:
1. **Recuperação de processo:** reiniciar um binário ou driver isolado em Ring 3 após falha sem derrubar o kernel.
2. **Recuperação de sessão:** restaurar janelas abertas, foco e serviços associados após queda do compositor ou reinicialização.
3. **Recuperação de documento:** preservar conteúdo editado em armazenamento transacional (`.TMP` $\to$ `.BAK`) antes e durante falhas.
4. **Recuperação do contexto de trabalho:** restaurar posição de leitura/cursor, histórico de navegação, estado não destrutivo de formulários e diagnóstico claro do que ocorreu — reduzindo a dívida de reconstrução cognitiva.

### 9.1 Matriz dos 12 Cenários de Falha e Continuidade

| Cenário | O que falha tecnicamente | Alcance da falha | O que continua funcionando | O que pode ser preservado / recuperado | Informação ao usuário & confirmação | Quando recuperação automática é insegura |
|---|---|---|---|---|---|---|
| **1. Aplicação não responde** | Loop infinito, espera bloqueante sem timeout ou contenção na thread de UI em Ring 3 | Processo da aplicação e sua janela | Kernel, compositor `Aladdin`, demais apps Ring 3 | Estado já gravado em VFS; rascunhos em *autosave* | Indicar "(Não responde)" na barra da janela; oferecer aguardar ou encerrar | Matar processo com transação VFS aberta sem *flush* ou sem confirmação quando há dados não salvos |
| **2. Interface gráfica congelada** | Bloqueio no `aladdin-server`, saturação dos anéis SPSC (`AladdinSharedRings`) ou falha de apresentação | Compositor visual e todas as janelas | Kernel Ring 0, VFS, rede, shell/TTY de emergência | Processos Ring 3 desacoplados e seus buffers de estado | Sinalizar reinício do compositor; oferecer fallback para shell/recuperação | Reiniciar compositor descartando contexto de janelas sem ressincronizar handles |
| **3. Serviço indisponível** | Queda ou travamento de daemon Ring 3 (`jhcs-daemon`, rede/DNS) | Clientes dependentes daquele serviço IPC | Kernel, compositor e aplicações independentes | Fila de requisições pendentes e último estado válido | Exibir estado degradado ("serviço indisponível") e modo offline/local | Reenviar operações não idempotentes automaticamente após reconexão |
| **4. Deadlock** | Inversão de ordem de locks ou espera circular entre tarefas IPC | Tarefas envolvidas no ciclo | Núcleos/tarefas fora do ciclo e kernel (com `IrqSafeSpinLock`) | Dump de estado/PIDs envolvidos e estado persistido | Informar processo bloqueado e oferecer encerramento seletivo | Quebrar lock arbitrariamente em Ring 0 ou matar tarefa sem desfazer invariantes compartilhados |
| **5. Pressão extrema de memória** | Esgotamento de quadros livres no Buddy Allocator / heap | Novas alocações em todo o sistema | Tarefas já residentes dentro de suas páginas | Caches descartáveis (ex.: cache de imagens/CSS do browser) | Avisar pressão de memória e redução de caches/abas | Alocar acima do limite sem *no-overcommit* (corromperia invariante JAHA 1.2) |
| **6. OOM (*Out of Memory*)** | Falha irremediável de alocação após liberação de caches | Processo solicitante ou candidato à terminação | Kernel e processos protegidos/críticos | Contexto salvo antes da recusa; log do motivo | Informar qual tarefa foi encerrada/recusada por falta de RAM | Encerrar processo com edição ativa não salva antes de encerrar caches/abas ociosas |
| **7. Falha de armazenamento** | Erro de hardware ATA/AHCI/VirtIO, timeout de setor ou mídia removida | Escritas e leituras no volume afetado | RAM, CPU, UI já carregada e outros volumes saudáveis | Buffers em RAM; cópia `.BAK` intacta em FAT32 | Alertar erro de E/S explícito e sugerir destino alternativo | Retentar escrita indefinidamente ou marcar dado como salvo após erro de hardware |
| **8. Falha de driver** | Exceção ou travamento em driver de dispositivo (em Ring 3 ou Ring 0) | Dispositivo associado (NIC, disco, input) | Demais drivers e subsistemas isolados | Filas pendentes e reinício controlado do driver | Reportar dispositivo reiniciado ou offline | Reativar driver DMA sem resetar descritores/barramento (risco de corrupção de RAM sem IOMMU) |
| **9. Kernel panic** | Violação fatal de invariante em Ring 0 (`panic!` / `#DF` / `#PF` não tratado) | Todo o sistema operacional | Nada após o halt | Último estado previamente persistido em disco; log serial/crash | Exibir tela de erro com RIP/motivo reproduzível | Tentar continuar executando Ring 0 após estado inconsistente |
| **10. Reinicialização forçada** | Corte de energia ou botão reset físico | Sessão volátil completa em RAM | Partições persistentes íntegras (`.BAK` / superbloco) | Arquivos commitados; tabelas DNS/HotRoutes; histórico de sessão | Informar reinício inesperado e oferecer restaurar sessão anterior | Restaurar automaticamente exatamente a operação que causou o travamento/loop |
| **11. Perda de sessão** | Ausência de metadado de contexto após queda de compositor/VM | Estado de janelas, abas e posição de trabalho | Dados brutos salvos em `/disk` | Apenas arquivos persistidos manualmente | Informar que a sessão anterior não pôde ser restaurada | Sobrescrever arquivo novo com snapshot parcial corrompido |
| **12. Corrupção de dados** | Escrita interrompida sem journaling (ex.: Ext2 experimental sem journaling) ou falha de mídia | Arquivo ou metadado de sistema de arquivos | Demais volumes não afetados | Cópia `.BAK` (em FAT32 transacional) ou leitura somente-leitura | Bloquear montagem R/W se houver inconsistência e pedir confirmação | Montar volume potencialmente inconsistente em escrita automática sem verificação (`fsck`) |

---

## 10. Propostas Arquiteturais para a Jinn Continuity Architecture (Linha VII)

Nenhuma das sete propostas abaixo está implementada como subsistema completo hoje; todas partem dos mecanismos reais já existentes no Jinn (`src/scheduler.rs`, `src/interrupts/apic.rs`, `src/memory/`, `AladdinSharedRings`, `src/vfs/`) e especificam fronteiras, custos e conflitos antes de qualquer código.

### 10.1 Interactive Priority Management
- **Problema:** processos interativos (`aladdin-server`, janela em foco, browser durante digitação) competem em igualdade com tarefas `Normal` de fundo (`jhcs-daemon`, indexação ou downloads).
- **Mecanismo arquitetural:** introduzir classe/impulso interativo temporário (*interactive boost* com decaimento por janela de tempo) acionado exclusivamente por eventos de entrada humana entregues pelo driver de input ao compositor `Aladdin` e propagado ao PID da janela em foco.
- **Interfaces com o kernel:** extensão controlada de syscall de foco/janela ou flag em `AladdinSharedRings` permitindo ao compositor informar o PID em foco (validado contra PIDs do mesmo UID ou privilégio de servidor gráfico).
- **Responsabilidades em user space:** `aladdin-server` identifica a janela em foco e eventos recentes de teclado/mouse; não decide escalonamento bruto, apenas sinaliza demanda interativa.
- **Custos e riscos:** risco de *starvation* de tarefas não interativas caso o *boost* seja permanente (mitigado por teto temporal em ticks LAPIC, ex.: janela de `50–100 ms` por evento); possível abuso se qualquer app Ring 3 puder auto-promover-se (mitigado restringindo a sinalização ao servidor gráfico autenticado).
- **Limitações:** não resolve bloqueios internos ao loop de eventos de uma aplicação mal estruturada (ex.: JavaScript síncrono longo).
- **Métricas & testes:** `p95`/`p99` de *input-to-photon* sob carga concorrente de CPU; teste de não-*starvation* garantindo progresso mínimo de tarefas `Normal`/`Idle`.
- **Conflito potencial no Jinn:** `src/scheduler.rs` possui apenas `Idle`, `Normal` e `RealTime`; usar `RealTime` diretamente para UI seria inseguro por poder bloquear threads críticas de rede/flush. Exige nível intermediário ou impulso temporizado dentro de `Normal`.

### 10.2 Resource Budget Manager
- **Problema:** ausência de teto agregado de CPU, memória e I/O por categoria de trabalho permite que tarefas secundárias degradem o orçamento alvo (~126 MB) e saturem o disco/CPU.
- **Mecanismo arquitetural:** estender `ResourceLimits` existente em `src/resources.rs` / `src/scheduler.rs` para agrupar processos em três classes de orçamento (*Sistema Crítico*, *Interativo*, *Manutenção*), com cotas renovadas por época (ex.: fração de ticks CPU, páginas máximas e cotas de operações de bloco).
- **Interfaces com o kernel:** tabela estática limitada por `MAX_TASKS` (`64`), sem alocação dinâmica ilimitada; contabilidade via `ProcessResources` existente e leitura via Syscalls `25`/`88`/`100`.
- **Responsabilidades em user space:** daemons e serviços declaram perfil ou rodam sob orçamento atribuído no spawn; exibem consumo no monitor do sistema.
- **Custos e riscos:** sobrecarga de contabilidade no caminho rápido de I/O e troca de contexto; calibração ruim pode estrangular serviços necessários (ex.: cache DNS).
- **Limitações:** sem IOMMU nem GPU bare-metal, o orçamento não controla DMA de dispositivos externos além das filas do kernel.
- **Métricas & testes:** adesão ao teto por classe sob estresse sintético; variação de `<= 1%` no orçamento de RAM do kernel (`[JAHA-AUDIT-MEM]`).
- **Conflito potencial no Jinn:** `src/scheduler.rs` já possui `max_cpu_ticks` por tarefa (usado no teste de worker CPU-Hog em `src/main.rs:713`); é necessário harmonizar cota por tarefa individual com orçamento por classe para evitar regressão nos selftests existentes.

### 10.3 Background Activity Governance
- **Problema:** atualizações, sincronizações, indexação ou testes em segundo plano disputam I/O e rede com a sessão ativa.
- **Mecanismo arquitetural:** fila de tarefas adiáveis (*deferred background queue*) regida por estado de atividade interativa e pressão de recursos: enquanto há janela ativa de entrada recente ou pressão elevada, tarefas adiáveis executam em ritmo limitado (*throttled*) ou aguardam janela ociosa, sempre entre transações atômicas.
- **Interfaces com o kernel:** consulta de tempo desde último evento de input e pressão de recursos via syscall de leitura (evolução de Syscall `88` / `SystemStatsUser`).
- **Responsabilidades em user space:** daemon coordenador ou agendador de manutenção (ex.: futuro gerenciador `.jpkg`/indexador) respeita a política de adiamento e fraciona lotes de trabalho.
- **Custos e riscos:** atraso excessivo de atualizações de segurança se o usuário mantiver atividade contínua por horas (mitigado por janela máxima de adiamento configurável e progresso mínimo garantido).
- **Limitações:** depende de cooperação das aplicações/daemons de fundo para fracionar lotes, além da limitação de I/O no VFS.
- **Métricas & testes:** latência de digitação `p99` durante atualização/escrita intensa em `/disk` versus sem governança; tempo até conclusão da tarefa de fundo.
- **Conflito potencial no Jinn:** o BSP em `idle_task_entry` (`src/scheduler.rs`) já executa `periodic_flush_check()` e `net::poll_if_needed()`; é crítico nunca adiar o *flush* de integridade do FAT32 a ponto de aumentar perda de dados em queda de energia.

### 10.4 Continuity Supervisor
- **Problema:** falha em um componente Ring 3 (compositor `aladdin-server`, `jhcs-daemon`, futuro driver de usuário) pode deixar a sessão sem resposta ou sem diagnóstico.
- **Mecanismo arquitetural:** supervisor de ciclo de vida em Ring 0/Ring 3 mínimo que monitora batimentos/zumbis (`Zombie`), registra código de saída e motivo, isola recursos órfãos e decide entre reinício controlado (com limite de tentativas, evoluindo o padrão já existente para `aladdin-server` em `src/gui.rs:1553`) ou modo degradado explícito.
- **Interfaces com o kernel:** uso de `collect_zombie`, `res_stat` (Syscall `25`), `SYS_TASK_LIST` (Syscall `100`) e reinício de driver/serviço com *generation token* (padrão já iniciado em `Task.generation` e Syscall `58`).
- **Responsabilidades em user space:** exibir notificação clara da falha localizada e permitir ao usuário confirmar reinício ou salvar contexto restante.
- **Custos e riscos:** *crash loop* se um componente falhar imediatamente após reiniciar (mitigado por backoff exponencial e teto máximo de reinícios).
- **Limitações:** falhas no próprio Ring 0 continuam causando *kernel panic*.
- **Métricas & testes:** tempo de recuperação de componente isolado (*Mean Time to Recovery*); preservação de processos irmãos não afetados.
- **Conflito potencial no Jinn:** `src/gui.rs` já possui um loop de auto-recuperação específico para `aladdin-server` (até 3 tentativas); um supervisor genérico deve unificar esse comportamento sem duplicar lógica.

### 10.5 Session and State Preservation
- **Problema:** após falha ou reinício forçado, a recuperação de arquivos não evita a dívida de reconstrução cognitiva (janelas, posição, histórico e rascunhos se perdem).
- **Mecanismo arquitetural:** manifesto leve de contexto de sessão persistido de forma transacional em FAT32 (`.TMP` $\to$ `.BAK`, mecanismo já validado no Jinn e no Aladdin), com carimbo de integridade (CRC32/SHA-256) e separação estrita entre "rascunho recuperado" e "arquivo salvo pelo usuário".
- **Interfaces com o kernel:** apenas syscalls VFS já existentes (`open`, `write`, `rename`, `sync`). Nenhuma lógica de sessão em Ring 0.
- **Responsabilidades em user space:** `aladdin-server` e aplicações cooperantes (editor, `ola-mundo`) gravam metadados compactos e limitados (teto fixo em disco, sem crescimento ilimitado) em `/disk/session/`.
- **Custos e riscos:** escritas frequentes demais aumentam desgaste de flash e latência de I/O (mitigado por *coalescing* temporal e disparo em mudança relevante de contexto).
- **Limitações:** exige cooperação das aplicações; dados em curso que nunca passaram por *checkpoint* não são recuperáveis após queda de energia.
- **Métricas & testes:** taxa de restauração fiel de janelas/URLs/rascunho após reinicialização forçada no QEMU; zero corrupção do manifesto sob corte simulado (`.TMP`/`.BAK`).
- **Conflito potencial no Jinn:** o browser já mantém cache e histórico em `/disk/browser/` (`apps/ola-mundo/src/browser.rs`), porém sem teto agregado global em disco (`AUDITORIA_COERENCIA_2026-12.md:29`). Qualquer preservação de sessão precisa nascer com teto estrito em bytes.

### 10.6 Adaptive Degradation
- **Problema:** sob pressão severa de memória ou CPU, sistemas sem degradação gradual oscilam abruptamente entre operação normal e travamento/OOM.
- **Mecanismo arquitetural:** níveis discretos de pressão (`Normal` $\to$ `Moderada` $\to$ `Crítica`) com ações progressivas em Ring 3 antes de qualquer OOM: (1) pausar animações/efeitos custosos (ex.: *frosted glass* SIMD no `Aladdin` passando a preenchimento sólido rápido), (2) liberar caches descartáveis (imagens/CSS do browser), (3) suspender atualizações/tarefas de fundo, e somente em último caso recusar novas alocações.
- **Interfaces com o kernel:** exposição de margem livre física e falhas de alocação na syscall de estatísticas (Syscall `88` + contadores JAHA 1.2).
- **Responsabilidades em user space:** `Aladdin` reduz custo de composição e `ola-mundo` descarta slots de cache em `.bss`/VFS quando sinalizado.
- **Custos e riscos:** alteração visual perceptível durante pressão crítica (deve ser acompanhada de indicador discreto de modo econômico/pressão).
- **Limitações:** como o Jinn usa buffers estáticos em `.bss` em vários componentes Ring 3 (ex.: `ola-mundo`), liberar buffers estáticos exige zerar/descartar ou devolver páginas dinâmicas (`sys_alloc_page`/`free`), não apenas `Drop` de heap.
- **Métricas & testes:** latência `p95` de digitação sob `64 MiB` / `128 MiB` com degradação ativa vs. desativada; prevenção de OOM.
- **Conflito potencial no Jinn:** o efeito *frosted glass* SIMD é um diferencial visual do `Aladdin`; sua redução deve ser estritamente condicional à pressão real medida, nunca permanente.

### 10.7 Predictable Response Architecture
- **Problema:** falta de compromissos mensuráveis e visibilidade de filas torna o sistema imprevisível para o usuário.
- **Mecanismo arquitetural:** instrumentação leve de latência (carimbos TSC já disponíveis em `src/timer.rs` e `Syscall 88/97`) no caminho crítico `Input -> Aladdin -> App -> Present`, com limites de profundidade de fila de eventos e aviso transparente quando uma operação exceder o limiar de `1,0 s` (Nielsen).
- **Interfaces com o kernel:** registro opcional de timestamp de entrada (`rdtsc`) na entrega do evento para Ring 3; custo mínimo (uma leitura de registrador/contador).
- **Responsabilidades em user space:** cálculo de histograma/percentis (`p50`, `p95`, `p99`) em ferramentas de benchmark (JRCB) e exibição de feedback imediato em operações lentas.
- **Custos e riscos:** sobrecarga de logging se habilitada em produção contínua; deve usar contadores em memória e só exportar sob demanda de benchmark/diagnóstico.
- **Limitações:** sem clock monotônico sincronizado em hardware físico variado, medições em QEMU TCG medem comportamento relativo de filas/software, não tempos absolutos de silício real.
- **Métricas & testes:** coleta reproduzível de `p50`/`p95`/`p99` em todos os 8 cenários JRCB.
- **Conflito potencial no Jinn:** manter zero impacto no modo *Zero-Idle* (`HLT`): a telemetria não pode introduzir timers periódicos nem acordar núcleos ociosos.

---

## 11. Proposta de Diferenciação Crítica (Onde o Jinn Pode Superar e Onde Não Pode)

### 11.1 Onde a Arquitetura do Jinn Tem Vantagem Estrutural Potencial
1. **Ausência de legado de serviços residentes:** diferente de distribuições desktop gerais e do Windows, o Jinn nasce sem dezenas de serviços de fundo, indexadores ou telemetria acoplados; o orçamento total (~126 MB) e o controle de cada daemon Ring 3 facilitam impor tetos rígidos desde o início.
2. **Isolamento Ring 3 + microkernel mínimo + `Zero-Idle` tickless:** a combinação de falhas contidas em espaço de usuário, ausência de *busy-loop* ocioso e anéis SPSC *lock-free* para o compositor fornece uma base limpa para priorização interativa e degradação adaptativa (ex.: simplificar composição 2D CPU sob pressão).
3. **Contabilidade física explícita (JAHA 1.2 *no-overcommit*):** ao impedir *overcommit* silencioso, o sistema detecta pressão antes de entrar em *swap thrashing* imprevisível.

### 11.2 Limitações Estruturais e Honestas Frente aos Sistemas Estudados
1. **Drivers e hardware real:** Windows, Linux e macOS suportam milhares de controladores NVMe, Wi-Fi, GPU e áudio com aceleração por hardware; o Jinn hoje valida `e1000`, `VirtIO-Net`, `ATA/VirtIO-Blk` em QEMU/VirtualBox e ainda não possui driver GPU bare-metal nem IOMMU (`VT-d`/`AMD-Vi`).
2. **Compatibilidade de aplicações:** aplicações complexas modernas (como Google Chrome completo com V8, WebAssembly e aceleração GPU) não executam hoje no Jinn; o `ola-mundo` (Jinn Browser) suporta HTML/CSS estático e subconjunto JS leve.
3. **O que depende de benchmarks vs. estudos humanos vs. mudanças nas apps:**
   - *Demonstrável por benchmarks (JRCB):* `p50`/`p95`/`p99` de *input-to-photon*, latência sob carga de I/O/CPU concorrente, consumo de RAM em idle e tempo de reinício de serviço Ring 3.
   - *Dependente de estudos com usuários:* redução percebida de frustração, sensação de controle e redução real da dívida de reconstrução cognitiva.
   - *Inviável sem cooperação das aplicações:* eliminar pausas causadas por *event loop* bloqueado dentro de uma aplicação single-thread mal escrita ou *garbage collection* longo de runtimes externos.

> **Conclusão crítica:** Não é tecnicamente válido afirmar que o Jinn é "mais rápido" ou "superior" aos sistemas estabelecidos antes de executar o JRCB em hardware físico equivalente. A oportunidade real de diferenciação está em projetar um sistema operacional cujo contrato arquitetural priorize **previsibilidade, contenção orçamentária e continuidade de contexto**.

---

## 12. Cenários Experimentais Obrigatórios e Benchmark JRCB

Propõe-se o **Jinn Responsiveness & Continuity Benchmark (JRCB)** como bateria padronizada em quatro pilares: **01 Responsividade**, **02 Concorrência**, **03 Eficiência** e **04 Continuidade**. Nenhum valor numérico abaixo é medido ainda; trata-se do protocolo reproduzível a executar após instrumentação.

### Matriz dos 8 Cenários Obrigatórios

| # | Cenário | Hardware de Referência | SOs & Versões Comparadas | Configuração | Carga Concorrente | Procedimento | Instrumentação | Métrica Principal | Resultado Esperado (Hipótese) | Critério de Sucesso |
|---|---|---|---|---|---|---|---|---|---|---|
| **C1** | Alternância entre abas do navegador sob pressão de memória | x86_64 físico equivalente (ex.: 8–16 GB RAM, NVMe) + perfil limitado (128–512 MiB em VM para Jinn) | Windows 11 (24H2), Linux (6.x + systemd/cgroups v2), macOS (15.x), Jinn OS (`0.0.3-alpha` + JCA) | Mesma resolução, sem extensões extras | Múltiplas abas/documentos abertos atingindo >85% da RAM disponível | Alternar para aba/documento inativo e digitar 50 teclas a cada 100 ms | Timestamp de injeção HID + captura de quadro/pixel ou timestamp de *commit* visual | Latência `p50`/`p95`/`p99` até aparecimento do 1º caractere (`tab switching latency`) | Menor variância de cauda em sistemas com proteção de conjunto ativo | `p95` dentro de meta definida (<150 ms no escopo desktop) sem congelamento >1 s |
| **C2** | Digitação em aplicação interativa durante atividade intensa de armazenamento | Mesma máquina física x86_64 (SSD NVMe/SATA) | Windows 11, Linux (cgroups v2 `io.weight`), macOS, Jinn OS | Cache frio limpo antes da rodada | Escrita/leitura sequencial e aleatória intensa no disco alvo | Digitar continuamente em editor/terminal por 60 s enquanto I/O de fundo executa | `rdtsc`/CLOCK_MONOTONIC na entrada e apresentação + `iostat`/PSI | *Input-to-photon* `p50`/`p95`/`p99` e `io.pressure` | Governança/peso de I/O reduz saltos `p99` durante rajadas | `p99` com aumento <2x em relação à linha de base ociosa |
| **C3** | Atualização em segundo plano enquanto o usuário trabalha | Mesma máquina x86_64 | Windows 11 (Windows Update/BITS), Linux (`apt`/`dnf` sob slice), macOS, Jinn OS (fluxo `.jpkg`/manutenção orçada) | Rede limitada controlada (ex.: 50 Mbps) + disco ativo | Download, descompressão, verificação hash e aplicação de pacotes em segundo plano | Executar edição de texto e navegação leve por 120 s durante atualização | Telemetria de entrada, uso de CPU/IO por classe, tempo total da atualização | *UI thread responsiveness* + degradação relativa da latência de tecla | Atualização orçada cede I/O/CPU durante digitação ativa sem abortar | Nenhuma perda de teclas; `p95` interativo <100 ms; atualização conclui sem erro |
| **C4** | Abertura de aplicações com CPU concorrida | Mesma máquina x86_64 (ex.: 4 núcleos) | Windows 11, Linux, macOS, Jinn OS | 4 threads ocupando 100% dos núcleos em prioridade `Normal`/`Background` | Carga CPU-bound saturando todos os núcleos | Disparar abertura de aplicação gráfica/terminal 10 vezes | Timestamp do disparo até primeira janela desenhada | *Application launch time* (`p50`/`p95`/`p99`) | Impulso interativo e cota de fundo aceleram abertura inicial | Abertura em tempo previsível (<2x da linha de base ociosa) |
| **C5** | Pressão de memória e utilização de swap / limites | VM/máquina controlada com teto explícito de RAM | Windows 11, Linux (`zram` + `systemd-oomd`), macOS (Compressed Memory), Jinn OS (`128 MiB` / `64 MiB` JAHA 1.2) | Limite estrito de RAM por perfil | Alocação progressiva até 95% da RAM útil enquanto editor permanece ativo | Manter digitação durante rampa de alocação e após cessar pressão | Contadores de *page fault*/OOM/JAHA + latência de tecla | Tempo de recuperação após pressão + preservação do processo interativo | Degradação adaptativa protege tarefa em foco antes de OOM | Processo em foco sobrevive intacto; recuperação de `p95` em <3 s após alívio |
| **C6** | Falha isolada de uma aplicação | Ambiente de teste controlado (QEMU + host) | Windows 11, Linux (Wayland), macOS, Jinn OS (`Aladdin` Ring 3) | Duas aplicações ativas: editor com rascunho + app defeituosa | Injeção de falha (`abort`/segfault/loop infinito) na app secundária | Disparar falha na app B enquanto digita na app A | Timestamp da falha, logs do supervisor, estado da app A | Impacto na latência da app A e tempo de contenção | Isolamento Ring 3 impede qualquer queda de A ou do compositor | App A mantém 100% do estado e latência normal; B é contida com aviso claro |
| **C7** | Falha de serviço com dependências | QEMU / ambiente controlado | Linux (`systemd`), Windows (SCM), Jinn OS (`jhcs-daemon` / `aladdin-server`) | App cliente conectada ao daemon via IPC | Encerramento forçado (`kill`/fault) do daemon Ring 3 | Derrubar serviço e observar cliente + supervisor | Logs seriais, contadores IPC, tempo até restabelecimento | Tempo de detecção e recuperação do serviço + preservação do cliente | Supervisor reinicia daemon com novo *generation token* ou informa degradação | Cliente não entra em kernel panic nem trava indefinidamente; erro reportado ao usuário |
| **C8** | Recuperação de sessão após reinicialização inesperada | QEMU com disco persistente (`disk.img`) e máquina teste | Windows 11, Linux (GNOME/KDE), macOS, Jinn OS (`Aladdin` + FAT32 `.TMP`/`.BAK`) | Sessão ativa com janelas, documento rascunho e URL aberta | Corte abrupto (`quit`/reset sem `shutdown` limpo) após *checkpoint* | Reiniciar sistema e verificar restauração oferecida | Verificação de integridade do manifesto e conteúdo recuperado | Integridade dos dados recuperados e tempo de retomada do contexto | Manifesto `.TMP` $\to$ `.BAK` preserva última transação válida | 0 bytes corrompidos no manifesto; oferta explícita de restauração ao usuário |

---

## 13. Métricas, Critérios de Aceitação e Contrato de Responsividade JCA

A JCA propõe um **contrato de responsividade** verificável em testes automatizados (sem prometer tempo real estrito *hard real-time*):
1. **Orçamento fechado:** nenhum subsistema pode crescer sem teto estático ou cota registrada; o footprint total do sistema deve permanecer auditável por `[JAHA-AUDIT-MEM]` (`Discrepancy: 0 bytes`).
2. **Repouso proporcional (*Zero-Idle*):** na ausência de trabalho ativo ou timers armados, núcleos ociosos devem permanecer em `HLT` sem *polling* periódico desperdiçado.
3. **Prioridade e transparência:** interações humanas recebem precedência orçada sobre manutenção adiável; operações que ultrapassem `1,0 s` devem exibir estado de progresso explícito.
4. **Contenção local e recuperação honesta:** falhas em Ring 3 devem ser contidas sem derrubar o kernel nem corromper transações VFS (`.TMP` $\to$ `.BAK`), distinguindo sempre rascunho recuperado de arquivo salvo.

---

## 14. Roadmap de Investigação e Implementação (Não Implementar Antes de Medir)

1. **Fase 1 — Instrumentação e Linha de Base (sem alterar escalonador):** adicionar medição *input-to-photon* via TSC (`rdtsc`) e logs estruturados apenas em modo de benchmark JRCB no Jinn OS (QEMU TCG e hardware físico piloto).
2. **Fase 2 — Execução Comparativa Inicial:** rodar os cenários C1–C8 em máquinas de referência Windows/Linux e nos cenários aplicáveis do Jinn OS, publicando `p50`/`p95`/`p99` reais sem interpolações.
3. **Fase 3 — Prototipação Isolada em Branches `wip/`:** implementar e validar individualmente (a) impulso interativo temporizado em `src/scheduler.rs`, (b) classes de orçamento em `ResourceLimits`, e (c) degradação adaptativa no `Aladdin`.
4. **Fase 4 — Validação de Regressão:** cada mecanismo só entra na `main` com gate QEMU A–C verde, invariante JAHA `0 bytes discrepancy`, preservação do modo *Zero-Idle* e melhoria comprovada no JRCB.

---

## 15. Referências Bibliográficas

1. **Miller, R. B.** (1968). *Response time in man-computer conversational transactions*. Proceedings of the December 9–11, 1968, Fall Joint Computer Conference (AFIPS '68 Fall, Part I), pp. 267–277. DOI: `10.1145/1476589.1476628`.
2. **Nielsen, J.** (1993). *Usability Engineering* (cap. *Response Times: The 3 Important Limits*). Academic Press / Nielsen Norman Group: https://www.nngroup.com/articles/response-times-3-important-limits/
3. **Wirth, N.** (1995). *A Plea for Lean Software*. IEEE *Computer*, Vol. 28, No. 2, pp. 64–68. DOI: `10.1109/2.348001`.
4. **Altmann, E. M., & Trafton, J. G.** (2002). *Memory for goals: An activation-based model*. *Cognitive Science*, Vol. 26, Issue 1, pp. 39–83. DOI: `10.1016/S0364-0213(01)00058-1`.
5. **Lazar, J., Jones, A., & Shneiderman, B.** (2006). *Workplace user frustration with computers: An exploratory investigation of the causes and severity*. *Behaviour & Information Technology*, Vol. 25, Issue 3. DOI: `10.1080/01449290500196963`.
6. **Lazar, J., Jones, A., Hackley, M., & Shneiderman, B.** (2006). *Severity and impact of computer user frustration: A comparison of student and workplace users*. *Interacting with Computers*. DOI: `10.1016/j.intcom.2005.06.001`.
7. **Mark, G., Gudith, D., & Klocke, U.** (2008). *The Cost of Interrupted Work: More Speed and Stress*. Proceedings of the SIGCHI Conference on Human Factors in Computing Systems (CHI '08), pp. 107–110. DOI: `10.1145/1357054.1357072`.
8. **The Linux Kernel Documentation.** *Pressure Stall Information (PSI)* e *Control Group v2 (`memory.low`, `io.weight`)*. Kernel.org: https://docs.kernel.org/accounting/psi.html e https://docs.kernel.org/admin-guide/cgroup-v2.html
9. **Microsoft Learn.** *Scheduling Priorities*, *Multimedia Class Scheduler Service (MMCSS)* e *Background Intelligent Transfer Service (BITS)*. Microsoft: https://learn.microsoft.com/en-us/windows/win32/procthread/scheduling-priorities , https://learn.microsoft.com/en-us/windows/win32/procthread/multimedia-class-scheduler-service e https://learn.microsoft.com/en-us/windows/win32/bits/background-intelligent-transfer-service-portal
10. **Apple Developer Documentation.** *Energy Efficiency Guide for Mac Apps* (*App Nap*, *Prioritize Work with Quality of Service Classes*, *Timer Coalescing*). Apple Inc.: https://developer.apple.com/library/archive/documentation/Performance/Conceptual/power_efficiency_guidelines_osx/
11. **Android Open Source Project (AOSP).** *Low Memory Killer Daemon (`lmkd`)* com PSI. Android Developers: https://source.android.com/docs/core/perf/lmkd
12. **The Chromium Projects.** *Multi-process Architecture* e *Blink / Compositor Input Routing*. Chromium.org: https://www.chromium.org/developers/design-documents/multi-process-architecture/
13. **Jinn OS Repository.** [`docs/ENGINEERING_STATUS_AND_LIMITATIONS.md`](../ENGINEERING_STATUS_AND_LIMITATIONS.md) e [`docs/AUDITORIA_COERENCIA_2026-12.md`](../AUDITORIA_COERENCIA_2026-12.md) (estado técnico verificado em `v0.0.3-alpha`).
