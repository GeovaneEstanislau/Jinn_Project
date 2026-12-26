# JINN-AH-PROVIDERS-001-A2 — Credential Manager (Operações e Segurança)

**Projeto:** Jinn AI Agent Hub  
**Licença:** GPL-3.0-or-later  
**Branch:** `wip/responsible-alpha-distribution`  
**HEAD:** `e591cd7753173c4b222c1ae1e053cc31f210bdb8`  
**Estado:** `IMPLEMENTED` / `VERIFIED` (operações do `CredentialManager`, testes unitários, compile e bundle); integração visual na Webview (`hubViewProvider.ts`) fica como próxima entrega incremental antes de `B1`.

## 1. Alterações em `src/providers/credentialManager.ts`
- Mantido suporte a múltiplas credenciais por provedor **sem limite artificial de 5**.
- Segredos armazenados exclusivamente no `SecretStore` (VS Code `SecretStorage`); metadados não sensíveis no `MetadataStore`.
- Adicionados os métodos:
  - `renameCredential(credentialId, displayName)`
  - `updateStatus(credentialId, status)` (com `lastValidatedAt` e `updatedAt`)

## 2. Testes
- `tests/credentialManagerAndRouting.test.ts`: **6/6 passed** (inclui novo teste de rename + atualização de status garantindo ausência de segredos no JSON de metadados).
- `tests/manualRoutingIntegration.test.ts`: **6/6 passed**.
- `tests/recoveryStep.test.ts`: **11/11 passed**.

## 3. Restrições Respeitadas
- Nenhum VSIX, commit, push, merge ou rebase realizado.
- `gguf/` e licença `GPL-3.0-or-later` preservados.
- `B1` **não** iniciada (aguardando avaliação conforme regra 14).
