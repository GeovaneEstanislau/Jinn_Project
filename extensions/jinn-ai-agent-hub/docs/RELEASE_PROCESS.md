# Release Process and Automation

**Status:** prepared workflow design. No release, secret, publisher, or registry configuration is created by this document.

## 1. Versioning

Jinn intends to use Semantic Versioning.

- `0.1.0`: scaffold baseline; not asserted as publicly released.
- `0.2.0`: candidate for a first validated developer-agent foundation only after maintainers confirm its scope.
- `0.9.0`: candidate beta.
- `1.0.0`: candidate stable release after public validation and owner approval.

Version changes require a reviewed changelog entry, successful validation, confirmed licensing, and explicit maintainer authorization.

## 2. CI workflow

The validation workflow uses read-only repository permissions and runs on pull requests, pushes, and manual dispatch. It performs:

1. `npm ci`
2. `npm run compile`
3. `npm test`
4. `npm run bundle`
5. `npx --yes @vscode/vsce package --out artifacts/jinn-ai-agent-hub.vsix`
6. `npx --yes @vscode/vsce ls`
7. VSIX artifact upload for inspection

The workflow does not publish to any registry.

## 3. Release workflow

The release workflow is separated from CI and triggers only on a manually dispatched, SemVer-shaped tag reference. It rebuilds and uploads a VSIX as a GitHub Actions artifact. It deliberately contains no active Marketplace or Open VSX publication command.

Once explicitly authorized and configured by the owner, a future reviewed change may add Marketplace Trusted Publishing/OIDC, Open VSX publishing via the supported `ovsx` mechanism with a protected secret, and GitHub Release creation with least-privilege permissions.

## 4. Manual release gate

Before any publishing-enabled workflow is added or run, confirm final publisher/namespace, final GPL choice and `LICENSE` file, repository visibility and source availability, VSIX content review, icon/screenshot provenance, dependency/license inventory review, successful validation, an Extension Development Host smoke test, and explicit owner authorization for each external destination.