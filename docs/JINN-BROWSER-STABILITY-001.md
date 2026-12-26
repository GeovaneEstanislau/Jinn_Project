# JINN-BROWSER-STABILITY-001: Auditoria Técnica, Diagnóstico de Regressões e Plano de Recuperação

**Data:** 26/12/2026  
**Branch:** `main` (`70da62b`)  
**Alvo:** `apps/ola-mundo/src/browser.rs` (`browser.elf` na ISO) e `browser/` (JBE host workspace)

---

## 1. Estado Inicial e Estado Git

- **Branch ativo:** `main` (commit `70da62b`: `build(browser): fix jhcs-rs crate paths and increase DOM/CSS limits in browser.elf`).
- **Histórico recente relevante:**
  - `e6fd0b6`: Merge de `wip/responsible-alpha-distribution` na `main`.
  - `9a6df36`, `e742973`, `398a531`: Evoluções feitas **apenas** no workspace `browser/` (host Windows), não no binário `browser.elf` que roda dentro do Jinn OS.
  - `70da62b`: Correção dos caminhos de `jhcs-rs` e aumento de `MAX_DOM_NODES` (768 → 2048) e `MAX_CSS_RULES` (128 → 256) em `apps/ola-mundo/src/browser.rs`.

---

## 2. Auditoria do Build

### 2.1. Por que os builds anteriores falharam
1. **Falha 1 (`aladdin-server`):** `D:\Projetos\Aladdin\Cargo.toml` apontava para `../jhcs-rs/crates/jhcs-backend-simd` em vez de `../Jinn/jhcs-rs/crates/jhcs-backend-simd`.
2. **Falha 2 (`jhcs-daemon` e `jhcs-test`):** `apps/jhcs-daemon/Cargo.toml` e `apps/jhcs-test/Cargo.toml` usavam `../../../jhcs-rs/...` (um nível acima do necessário) e não habilitavam `features = ["alloc"]` em `jhcs-broker`, causando erro `E0432` para `jhcs_broker::dispatcher` e `jhcs_broker::policy`.

### 2.2. Estado atual do build
- `scripts/build.ps1` compila com sucesso:
  - Kernel (`boot/kernel.elf` / `iso_root/boot/kernel.elf`)
  - `ola-mundo` → copiado como `iso_root/apps/ola-mundo.elf` e **`iso_root/apps/browser.elf`** (2.595.912 bytes)
  - `ola-grafico`, `contador`, `aladdin-server`, `jhcs-daemon`, `jhcs-test`
  - Disco FAT32+Ext2 (`disk.img`)
- `xorriso -as mkisofs ... iso_root -o jinn.iso` gera `D:\Projetos\Jinn\jinn.iso` (8.601 setores, boot híbrido BIOS + UEFI).

---

## 3. Pipeline Real de Renderização (`apps/ola-mundo/src/browser.rs`)

O navegador executado na ISO **não** usa `browser/crates/jbe-*`; ele executa integralmente em `apps/ola-mundo/src/browser.rs`:

1. **NETWORK / RESPONSE:** HTTP/HTTPS com TLS 1.3 via driver de rede (`pcnet` / `e1000` / `virtio`) e syscalls do kernel.
2. **HTML PARSER & DOM:** `parse_html_into_dom` / `parse_html_into_dom_with_base` → `DomArena` (array fixo de `MAX_DOM_NODES = 2048` nós, `MAX_DOM_CHILDREN = 16`).
3. **CSS PARSER & CASCADE:** `MiniCss` (array fixo de `MAX_CSS_RULES = 256`, `MAX_CSS_VARS = 32`), `body_bg_color: Option<u32>`.
4. **LAYOUT & PAINT:** `BrowserState::render(&self, buf: &mut [u32])` (`MAX_RENDER_LINES = 896`, `MAX_RENDER_IMAGES = 32`, `MAX_CLICK_REGIONS = 384`).
5. **IMAGENS:** `render_image_element` decodifica PPM, BMP e PNG (`MAX_IMAGE_SCRATCH_W = 320`, `MAX_IMAGE_SCRATCH_H = 240`, `IMG_PNG_IDAT_BUF = 64 KiB`, `MAX_REMOTE_IMG_SLOTS = 8`).
6. **JS:** `MiniJsRuntime` (`MAX_JS_VARS = 32`, `MAX_JS_ELEMS = 16`, `MAX_JS_FUNCS = 16`) — insuficiente para SPAs modernos.

---

## 4. Diagnóstico das Falhas e Regressões

1. **Marcador `[IMG]`:**
   - Em `apps/ola-mundo/src/browser.rs` (linhas 8871–8899), quando `decoded_ok == false`, `render_image_element` exibe `[PNG]`, `[JPG]`, `[BMP]`, `[PPM]` ou **`[IMG]`** (fallback quando `probe_res` é `None` — falha de rede/TLS/buffer ou formato não suportado como WebP/SVG).
2. **Lentidão no VirtualBox (64 MB RAM):**
   - O aumento de `MAX_DOM_NODES` (768 → 2048) e `MAX_CSS_RULES` (128 → 256) multiplicou o tamanho estático da `DomArena` e o custo de varredura linear por frame/layout em uma VM com apenas 64 MB de RAM.
3. **Páginas complexas (ex.: YouTube):**
   - Dependem de JS avançado, Web Components, WebP/SVG e MSE — fora do escopo atual do `browser.elf`.

---

## 5. Comparação de Limites

| Constante | Antes | Atual (`70da62b`) | Observação |
| :--- | :---: | :---: | :--- |
| `MAX_DOM_NODES` | 768 | 2048 | Aumenta pegada de memória e varredura |
| `MAX_CSS_RULES` | 128 | 256 | Dobra custo de matching por nó |
| `MAX_RENDER_LINES` | 896 | 896 | Limite de linhas renderizáveis |
| `MAX_RENDER_IMAGES` | 32 | 32 | Máximo de imagens por página |
| `MAX_REMOTE_IMG_SLOTS` | 8 | 8 | Cache de imagens remotas |

---

## 6. Jinn Web Engine — Compatibility Profile 1.0

Prioridade para a primeira versão navegável consistente:
1. HTML semântico básico (`h1..h6`, `p`, `a`, `ul/ol/li`, `div`, `span`, `form/input/button`).
2. CSS fundamental (`display: block/inline/none`, `width/height`, `margin/padding`, `border`, `background`, `color`, `font-size`, `text-align`).
3. Layout previsível sem sobreposição ou clipping indevido.
4. Imagens PNG, BMP e PPM decodificadas de forma confiável (sem `[IMG]` indevido).
5. Links, navegação, histórico, rolagem e formulários funcionais.
6. HTTPS/TLS 1.3 com tratamento claro de erros e timeouts.

*(YouTube, JS avançado e vídeo ficam para etapas posteriores.)*

---

## 7. Suíte de Testes Determinísticos Proposta (Fases F)

1. **Teste 1 — HTML básico:** títulos, parágrafos, links, listas.
2. **Teste 2 — CSS básico:** cores, fundos, margens, padding, bordas, dimensões.
3. **Teste 3 — Layout:** `block`, `inline`, aninhamento, colunas simples.
4. **Teste 4 — Imagens:** PNG/BMP/PPM, dimensões, proporção, posicionamento.
5. **Teste 5 — Navegação:** links internos/externos, voltar/avançar, redirects.
6. **Teste 6 — Interação:** campos de texto, formulários, botões, rolagem.
7. **Teste 7 — Resiliência:** HTML malformado, CSS inválido, imagem 404, conexão encerrada.
8. **Teste 8 — Recursos:** DOM/CSS crescente e pressão de memória em 64 MB.

---

## 8. Plano de Recuperação e Critérios de Aceitação

1. **Estabilidade & Baseline:** restaurar `MAX_DOM_NODES` / `MAX_CSS_RULES` para valores balanceados ou usar alocação sob demanda/dirty flags para eliminar a lentidão.
2. **Renderização:** corrigir layout de blocos/inline, `background` e carregamento de imagens em páginas HTML/CSS estáticas (Testes 1–4) antes de avançar para JS.
3. **Aceitação:** páginas determinísticas renderizadas sem `[IMG]` falso, rolagem e links responsivos, consumo de memória e tempo de renderização medidos.
