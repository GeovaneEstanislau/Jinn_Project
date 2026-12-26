# Task de Implementação 001: Rumo ao Jinn Browser Funcional e Confiável

**Data:** 26/12/2026  
**Status:** Planejamento de Implementação & Resolução de Lacunas  
**Alvo:** Renderização bem-sucedida de `https://jinn-os.dev.br/` e `https://youtube.com/` (Ambientes Internos e Externos) com o Espírito Jinn (Zero alocação ociosa, alta performance e IA nativa).

---

## 1. Diagnóstico de Lacunas Atuais (Por que o agente não respondia ou o navegador estava rudimentar)
1. **Ausência de Pipeline HTTP/TLS Completo no Browser Core:** O módulo de rede (`net` / requisições HTTP) em Rust no `jinn-browser` precisa lidar com redirecionamentos HTTP/HTTPS, handshake TLS 1.3 robusto, cookies e cabeçalhos de CORS exigidos por sites modernos como YouTube e portais institucionais.
2. **Parser HTML/CSS Incompleto:** O renderizador atual processa apenas subconjuntos estáticos. Para sites como YouTube (`youtube.com`), é exigido suporte a DOM dinâmico, execução de scripts complexos via motor JS e manipulação de árvores de elementos profundas.
3. **Gerenciamento de Mídia e Buffers para o YouTube:** O YouTube exige decodificação de vídeo (MSE - Media Source Extensions) e codecs de áudio/vídeo (WebM / H.264 / Opus) com buffers dedicados. Sem isso, abas de vídeo falham ao carregar ou travam.
4. **Isolamento e Ociosidade (Espírito Jinn):** A suspensão de abas inativas precisa ser integrada diretamente ao renderizador para que, ao carregar o YouTube em segundo plano, os streams de mídia sejam pausados ou desalocados instantaneamente para economizar RAM/CPU.

---

## 2. Fases da Nova Task de Implementação

### Fase 1: Hardening da Camada de Rede e Conectividade HTTP/TLS (`live_site_probe`)
* **Ação:** Atualizar o cliente HTTP/HTTPS do Jinn Browser em `browser/jinn-browser/src/` para suportar conexões TLS 1.3 seguras, tratamento de redirects 301/302, agentes de usuário (User-Agent) móveis/desktop realistas e cache DNS integrado.
* **Validação:** Executar o teste `cargo test --test live_site_probe` garantindo o sucesso no handshake e download bem-sucedido do HTML raiz de `https://jinn-os.dev.br/` e `https://youtube.com/`.

### Fase 2: Expansão do Parser HTML5 e CSSOM (`pipeline_render_html_css_js`)
* **Ação:** Expandir o parser em `browser/jinn-browser/src/tab.rs` e sub-módulos para suportar seletores CSS modernos, atributos de mídia, fontes e scripts assíncronos.
* **Validação:** Validar a construção correta da árvore DOM e árvore de estilos para `jinn-os.dev.br`, gerando imagens de teste (`.ppm`) precisas.

### Fase 3: Suporte a Media Source Extensions (MSE) e Buffers Multimídia (Foco no YouTube)
* **Ação:** Implementar o subsistema de buffer para áudio/vídeo em segundo plano no `jinn-browser`. Integrar a regra do Espírito Jinn: abas que reproduzem mídia mantêm buffers alocados; se pausadas ou colocadas em segundo plano sem reprodução, os buffers são zerados.
* **Validação:** Testar a abertura de `https://youtube.com/` e verificar o alocamento dinâmico de mídia apenas sob reprodução ativa.

### Fase 4: Integração do Jinn AI Core para Otimização de Leitura e Sumarização
* **Ação:** Ligar o `ai_core.rs` para atuar na sumarização automática do conteúdo extraído de `jinn-os.dev.br` e filtragem de anúncios pesados no YouTube.
* **Validação:** Testar comandos de IA integrados na interface do navegador.

---

## 3. Próximos Passos de Execução Imediata
Para iniciar a execução desta task via código:
1. Executar testes existentes de sonda de sites ao vivo para capturar os erros exatos de rede/TLS:
   ```bash
   cd browser/jinn-browser
   cargo test --test live_site_probe
   ```
2. Corrigir os pontos de falha no cliente HTTP/TLS e parser HTML.
3. Validar a renderização visual das páginas alvo.
