# Jinn Browser — Auditoria de Carregamento de Stylesheets Externos

**Data:** 2026-12-26  
**Status:** Implementado e testado (`external_stylesheet_tests`)  
**Alvo de referência:** `https://jinn-os.dev.br/` (HTTP 200, 65.363 bytes, usa `<link rel="stylesheet">`, `<script>` e `<img>`)

## 1. Problema encontrado
Em `browser/jinn-browser/src/lib.rs`, `BrowserSession::load_url` carregava apenas tags `<style>` inline e ignorava folhas de estilo externas declaradas com `<link rel="stylesheet" href="...">`. Como `https://jinn-os.dev.br/` não possui `<style>` inline, o layout era gerado sem o CSS da página.

## 2. Alteração aplicada
- `BrowserSession::load_url` agora itera todos os nós `<link>` com `rel` contendo `stylesheet` (case-insensitive), resolve `href` relativo à URL atual, baixa o recurso via `self.loader.load(&css_url)` e mescla as regras em `StyleSheet` antes de processar as tags `<style>` inline (respeitando a ordem de cascata).
- Falhas ao carregar um CSS externo não interrompem o carregamento da página (fallback seguro).

## 3. Verificação
- Teste adicionado: `browser/jinn-browser/tests/external_stylesheet_tests.rs`.
- A geração de ISO para VirtualBox permanece bloqueada até que os marcos de renderização (`jinn-os.dev.br` e, posteriormente, `youtube.com`) apresentem fidelidade visual comprovada.

## 4. Próximos passos escalados
1. Validar regras CSS completas (variáveis CSS, media queries, grid/flex modernos) usadas por `jinn-os.dev.br`.
2. Comparar saída renderizada do `jinn-browser` com navegador externo.
3. Só após fidelidade visual comprovada: gerar a ISO para teste no VirtualBox.
