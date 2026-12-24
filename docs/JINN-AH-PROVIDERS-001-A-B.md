# JINN-AH-PROVIDERS-001-A/B — RoutingMode e Credential Manager

**Projeto:** Jinn AI Agent Hub  
**Remote `origin`:** `https://github.com/GeovaneEstanislau/Jinn-PRO.git`  
**Branch:** `wip/responsible-alpha-distribution`  
**HEAD:** `e591cd7753173c4b222c1ae1e053cc31f210bdb8`  
**Estado:** `IMPLEMENTED` / `VERIFIED` (módulos fundacionais, testes unitários, compile e bundle); integração UI/Webview fica para `PROVIDERS-001-C/G`.

## 1. Arquivos Criados
- `extensions/jinn-ai-agent-hub/src/providers/credentialManager.ts`:
  - `CredentialManager` **sem limite artificial de 5 credenciais**.
  - Múltiplas credenciais por `providerId`.
  - Separação estrita entre `CredentialMetadata` (persistida em `MetadataStore`) e `secretValue` (armazenada exclusivamente em `SecretStore` / VS Code `SecretStorage`).
  - Operações: `addCredential`, `listCredentials`, `getPreferredCredential`, `setPreferred`, `setEnabled`, `removeCredential`, `getSecret`.
- `extensions/jinn-ai-agent-hub/src/router/routingMode.ts`:
  - `RoutingMode = "manual" | "automatic"` e `ProviderSelection`.
  - `resolveEffectiveSelection(...)`: no modo `"manual"`, a escolha explícita do usuário (ex.: `ollama`) **nunca** é sobrescrita silenciosamente por `gemini` ou outro provedor.
- `extensions/jinn-ai-agent-hub/tests/credentialManagerAndRouting.test.ts`:
  - 5 testes cobrindo 12 credenciais simultâneas, ausência de segredos no JSON de metadados, preferencial/desativar/excluir, preservação do modo manual (`ollama` permanece `ollama`) e funcionamento do modo automático.

## 2. Restrições Respeitadas
- Nenhum VSIX gerado, `gguf/` preservado.
- Nenhum commit, push, merge ou rebase realizado.
- Nenhuma licença ou remote alterados.
