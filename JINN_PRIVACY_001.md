# Relatório de Auditoria de Privacidade e Telemetria — JINN-ENG-POLICY-001

**Documento:** `JINN_PRIVACY_001.md`  
**Projeto:** Jinn OS (Microkernel x86_64 / Aladdin Desktop / Portal Web)  
**Data da Auditoria:** 12 de Dezembro de 2026  
**Escopo:** Auditoria estática de `web/tracking.js`, integrações web (`web/index.html`, Google Tag / Google Ads `AW-884426711`, Google SWG, Supabase) e conformidade com a LGPD (Lei Geral de Proteção de Dados - Lei nº 13.709/2018).

---

## 1. Sumário Executivo

Este relatório apresenta a auditoria técnica de privacidade e telemetria do portal web do Jinn OS em conformidade com a política interna **JINN-ENG-POLICY-001**. A análise examinou exaustivamente o script de rastreamento (`web/tracking.js`), as marcações de tags do Google Ads, os formulários de contato e a interação do usuário na interface web.

O código analisado demonstra uma postura inicial conservadora e orientada à privacidade (configurando o Consent Mode como `denied` por padrão e abstendo-se de coletar dados textuais de formulários ou comandos de terminal). No entanto, foram identificadas oportunidades de melhoria arquitetural — especialmente no que tange à disponibilização de um banner interativo de consentimento (opt-in/opt-out) para atender plenamente aos requisitos de transparência e revogação da LGPD.

---

## 2. Resposta aos 10 Itens de Verificação da Política

### 1. Identificação de Todos os Eventos Capturados
O script `web/tracking.js` monitora e dispara os seguintes eventos customizados através da API `gtag`:
- `download_iso_click`: Disparado quando o usuário clica no link de download da imagem ISO (`jinn.iso`).
- `github_link_click`: Disparado quando o usuário clica em links externos direcionados para `github.com`.
- `engineering_page_view`: Disparado automaticamente ao carregar a página `/engineering`.
- `deep_technical_read`: Disparado quando o elemento `#architecture` permanece visível por pelo menos 30 segundos contínuos na página `/engineering`.
- `conversion`: Evento padrão do Google Ads associado aos rótulos de conversão configurados.

### 2. Dados Enviados em Cada Evento
- **`download_iso_click`**: `{ event_category: 'Engagement', file: 'jinn.iso' }` + envio de conversão Google Ads.
- **`github_link_click`**: `{ event_category: 'Engagement', link_domain: 'github.com' }` + envio de conversão Google Ads.
- **`engineering_page_view`**: `{ event_category: 'Engagement', page_path: '/engineering/' }`.
- **`deep_technical_read`**: `{ event_category: 'Engagement', page_path: '/engineering/#architecture' }` + envio de conversão Google Ads.
- **Payload genérico de conversão**: `{ send_to: 'AW-884426711/<label>' }`.

### 3. Destinos, Endpoints, Scripts Externos e Integrações
- **Google Tag / Google Ads**: Endpoint `https://www.googletagmanager.com/gtag/js?id=AW-884426711` carregado em `web/index.html`.
- **Google SWG (Subscriptions & Paywall Basic)**: `https://news.google.com/swg/js/v1/swg-basic.js`.
- **Supabase JS Client**: `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2`.
- **Tailwind CSS & Lucide Icons**: CDNs de estilização e ícones visuais.


### 4. Verificação do Google Tag Manager e Google Ads
- O script tag do Google Ads está presente em `web/index.html` configurando o Consent Mode v2 com o ID `AW-884426711`.
- No arquivo `tracking.js`, o objeto `ADS_CONVERSION_LABELS` define rótulos vazios (`''`) para as ações, evitando disparo acidental de conversões sem configuração prévia.

### 5. Comportamento Antes e Depois do Consentimento
- **Antes do consentimento**: O HTML inicial configura o Google Consent Mode com todos os parâmetros (`analytics_storage`, `ad_storage`, `ad_user_data`, `ad_personalization`) definidos como `'denied'`.
- **Depois do consentimento**: O site opera em modo estrito de negação até que haja interação explícita do usuário.

### 6. Verificação de Comandos de Terminal
- O terminal web simulado executa localmente no navegador. `tracking.js` **não** coleta nem transmite comandos digitados.

### 7. Verificação de URLs, Tokens e Identificadores
- URLs e caminhos transmitidos são estáticos (`page_path`, `link_domain`). Não há captura de query strings, tokens ou dados pessoais.

### 8. Verificação de Formulários
- O formulário de contato coleta dados enviados voluntariamente pelo usuário. `tracking.js` **não** intercepta ou despacha dados de formulários para ferramentas de publicidade ou analytics.

### 9. Verificação de Carregamento de Scripts Externos e Consentimento
- Scripts externos respeitam o Consent Mode v2 e carregam de forma assíncrona.

### 10. Verificação de Mecanismos de Opt-out e Revogação
- O sistema inicia com recusa padrão (`denied`), sendo recomendada a adição de um banner visual interativo para gestão granular de consentimento pelo usuário.

---

## 3. Categorização de Eventos

| Categoria | Eventos / Elementos | Finalidade | Tratamento LGPD |
|---|---|---|---|
| **Necessários para Funcionamento** | Nenhum | Operação essencial | N/A |
| **Métricas Operacionais** | Nenhum | Monitoramento | N/A |
| **Analytics** | `engineering_page_view`, `deep_technical_read` | Medição de engajamento técnico | Agregado / Anônimo |
| **Publicidade e Conversão** | `download_iso_click`, `github_link_click`, `conversion` | Medição de conversão de downloads | Requer Consentimento |
| **Potencialmente Pessoais / Sensíveis** | Nenhum | Dados de formulários e terminal | **Estritamente Proibido** |

---

## 4. Arquitetura de Telemetria Mínima Recomendada
1. **Coleta Proporcional**: Foco exclusivo em métricas de engajamento técnico (downloads de ISO e visualização de páginas de engenharia).
2. **Eventos Agregados**: Zero PII, sem endereços de IP brutos ou identificadores pessoais.
3. **Isolamento**: Zero registro de comandos de terminal ou dados de formulários.
4. **Separação Rigorosa**: Analytics e Publicidade isolados e subordinados ao Consent Mode.
5. **Transparência e Revogação**: Disponibilização de controles claros para visitantes.

---

## 5. Conclusão e Recomendação de Publicação

**Status de Publicação:** **PRECISA DE AJUSTES (Condicional para Produção em Escala)**

- **Justificativa**: `tracking.js` é seguro e não expõe dados sensíveis.
- **Ajustes Recomendados**:
  1. Adicionar banner visual de consentimento de cookies/LGPD na interface web.
  2. Configurar rótulos de conversão de anúncios apenas quando as campanhas estiverem ativas.
