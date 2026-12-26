# Jinn AI Agent Hub

O Jinn AI Agent Hub é uma extensão em desenvolvimento para o Visual Studio Code voltada a programação assistida por agentes de IA.

Seu objetivo é ajudar desenvolvedores a investigar projetos, planejar alterações, trabalhar com contexto local e validar resultados. O produto é **local-first**: não exige um servidor central do Jinn para funcionar e o usuário escolhe/configura seus próprios provedores de IA.

## Situação atual

A versão-base é `0.1.0`. A fundação M1 contém contratos neutros de provedores, um adaptador inicial compatível com APIs no formato OpenAI, provedores simulados para testes, estados básicos de tarefa, proteções iniciais para arquivos sensíveis e executor de terminal com bloqueios básicos.

Isto **não** representa ainda um agente de programação completo. Aprovação humana integrada, persistência durável, busca/indexação completa do workspace, reconciliação robusta de operações e interface de execução permanecem em desenvolvimento.

## Instalação para desenvolvimento

```bash
npm ci
npm run compile
npm test
npm run bundle
```

Abra a pasta da extensão no VS Code e pressione `F5` para iniciar o Extension Development Host.

## Provedores e dados

Credenciais de provedores devem usar exclusivamente o VS Code SecretStorage. Quando uma operação de IA for solicitada, o Jinn poderá transmitir ao provedor configurado as mensagens, prompts e trechos de contexto necessários para aquela operação. Não envie segredos e revise as configurações do provedor antes de usá-lo.

Consulte também:

- [Privacidade](PRIVACY.md)
- [Segurança](SECURITY.md)
- [Roadmap](ROADMAP.md)
- [Plano de distribuição](DISTRIBUTION_PLAN.md)