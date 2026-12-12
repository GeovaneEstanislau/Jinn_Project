# Portal Web Oficial do Jinn OS (`jinn-os.dev.br`)

Este repositório contém a aplicação web completa do portal oficial do **Jinn OS**, projetada como uma experiência imersiva de simulação de desktop de sistema operacional (baseada na interface XFCE / Cairo-Dock com o papel de parede temático).

---

## 🚀 Tecnologias Empregadas

- **Interface & Design:** HTML5 / CSS3 / Tailwind CSS com estética *Glassmorphism*, paleta Dr460nized / Obsidian Glass.
- **Dock Dinâmica:** Cairo-Dock flutuante com reflexos translúcidos e zoom com amortecimento elástico cúbico.
- **Menu Iniciar:** Whisker Menu com categorização e busca rápida em tempo real com links diretos para os arquivos no GitHub.
- **Terminal Interativo:** Emulador de terminal executável em JavaScript com interpretador de comandos do sistema (`help`, `uname -a`, `uptime`, `ps`, `ls`, `cat`, etc.).
- **Banco de Dados (Supabase):** Formulário de contato preparado para envio sem simulação de sucesso; aplique a política RLS documentada antes de configurá-lo.
- **Métricas & Marketing (Google Ads):** Tag inicia com consentimento negado. `tracking.js` registra cliques de download/GitHub, contato confirmado e leitura técnica engajada. Eventos nomeados não são conversões; cada conversão Ads só é enviada quando seu rótulo real estiver preenchido.

## Conversões Google Ads

O arquivo `tracking.js` contém `ADS_CONVERSION_LABELS`, com entradas vazias para `download_iso`, `github_click`, `contact_submit` e `deep_technical_read`. Depois de copiar cada rótulo em **Metas > Conversões** no Google Ads, preencha apenas o valor correspondente. O ID já configurado é `AW-884426711`. Rótulos vazios não disparam `conversion`; os eventos de engajamento continuam sendo enviados sob o consentimento padrão negado. O formulário só registra contato após o envio confirmado pelo Supabase; leitura técnica profunda exige 30 segundos com a seção de arquitetura visível.

## 📁 Estrutura de Arquivos

```text
web/
├── index.html            # Aplicação SPA completa (Desktop, Janelas e Dock)
├── style.css             # Estilos de vidro fosco, sombras, reflexos e animações
├── app.js                # Lógica do Window Manager, Terminal e Conexão Supabase
├── tracking.js           # Eventos de engajamento e conversões condicionadas a rótulos reais
├── CNAME                 # Domínio personalizado (jinn-os.dev.br)
├── README.md             # Instruções de configuração e deploy
├── engineering/
│   └── index.html        # Página internacional de engenharia
└── assets/
    ├── wallpaper.jpg     # Papel de parede de alta resolução
    └── jinn-os-campaign-*.png # Peças horizontais e quadradas da campanha
```
