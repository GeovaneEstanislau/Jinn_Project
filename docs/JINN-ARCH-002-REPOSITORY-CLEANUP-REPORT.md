# JINN-ARCH-002 — Relatório de Limpeza do Repositório Público

**Data:** 2026-12-24  
**Branch:** `wip/responsible-alpha-distribution`  
**HEAD inicial:** `cb0944d3b6883dbb97bb99ac72c4e0347d024b5f`  
**Estado:** `IMPLEMENTED` (remoções controladas) / `BLOCKED — LEGAL REVIEW` (licenciamento)

## 1. Estado Inicial do Git
- Branch atual: `wip/responsible-alpha-distribution` (11 commits à frente do remoto).
- Alterações preexistentes preservadas e **não** modificadas: `.vite/vitest/results.json`, `Jinn-browser-persistence`, `Jinn-obs-crates` e arquivos untracked de licenciamento/distribuição.

## 2. Arquivos Removidos (comercialmente comprovados)
- `jhcs-rs-crates-prep/docs/COMMERCIAL_STRATEGY.md`
- `jhcs-rs-edge-mcu/docs/COMMERCIAL_STRATEGY.md`
- `jhcs-rs-publish-check/docs/COMMERCIAL_STRATEGY.md`
- `jhcs-rs-simd-integration/docs/COMMERCIAL_STRATEGY.md`

## 3. Arquivos Editados
- `extensions/jinn-ai-agent-hub/README.md`: removidas duas menções a `future Jinn Cloud Managed provider` / `future-cloud-ready`.

## 4. Arquivos Preservados e Justificativas
- `LICENSES/Jinn-Commercial-1.0.txt`: **preservado** — referenciado pelo `LICENSE` da raiz (`BLOCKED — LEGAL REVIEW`).
- `contracts/contracts/JinnToken.sol`: **preservado** — possui `SPDX-License-Identifier: MIT` (componente open-source).
- `extensions/jinn-ai-agent-hub/src/**` e `tests/**`: preservados integralmente.

## 5. Contribuição Externa
- Commit `6a01063618b93053cd26840dd55505786bd9f39b` — Autor: `Udaya` — Arquivo: `CONTRIBUTING.md` (1 linha alterada).
- **Preservado integralmente**, sem reescrita de histórico e sem atribuição de direitos além do escopo factual do commit.

## 6. Licenciamento (`BLOCKED — LEGAL REVIEW`)
- Raiz: `GPL-2.0-only OR Jinn-Commercial-1.0`.
- Extensão: `GPL-3.0-or-later`.
- Nenhuma licença ou aviso de copyright foi alterado unilateralmente.

## 7. Histórico Git e Segurança
- Nenhum `git filter-repo`, force-push ou reescrita de histórico foi executado.
- Os 4 arquivos `COMMERCIAL_STRATEGY.md` permanecem em commits anteriores do histórico público.
