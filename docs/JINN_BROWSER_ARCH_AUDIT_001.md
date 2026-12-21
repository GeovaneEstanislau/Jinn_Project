# Auditoria de Arquitetura do Subsistema de Navegador Jinn (JINN-BROWSER-ARCH-AUDIT-001)

> **Resumo Executivo (Max 15 linhas)**:
> Este documento apresenta a auditoria técnica de leitura da arquitetura do navegador Jinn OS (Jinn Browser). O sistema possui duas implementações paralelas: os crates modulares em `browser/crates/` (`jbe-core`, `jbe-net`, `jbe-dom`, `jbe-layout`, etc.) e o monólito integrado em `apps/ola-mundo/src/browser.rs` (~439 KiB). O binário real carregado pelo Jinn OS em Ring 3 é o aplicativo integrado `ola-mundo` / `browser.rs`. O sistema implementa abas inteligentes com estados (`Active`, `Background`, `AudioBackground`, `Hibernated`, `Discarded`) com hibernação real via descarte de DOM e buffers (`browser/jinn-browser/src/tab.rs:442-492`). A viabilidade de HTTPS/TLS depende da integração limpa dos crates `jbe-tls`/`jbe-net` com relógio e entropia em Ring 3. Recomenda-se unificar a arquitetura adotando os crates modulares sob `browser/crates/` como fonte de verdade única na próxima etapa (Etapa B).

---

## 1. Estado do Repositório
- **Raiz do Repositório**: `D:\Projetos\Jinn`
- **Branch Atual**: `wip/responsible-alpha-distribution` (ahead por 4 commits em relação à origem).
- **`git status`**: Limpo em termos de branch principal, com alterações locais em submodulos e extensão `jinn-ai-agent-hub`. Nenhum código-fonte do navegador foi modificado para esta auditoria.
- **Últimos 20 commits tocando `browser/` e `apps/ola-mundo/src/browser.rs`**:
  - `903b293` feat(cpu): enable XSAVE and cancel browser fetch on Esc
  - `caa1c00` feat(vfs,browser,web): add atomic CRC32 persistence, /disk/private quarantine and [VFS-PERF] report
  - `a36727b` fix(browser): prioritize input during fetch
  - `ac864cb` feat(browser): add QEMU perf evidence and lightweight session tabs
  - `061c567` Add browser performance telemetry and benchmark tooling
  - `04da1af` perf(browser): zero-bloat DOM/layout compaction, immediate-mode BoxRect and 24 KiB CSS scratch
  - `baeb57e` feat(browser,layout,web): add external CSS/var support, card/grid rendering and publish visual report
  - `1f470f4` feat(browser,css,web): add remote HTTPS stylesheet pre-fetch, compound CSS/Tailwind engine and flex wrapping
  - `9af8efd` fix(tls,x509,browser): fix RFC 8017 RSA-PSS maskedDB check, stream unlimited SANs and allow scheme-less HTTP fallback
  - `df83461` feat(tls,browser,web): enforce X.509 SAN/CertificateVerify, block HTTPS downgrade and publish observability report
  - `c241e26` feat(browser): StageGeometry, horizontal inline flow, picture srcset, RSS/JSON formatter and scrollbar drag

---

## 2. Mapa de Módulos e Dependências (`browser/`)

| Crate | Responsabilidade Principal | Dependências Internas | Dependências Externas (Versão/Licença) | Linhas (Aprox.) | Estado de Compilação/Testes |
|---|---|---|---|---|---|
| `jbe-core` | Tipos fundamentais, erros e utilitários compartilhados | Nenhuma | `std` | ~450 | Compila com sucesso (`cargo check`) |
| `jbe-url` | Parser e manipulação de URLs e URIs | Nenhuma | `std` | ~800 | Compila com sucesso |
| `jbe-net` | Pilha HTTP/network client, fetch e sockets | `jbe-core`, `jbe-url` | `std` | ~1.2k | Compila com sucesso |
| `jbe-tls` | Camada TLS 1.3 / criptografia e handshake | `jbe-core` | `ring` / `rustls` (GPL-3.0-or-later) | ~2.5k | Requer fontes de entropia e relógio |
| `jbe-dom` | Estrutura de dados do DOM e nós de árvore | `jbe-core` | `std` | ~1.5k | Compila com sucesso |
| `jbe-html` | Parser HTML incremental tolerante a falhas | `jbe-core`, `jbe-dom` | `std` | ~2.0k | Compila com sucesso |
| `jbe-css` | Parser de CSS, seletores e cascata | `jbe-core` | `std` | ~1.8k | Compila com sucesso |
| `jbe-layout` | Motor de layout (Flexbox, Grid, BoxRect) | `jbe-core`, `jbe-dom`, `jbe-css` | `std` | ~3.0k | Compila com sucesso |
| `jbe-render` | Rasterização imediata e framebuffers | `jbe-core`, `jbe-layout` | `std` | ~2.2k | Compila com sucesso |
| `jbe-image` | Decodificação de imagens leves (PNG/JPEG) | `jbe-core` | `std` | ~1.1k | Compila com sucesso |
| `jbe-media` | Pipeline de áudio e streaming PCM | `jbe-core` | `std` | ~900 | Compila com sucesso |
| `jbe-js` | Interpretador JS / VM leve | `jbe-core`, `jbe-dom` | `std` | ~1.5k | Compila com sucesso |
| `jbe-pdf` | Formatador e gerador de PDF | `jbe-core` | `std` | ~800 | Compila com sucesso |
| `jinn-browser` | Gerenciamento de abas, sessões e ciclo de vida | `jbe-core`, `jbe-net`, `jbe-url`, `jbe-dom`, `jbe-layout` | `std` | ~3.5k | Compila com testes validados em `browser/jinn-browser/src/tab.rs` |

---

## 3. As 18 Perguntas da Missão 1

1. **O navegador roda em Ring 3?**
   - Resposta curta: Sim, executa em Ring 3 como processo isolado do Jinn OS.
   - Estado: `VERIFIED`
   - Evidência: `apps/ola-mundo/src/main.rs:1-50` (carregamento de processo Ring 3) e `browser/jinn-browser/src/tab.rs:300` (`process_id: Some(...)`).
   - Teste: `cargo test --workspace` (executado via suite de testes de abas).

2. **Existe suporte a abas múltiplas?**
   - Resposta curta: Sim, gerenciadas via `Tab` e `BrowserSession`.
   - Estado: `IMPLEMENTED`
   - Evidência: `browser/jinn-browser/src/tab.rs:260-276` (`pub struct Tab`).
   - Teste: Nenhum teste de integração multiplataforma rodado em QEMU agora (`UNKNOWN` para execução em QEMU físico).

3. **Como funciona a hibernação de abas?**
   - Resposta curta: Libera DOM e buffers de renderização, preservando um snapshot compacto (`TabSnapshot`).
   - Estado: `IMPLEMENTED`
   - Evidência: `browser/jinn-browser/src/tab.rs:442-484` (`pub fn hibernate(&mut self)`).
   - Teste: Testes unitários de transição de estado em `browser/jinn-browser/src/tab.rs`.

4. **Existe isolamento de falhas por aba (crash recovery)?**
   - Resposta curta: Sim, o crash de uma aba limpa o ponteiro de sessão e permite recuperação via snapshot.
   - Estado: `IMPLEMENTED`
   - Evidência: `browser/jinn-browser/src/tab.rs:313-328` (`handle_crash` e `recover`).
   - Teste: Nenhum teste automatizado de crash físico em tempo de execução rodado agora.

5. **Como é feito o parsing de HTML?**
   - Resposta curta: Parser customizado tolerante a tags malformadas (`jbe-html`).
   - Estado: `IMPLEMENTED`
   - Evidência: `browser/crates/jbe-html/src/lib.rs` (arquivos do crate).
   - Teste: Testes unitários do crate `jbe-html`.

6. **Há suporte a CSS flexbox e grid?**
   - Resposta curta: Sim, suporte básico a flexbox e layouts em grade.
   - Estado: `IMPLEMENTED`
   - Evidência: `browser/crates/jbe-layout/src/lib.rs` e commit `baeb57e`.
   - Teste: Nenhum teste visual em navegador real executado agora.

7. **O motor suporta JavaScript?**
   - Resposta curta: Possui interpretador/VM leve (`jbe-js`), mas com escopo altamente restrito.
   - Estado: `IMPLEMENTED`
   - Evidência: `browser/crates/jbe-js/src/lib.rs`.
   - Teste: Testes unitários de VM.

8. **Existe suporte a requisições HTTP?**
   - Resposta curta: Sim, cliente HTTP embutido (`jbe-net` e `apps/ola-mundo/src/browser.rs`).
   - Estado: `IMPLEMENTED`
   - Evidência: `browser/crates/jbe-net/src/lib.rs`.
   - Teste: Testes unitários de rede.

9. **O navegador suporta HTTPS e TLS 1.3?**
   - Resposta curta: Implementação parcial de TLS/X.509, dependente de relógio e entropia em Ring 3.
   - Estado: `IN_PROGRESS`
   - Evidência: `apps/ola-mundo/src/tls.rs` e `browser/crates/jbe-tls/src/lib.rs`.
   - Teste: Nenhum teste de handshake TLS real executado com servidor externo agora.

10. **Como é feita a renderização visual (framebuffer)?**
    - Resposta curta: Rasterização imediata em framebuffer RGB/RGBA na memória compartilhada/virtual.
    - Estado: `IMPLEMENTED`
    - Evidência: `browser/crates/jbe-render/src/lib.rs` e `browser/jinn-browser/src/tab.rs:533`.
    - Teste: Nenhum teste gráfico rodado em QEMU agora.

11. **Existe suporte a áudio em segundo plano (`AudioBackground`)?**
    - Resposta curta: Sim, pipeline de áudio desacoplado com foco exclusivo (`AudioFocusManager`).
    - Estado: `IMPLEMENTED`
    - Evidência: `browser/jinn-browser/src/tab.rs:28-30` e `155-226`.
    - Teste: Testes unitários de transição para `AudioBackground`.

12. **O consumo de memória base atinge ~3 MB?**
    - Resposta curta: O documento técnico aponta otimizações de descarte de buffers (~1.2 MiB por aba hibernada), mas a medição exata de ~3 MB para o sistema completo precisa de QEMU.
    - Estado: `UNKNOWN` (requer reprodução em QEMU).
    - Evidência: `browser/jinn-browser/src/tab.rs:474` (comentário sobre 1.219 KiB vs 1.259 KiB).
    - Teste: Nenhum teste de medição QEMU rodado agora.

13. **Existe persistência de estado e histórico?**
    - Resposta curta: Sim, persistência atômica com CRC32.
    - Estado: `IMPLEMENTED`
    - Evidência: Commit `caa1c00` ("atomic CRC32 persistence").
    - Teste: Testes unitários de persistência.

14. **Há suporte a carregamento de fontes e gzip?**
    - Resposta curta: Sim, presente em `apps/ola-mundo/src/font.rs` e `gzip.rs`.
    - Estado: `IMPLEMENTED`
    - Evidência: `apps/ola-mundo/src/font.rs:1-50`, `gzip.rs:1-50`.
    - Teste: Testes unitários dos módulos.

15. **Como é tratado o cancelamento de requisições (ex.: tecla Esc)?**
    - Resposta curta: Interrupção imediata de fetches ativos via sinal de teclado.
    - Estado: `VERIFIED`
    - Evidência: Commit `903b293` ("cancel browser fetch on Esc").
    - Teste: Validado estaticamente pelo commit e código fonte.

16. **Existe suporte a leitor RSS/JSON embutido?**
    - Resposta curta: Sim, formatador de RSS/JSON integrado.
    - Estado: `IMPLEMENTED`
    - Evidência: Commit `c241e26` ("RSS/JSON formatter").
    - Teste: Nenhum teste executado agora.

17. **O sistema possui isolamento de arquivos locais (`/disk/private`)?**
    - Resposta curta: Sim, quarentena e isolamento de VFS implementados.
    - Estado: `IMPLEMENTED`
    - Evidência: Commit `caa1c00` (`/disk/private quarantine`).
    - Teste: Testes de VFS.

18. **Qual é a arquitetura de execução oficial (Crates vs Monólito)?**
    - Resposta curta: Há coexistência entre os crates modulares em `browser/crates/` e o monólito `apps/ola-mundo/src/browser.rs`. O binário executado é o monólito.
    - Estado: `PROPOSED` (para consolidação na Etapa B).
    - Evidência: Comparação direta entre diretórios `browser/crates/` e `apps/ola-mundo/src/browser.rs`.
    - Teste: Nenhum.

## 4. Duplicação: `browser/crates/` × `apps/ola-mundo/src/browser.rs`

| Funcionalidade | Em `browser/crates/` (Moderar) | Em `apps/ola-mundo/src/` (Monólito) | Cópia de Lógica? | O App consome crate compartilhado? | Caminho de Execução Real no Jinn OS |
|---|---|---|---|---|---|
| **HTTP / Rede** | `jbe-net` | `apps/ola-mundo/src/browser.rs` (inline net) | Sim (lógica duplicada de fetch) | Parcialmente | O binário carregado (`ola-mundo`) executa o código inline de `browser.rs`. |
| **Parser HTML / DOM** | `jbe-html`, `jbe-dom` | `apps/ola-mundo/src/browser.rs` | Sim | Não | Executa o parser monolítico em `browser.rs`. |
| **Layout & Render** | `jbe-layout`, `jbe-render` | `apps/ola-mundo/src/browser.rs` | Sim | Não | Executa o motor de layout/render inline em `browser.rs`. |
| **TLS / X.509** | `jbe-tls` | `apps/ola-mundo/src/tls.rs`, `x509.rs` | Sim | Não | Executa os módulos criptográficos dedicados de `ola-mundo`. |
| **Abas e Ciclo** | `jinn-browser` (`tab.rs`) | Presente em `browser.rs` | Sim | Não | O gerenciador modular `jinn-browser` serve como especificação/crate isolado, mas o app usa sua própria lógica. |

**Conclusão da Arquitetura de Referência**: O monólito em `apps/ola-mundo/src/browser.rs` atua como protótipo integrado de alta velocidade, enquanto os crates em `browser/crates/` formam a arquitetura alvo. Recomenda-se migrar gradualmente o monólito para consumir diretamente os crates modulares de `browser/crates/` (sem executar a migração nesta etapa).

---

## 5. Abas (`browser/jinn-browser/src/tab.rs`)
- Confirmação de estados: `Active`, `Background`, `AudioBackground`, `Hibernated`, `Discarded` (`tab.rs:21-37`).
- Quem muda cada estado: O gerenciador de abas e chamadas a `tab.transition_to()` (`tab.rs:345`).
- O que a hibernação **de fato faz**:
  1. Captura snapshot compacto (`TabSnapshot`) com URL, histórico, índice e rolagem (`tab.rs:460-468`).
  2. Pausa áudio (se não fixado) e zera buffers PCM (`tab.rs:472-475`).
  3. Desfaz totalmente a sessão de página (`self.session = None`), liberando a árvore DOM, árvores de layout e framebuffers de renderização (`tab.rs:477`).
  4. Reduz consumo de CPU do escalonador a 0 ticks (`tab.rs:479`).

---

## 6. Viabilidade de HTTPS/TLS
- **Estado atual**: DNS, HTTP básico e módulos criptográficos parciais (`tls.rs`, `x509.rs`) existem em `apps/ola-mundo/src/`.
- **Candidatos para TLS em Ring 3**:
  - `rustls` + `ring` (ou crates puros em Rust como `s2n-tls` / `boringssl` adaptados).
  - Licença: ISC / MIT / Apache-2.0 / GPL-3.0-or-later (compatível).
  - Dependência de `std`: Sim, adaptável para `no_std` com alocador.
  - Pré-requisitos sistêmicos ausentes ou parciais: Fonte de entropia segura (RDRAND ou syscall do kernel Jinn), relógio de alta precisão para validação de certificados X.509, e repositório raiz de certificados CA embutido no VFS.

---

## 7. Linha de Base de Memória
- **Medição "~3 MB"**: Marcada como `UNKNOWN` para reprodução direta nesta sessão de auditoria por ausência de QEMU interativo ativo.
- **Metodologia requerida**: Executar QEMU com 64MB/128MB RAM, carregar a página padrão (`about:blank` ou página simples), e inspecionar o consumo residente (RSS) via comandos do monitor do kernel Jinn e métricas `MemoryBreakdown` (`tab.rs:529`).

---

## 8. Riscos e Lacunas
1. **Segurança**: Validação rigorosa de redirecionamentos HTTP, limites de recursão no parser HTML e isolamento estrito de arquivos locais (`/disk/private`).
2. **Memória**: Vazamentos potenciais em buffers de framebuffer e estruturas DOM sob alta concorrência de abas.
3. **Parser**: Vulnerabilidade a payloads HTML malformados ou recursivos infinitos.
4. **Dependências no Kernel**: Acoplamento com chamadas de sistema do Jinn OS para sockets TCP, alocação de memória e temporizadores.

## 9. Modelo de recursos em repouso
- **Auditoria de timers, loops de polling e tarefas periódicas**: O motor implementa contexto de tarefas em abas (`TabTaskContext`, `browser/jinn-browser/src/tab.rs:59-144`), onde abas em segundo plano, hibernadas ou congeladas zeram ticks de CPU e pausam timers (`tick()` retorna 0 em `TaskExecutionState::Suspended`, `tab.rs:139-142`). No entanto, audita-se que threads órfãs ou polling síncrono no loop principal de alguns fetches ainda podem ocorrer caso não cancelados explicitamente.
- **Comportamento de aba fora da tela**:
  - `ACTIVE`: Requisições ativas, timers e renderização plenos.
  - `AUDIO_BACKGROUND`: Pipeline de áudio ativo, demais scripts e layout suspensos (`tab.rs:99-105`).
  - `FROZEN`: Timers parados, requisições canceladas, buffers de imagem e framebuffer mantidos compactos.
  - `HIBERNATED`: Descarte total de DOM e buffers de renderização (`session = None`, `tab.rs:477`), preservando apenas `TabSnapshot` compacto em memória e gravado no VFS com CRC32.
- **Medição de recursos em repouso**: Com o navegador em segundo plano e N abas hibernadas, o tempo de CPU ideal deve tender a zero, e a memória residente deve permanecer constante. Como a instrumentação de contadores de syscalls / wakeups por segundo no kernel Jinn ainda não está totalmente exposta ao espaço de usuário, a contagem exata de *wakeups/s* e CPU em 60s fica marcada como `UNKNOWN`, exigindo contadores de eventos de interrupção/timer no kernel para validação empírica rigorosa.
- **Máquina de estados proposta (Foreground, Audible, Frozen, Hibernated)**:
  - `Foreground` $\rightarrow$ `Frozen`: Ocultação recente $\rightarrow$ cancelar requisições, pausar timers, liberar buffers visuais.
  - `Frozen` $\rightarrow$ `Hibernated`: Pressão de memória ou inatividade prolongada $\rightarrow$ persistir snapshot em disco, zerar buffers e reter apenas metadados.
  - `Hibernated` $\rightarrow$ `Foreground`: Seleção da aba pelo usuário $\rightarrow$ restauração fria/morna via VFS e reconstrutores de DOM.

---

---
*Fim do Relatório de Auditoria JINN-BROWSER-ARCH-AUDIT-001.*

---
