# Portal Web Oficial do Jinn OS (`jinn-os.dev.br`)

Este repositório contém a aplicação web completa do portal oficial do **Jinn OS**, projetada como uma experiência imersiva de simulação de desktop de sistema operacional (baseada na interface XFCE / Cairo-Dock com o papel de parede temático).

---

## 🚀 Tecnologias Empregadas

- **Interface & Design:** HTML5 / CSS3 / Tailwind CSS com estética *Glassmorphism*, paleta Dr460nized / Obsidian Glass.
- **Dock Dinâmica:** Cairo-Dock flutuante com reflexos translúcidos e zoom com amortecimento elástico cúbico.
- **Menu Iniciar:** Whisker Menu com categorização e busca rápida em tempo real com links diretos para os arquivos no GitHub.
- **Terminal Interativo:** Emulador de terminal executável em JavaScript com interpretador de comandos do sistema (`help`, `uname -a`, `uptime`, `ps`, `ls`, `cat`, etc.).
- **Banco de Dados (Supabase):** Formulário de contato preparado para envio sem simulação de sucesso; aplique a política RLS documentada antes de configurá-lo.
- **Métricas & Marketing (Google Ads):** Tag existente inicia com consentimento negado; conversões Ads não estão configuradas nem são simuladas.

## Configuração segura do formulário Supabase

Antes de habilitar credenciais de produção no portal, aplique [`docs/security/supabase_jinn_messages_rls.sql`](../docs/security/supabase_jinn_messages_rls.sql) no **SQL Editor** do projeto Supabase correto. O script ativa e força RLS, migra os campos legados `sender_name`, `sender_contact` e `message_content` para `name`, `contact` e `content` sem descartar registros, permite somente `INSERT` da role `anon`, valida limites de tamanho e revoga privilégios de leitura, alteração e exclusão de `anon` e `authenticated`.

Após executar e verificar o SQL, configure `window.NEXT_PUBLIC_SUPABASE_URL` e `window.NEXT_PUBLIC_SUPABASE_ANON_KEY` antes de carregar `app.js`, usando a configuração de runtime do ambiente de hospedagem. A chave `anon`/publishable usada no navegador não deve ser tratada como segredo: a proteção depende das permissões e políticas RLS aplicadas no banco. Nunca coloque uma `service_role` key no frontend. Se a configuração pública do endpoint ou chave estiver ausente, o formulário informa que nada foi enviado; não há sucesso simulado.

---

## 📁 Estrutura de Arquivos

```text
web/
├── index.html            # Aplicação SPA completa (Desktop, Janelas e Dock)
├── style.css             # Estilos de vidro fosco, sombras, reflexos e animações
├── app.js                # Lógica do Window Manager, Terminal e Conexão Supabase
├── CNAME                 # Domínio personalizado (jinn-os.dev.br)
├── README.md             # Instruções de configuração e deploy
├── engineering/
│   └── index.html        # Página internacional de engenharia
└── assets/
    └── wallpaper.jpg # Papel de parede de alta resolução
```
