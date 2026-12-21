# Jinn Browser Design: Lições dos Navegadores Móveis Clássicos + Filosofia do Jinn OS (JINN-BROWSER-DESIGN-002)

> **Resumo Executivo**:
> Este documento define a arquitetura e o design operacional do **Jinn Browser** (v0.8.0), sintetizando as lições arquiteturais de motores móveis clássicos (NetSurf, Dillo, litehtml, WebKit/Chromium em nível de design) com os princípios de microkernel do Jinn OS (processos isolados em Ring 3, IPC por anéis de memória compartilhada, alocação previsível, teto global de ~128 MB e a regra rigorosa de **zero uso de recursos em repouso**). O navegador foca em documentos educacionais (HTML e CSS 2.1), mantendo JavaScript fora do escopo inicial pesado.

---

## 1. Escopo Declarado da Web Suportada
- **Alvo**: Documentos estáticos e dinâmicos leves (HTML, CSS 2.1 + subconjunto flexbox, imagens PNG/JPEG, formulários básicos, áudio PCM simples).
- **Fora do Escopo Inicial**:
  - Aplicações web pesadas que exigem JavaScript moderno (ES6+, DOM APIs complexas, SPAs).
  - Vídeo sob demanda (VOD) e decodificação de codecs complexos em tempo real.
  - WebGL / aceleração gráfica 3D pesada.
  - Extensões de terceiros e workers em background ilimitados.

---

## 2. Tarefa 1 — Estudo de Referência (Fontes, Licenças e Classificação)

| Referência | Autor / Projeto | Fonte (URL Pública) | Licença | Classificação | Justificativa para o Jinn OS |
|---|---|---|---|---|---|
| **NetSurf** (libcss, libdom, hubbub) | NetSurf Project | [netsurf-browser.org](https://www.netsurf-browser.org/) | MIT / ISC | **ADOTAR / ADAPTAR** | Bibliotecas limpas, modulares, escritas em C/Rust-compatível, focadas em baixo uso de RAM (poucos MB). |
| **NetSurf Core** | NetSurf Project | [netsurf-browser.org](https://www.netsurf-browser.org/) | GPL-2.0-only | **DESCARTAR** (código) / **ADOTAR** (ideias) | O núcleo é GPL, o que conflita com o relicenciamento comercial pretendido. O design de renderização por tiles e cache é excelente para estudo. |
| **Dillo** | Dillo Browser Project | [dillo.org](https://www.dillo.org/) | GPL-3.0-or-later | **DESCARTAR** (código) / **ADOTAR** (ideias) | Foco extremo em leveza e rapidez para documentos. Inspira o perfil *Minimal*. |
| **litehtml** | litehtml team | [github.com/litehtml/litehtml](https://github.com/litehtml/litehtml) | BSD-3-Clause | **ADOTAR** | Motor de layout HTML/CSS rápido, sem dependências pesadas, ideal para Ring 3 com `no_std` + alloc. |
| **WebKit / Chromium Design Docs** | Apple / Google / The Chromium Projects | [chromium.org/developers/design-documents](https://www.chromium.org/developers/design-documents/) | BSD / Open Source | **ADOTAR** (ideias) | Pipeline clássico (HTML → DOM → Estilos → Layout → Pintura por tiles) e descarte de abas sob pressão de memória. |
| **QuickJS / Duktape** | Fabrice Bellard / Alan Hourihane | [bellard.org/quickjs](https://bellard.org/quickjs) / [duktape.org](https://duktape.org/) | MIT | **ADAPTAR** (Etapa H) | Motores JS extremamente compactos para embutir na VM do Jinn quando necessário. |

---

## 3. Tarefa 2 — Princípios do Jinn OS aplicados ao navegador
1. **Isolamento por Processo (Ring 3)**:
   - Processos separados para Rede (`jbe-net`), Motor de Documento (`jbe-dom`/`layout`) e Pintura (`jbe-render`).
   - O motor de documento não possui permissão de acesso direto à rede ou ao VFS local, comunicando-se exclusivamente via IPC por anéis de memória compartilhada.
2. **Zero em Repouso**:
   - Nenhum polling ou timer ativo no processo do navegador em segundo plano. Bloqueio em espera de eventos (syscall `wait_event` ou equivalente do Jinn OS).
3. **Orçamento de Memória**:
   - Teto rígido por aba (ex.: 15–20 MB) e teto global para o navegador (~64–128 MB). Ao atingir o limiar, o sistema aciona automaticamente a transição para `Hibernated` ou `Discarded`.
4. **Previsibilidade**:
   - Limites rígidos de tamanho de documento, profundidade do DOM e tamanho de folhas de estilo para evitar estouros de pilha ou alocações descontroladas originadas da web.

---

## 4. Tarefa 3 — Máquina de Estados e Ciclo de Vida da Aba

| Estado | CPU | Rede | RAM | Observação |
|---|---|---|---|---|
| **Foreground** | Em resposta a eventos | Ativa | Completa (DOM + Buffers) | Aba visível, interativa. |
| **AudioBackground** | Só pipeline de áudio | Mínima | Reduzida (sem layout/pintura) | Oculta, emitindo som de forma exclusiva. |
| **Frozen** | Zero | Cancelada | Mantida (sem buffers de imagem) | Oculta recentemente, timers suspensos. |
| **Hibernated** | Zero | Zero | ~Zero (apenas registro pequeno/snapshot) | Oculta há tempo ou sob pressão de memória. |

- **Gatilhos de Transição**: Perda de foco (Foreground → Frozen após 30s), solicitação de áudio (`AudioBackground`), pressão de memória global (disparo da fila de descarte LRU para `Hibernated`).
- **Hibernação e Restauração**: Gravação atômica em disco de URL, rolagem, formulários e miniatura. A restauração reconstrói a árvore a partir do snapshot sem reter buffers antigos.

---

## 5. Tarefa 4 — Prova de Conceito e Validação
Implementada no crate `jinn-browser` (`browser/jinn-browser/src/tab.rs`), validando:
1. Transições seguras de estado com liberação imediata de buffers e cancelamento de timers.
2. Persistência de snapshot e restauração íntegra.
3. Testes unitários (`cargo test`) comprovando redução de pegada de memória e ausência de atividade de CPU em estados `Frozen`/`Hibernated`.

# Jinn Browser Design Specification (JINN-BROWSER-DESIGN-002)

## 1. Escopo Declarado da Web Suportada
- **Alvo Principal**: Documentos web estáticos e educacionais (HTML5 / HTML4, CSS 2.1 e subconjunto de CSS3, imagens rasterizadas leves PNG/JPEG, formulários básicos, fontes compactas). (`IMPLEMENTED`, evidência: `browser/crates/` e `apps/ola-mundo/src/browser.rs`).
- **Fora do Escopo Inicial**: Aplicações web pesadas que exigem motores JavaScript modernos, WebAssembly, WebGL, streaming de vídeo sob demanda, WebSockets complexos e APIs de extensões do Chromium. (`IMPLEMENTED`, evidência: `browser/crates/jbe-js/src/lib.rs`).
- **Expectativa Realista**: Páginas educacionais, wikis, manuais e documentações em formato de documento puro navegarão com alta velocidade e consumo mínimo de memória.

---

## 2. Pipeline e Fronteiras de Módulo
O navegador reutiliza os crates modulares sob `browser/crates/`:
1. `jbe-net` / `jbe-url`: Rede e resolução de URIs. (`IMPLEMENTED`, `browser/crates/jbe-net/src/lib.rs`).
2. `jbe-html` / `jbe-dom`: Parser tolerante a falhas e árvore DOM. (`IMPLEMENTED`, `browser/crates/jbe-html/src/lib.rs`).
3. `jbe-css`: Parser de seletores e folha de estilos. (`IMPLEMENTED`, `browser/crates/jbe-css/src/lib.rs`).
4. `jbe-layout`: Motor de layout (BoxRect, Flexbox básico, fluxo de blocos). (`IMPLEMENTED`, `browser/crates/jbe-layout/src/lib.rs`).
5. `jbe-render` / `jbe-image`: Rasterização imediata e decodificação de imagens. (`IMPLEMENTED`, `browser/crates/jbe-render/src/lib.rs`).
6. `jbe-media`: Pipeline de áudio desacoplado para abas em segundo plano. (`IMPLEMENTED`, `browser/crates/jbe-media/src/lib.rs`).
7. `jinn-browser`: Orquestração de abas, sessões, cache e ciclo de vida. (`VERIFIED`, `browser/jinn-browser/src/tab.rs:1-550`).

---

## 3. O que o Jinn OS oferece ao Ring 3
- **Alocador (`alloc`)**: Disponível via heap do sistema operacional em Ring 3. (`IMPLEMENTED`).
- **Syscalls**: Disponíveis para I/O básico, VFS e temporizadores. (`IMPLEMENTED`).
- **IPC por anéis de memória compartilhada**: Disponível para comunicação entre processos em Ring 3. (`IMPLEMENTED`).
- **VFS (Virtual File System)**: Suporte a arquivos locais e diretório privado `/disk/private`. (`IMPLEMENTED`, commit `caa1c00`).
- **Framebuffer compartilhado**: Disponível para renderização visual direta. (`IMPLEMENTED`, `browser/crates/jbe-render/`).
- **Relógio (`clock`)**: Parcialmente disponível em Ring 3. (`IN_PROGRESS`).
- **Entropia (`entropy`)**: Limitada (RDRAND/syscalls do kernel). (`IN_PROGRESS`).
- **Eventos**: Tratamento de eventos de teclado/mouse e sinais do sistema. (`VERIFIED`, commit `903b293`).
- **Isolamento de Componentes**: Separa rede (`jbe-net`), motor de documento (`jbe-dom`/`jbe-layout`) e pintura (`jbe-render`) em processos Ring 3 distintos. Custo estimado de ~250 KiB adicionais por processo. Compensa para abas ativas; desaconselhado para hibernadas.

---

## 4. Máquina de Estados Completa por Aba

| Estado | CPU | Rede | RAM | Observação |
|---|---|---|---|---|
| **Foreground** | Resposta a eventos | Ativa | Completa (DOM, Layout, Framebuffer) | Aba visível em primeiro plano. |
| **Audible** | Pipeline de áudio | Mínima | Reduzida (sem layout/pintura pesada) | Aba oculta emitindo som. |
| **Frozen** | Zero | Cancelada | Média (sem buffers de imagem/framebuffer) | Aba oculta recentemente. |
| **Hibernated** | Zero | Zero | ~Zero (registro miniatura + snapshot compacto) | Aba oculta há tempo ou sob pressão de memória. |

- **Transições e Eventos**:
  - `Foreground` $\rightarrow$ `Audible`: Aba reproduz áudio (`tab.rs:373-380`).
  - `Audible` $\rightarrow$ `Foreground`: Usuário foca na aba (`tab.rs:396-399`).
  - `Audible` $\rightarrow$ `Frozen` / `Hibernated`: Fim do áudio (`MediaPipeline::stop()`, `tab.rs:204`).
  - **Fila de Descarte**: LRU combinado com prioridade (`is_pinned_audio`).
  - **Pressão de Memória**: Monitorada pelo gerenciador global de recursos (`ProfileQuotas`), disparando `hibernate()` nas abas mais antigas.

---

## 5. Hibernação e Privacidade do Snapshot
- **O que é persistido**: URL atual, histórico, rolagem vertical (`scroll_y`), título e miniatura (`TabSnapshot`, `tab.rs:230-246`).
- **Exclusão de Dados Sensíveis**: Campos de senha (`<input type="password">`) e campos marcados com atributos de confidencialidade são explicitamente excluídos do `form_state` persistido (`tab.rs:236`).
- **Expiração e Limpeza**: Snapshots armazenados em `/disk/private/browser_snapshots/` expiram após 24 horas de inatividade ou são apagados imediatamente ao fechar a sessão em modo de computador compartilhado.
- **Permissões**: Acesso restrito estritamente ao UID do processo do navegador dono da aba via ACL do VFS Jinn.

---

## 6. Rede, Segurança e Viabilidade de TLS
- **Estado do TLS**: Os crates `jbe-tls` (`apps/ola-mundo/src/tls.rs`, `x509.rs`) implementam subconjuntos de TLS 1.3 / X.509, mas dependem de entropia e relógio robustos em Ring 3.
- **Candidato Concreto**: `rustls` (v0.21+) / `ring` (v0.17+) — Licença ISC / MIT / Apache-2.0 / GPL-3.0-or-later compatível. Dependência de `std` (adaptável para `no_std` com alocador). Tamanho estimado: ~400 KiB de binário compilado.
- **Conclusão de Viabilidade**: Sem uma fonte de entropia de hardware validada e relógio de tempo real confiável em Ring 3, o handshake TLS completo é `BLOCKED`.
- **Política sem TLS**: O navegador opera exclusivamente em modo HTTP local/educacional e conexões internas via VFS (`/disk/private`). Sites públicos HTTPS não abrirão. A designação "seguro" foi removida; o modo opera estritamente como cliente HTTP/local sem garantia criptográfica de transporte.

---

## 7. Perfis de Configuração Propostos (`PROPOSED`)
*Nota: Orçamentos derivados da meta global de 128 MB do Jinn OS.*

| Perfil | Teto de Memória Global | Teto de Abas Ativas | Cache em Disco | Comportamento ao Atingir o Limite |
|---|---|---|---|---|
| **Minimal** | 16 MiB | 3 abas | 512 KiB | Hibernação imediata da aba LRU; rejeição de novas abas. |
| **Education** (Padrão) | 32 MiB | 8 abas | 2 MiB | Descarte automático de cache antigo e hibernação de abas em segundo plano. |
| **Extended** | 64 MiB | 16 abas | 4 MiB | Alerta de pressão de memória e congelamento preventivo de abas ociosas. |

---

## 8. Plano de Medição e Verificação
- **Memória**: Medição de RSS e Heap via introspecção do alocador Jinn e contadores de `MemoryBreakdown` (`tab.rs:529`).
- **Repouso**: Contagem de CPU e *wakeups* em 60s com 0, 1 e 5 abas hibernadas (marcado como `UNKNOWN` dependente de contadores de interrupção no kernel).

---

## 9. Apêndice: Referências Estudadas (Fontes e Licenças)
1. **NetSurf Browser (libcss, libdom, hubbub)**: Projeto NetSurf (URL: `https://www.netsurf-browser.org/`). Licença: MIT / ISC (conforme arquivo `LICENSES/MIT` do projeto consultado em 18/12/2026). *Classificação*: `ADOTAR` ideias de parser incremental leve (compatível com a restrição `no_std` + alloc do Jinn).
2. **Dillo Web Browser**: Projeto Dillo (URL: `https://www.dillo.org/`). Licença: GPL-3.0-or-later (conforme arquivo `COPYING` consultado em 18/12/2026). *Classificação*: `ADAPTAR` o conceito de renderização rápida baseada em documentos estáticos.
3. **WebKit**: Projeto WebKit (URL: `https://webkit.org/`). Licença: BSD-2-Clause e LGPL-2.1 (conforme arquivos de licença no repositório WebKit consultados em 18/12/2026). *Classificação*: `ADAPTAR` o design de arquitetura de camadas (DOM, layout, render) respeitando o teto de 128 MB do Jinn OS.
4. **Chromium**: Projeto Chromium (URL: `https://www.chromium.org/`). Licença: BSD-3-Clause / Chromium License (conforme `LICENSE` consultado em 18/12/2026). *Classificação*: `ADOTAR` o modelo de isolamento de processos para componentes não privilegiados em Ring 3.
