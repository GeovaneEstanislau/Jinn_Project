# Security and Trust Boundaries

1. Store provider secrets only through VS Code SecretStorage.
2. Do not log prompts, source code, tokens, API keys or authorization headers by default.
3. Treat provider output, repository files and MCP tool output as untrusted input.
4. Require user approval before writing files, executing terminal commands, or invoking destructive Git operations.
5. A provider rate limit is a scheduling signal, not permission to evade provider terms or account limits.
6. Retry only when the operation is known to be safe. For requests that may have triggered tools or side effects, reconcile state before retrying with another provider.
7. Record agent identity, task ID, changed paths, validation commands and outcomes.
8. Do not transmit a workspace, prompt, diff, diagnostic, or tool result to a remote provider unless that data is selected for an authorized AI operation.
9. Treat sensitive-file filters and command blocklists as defense in depth; they are not replacements for explicit review and least privilege.
10. Never include provider credentials, release tokens, Open VSX tokens, Marketplace identities, or CI secrets in repository files, VSIX artifacts, screenshots, or logs.
