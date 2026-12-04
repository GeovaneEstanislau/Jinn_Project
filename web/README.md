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
