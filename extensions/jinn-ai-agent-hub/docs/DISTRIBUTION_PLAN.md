# Distribution Plan — GitHub, VS Code Marketplace, and Open VSX

**Status:** preparation only. This document does not authorize repository creation, publication, namespace registration, DNS changes, or a public release.

## 1. Channels and release principle

The intended channels are GitHub source/releases, Visual Studio Marketplace, Open VSX Registry, and a static information site at `jinn-os.dev.br`. The validation pipeline and packaging artifact must be successful before a maintainer considers publication.

## 2. Current metadata assessment

| Metadata | Current value | Release readiness |
| --- | --- | --- |
| `name` | `jinn-ai-agent-hub` | Candidate; validate availability before publishing. |
| `publisher` | `jinn-os` | Official identifier; registration/ownership must be completed before publication. |
| `displayName` | `Jinn AI Agent Hub` | Candidate. |
| `version` | `0.1.0` | Scaffold baseline; not declared publicly released. |
| `description` | Local-first surgical developer-agent wording | Aligned with the product direction. |
| `engines.vscode` | `^1.95.0` | Validate against APIs and target support policy before release. |
| `repository` | `https://github.com/GeovaneEstanislau/jinn-ai-agent-hub` | Configured; create/verify the remote before publication. |
| `license` | `GPL-3.0-or-later` | Configured with a bundled `LICENSE` file. |
| `icon` | Missing | A PNG icon with confirmed provenance is required before registry publication. |
| `categories` | `Other`, `Machine Learning` | Candidate; review against Marketplace taxonomy. |
| `keywords` | Missing | Add only after product positioning is approved. |

## 3. Publisher and namespace decision

The VS Code publisher identifier and the Open VSX namespace should be aligned where possible, producing a stable extension identifier such as `<publisher>.jinn-ai-agent-hub`.

Candidate identifiers requiring owner availability checks and approval:

1. `jinn-os` — aligned with the planned domain and existing provisional metadata.
2. `jinn-labs` — shorter organizational alternative.
3. `jinn-dev` — product-focused alternative, but less aligned with the Jinn OS brand.

Do not register any publisher or namespace until the owner chooses an identifier and confirms legal ownership/availability in both services.

## 4. VSIX contents and exclusions

The `.vscodeignore` file excludes source, tests, local logs, node modules, audit artifacts, documentation, CI definitions, and the future static site. The package should retain `dist/**`, `package.json`, `README.md`, the extension's runtime assets, and—after licensing is approved—the applicable license/notice files.

Before release, run `vsce ls` and manually review the resulting file list. In particular, verify that no `.env`, credentials, test logs, lockfile analysis artifacts, local VSIX files, or unneeded source maps are included.

## 5. Marketplace preparation

Prerequisites before publication:

- approved publisher account and extension name;
- final license and repository metadata;
- PNG icon and screenshots with documented provenance;
- package validation through `vsce package` and `vsce ls`;
- Marketplace-required publisher agreements and identity verification;
- approved Trusted Publishing/OIDC setup, if enabled for the chosen publisher.

## 6. Open VSX preparation

Prerequisites before publication:

- approved Open VSX namespace matching the intended publisher where possible;
- acceptance of the Eclipse Foundation Publisher Agreement by the responsible account holder;
- validated VSIX and release metadata;
- a protected CI secret only if the officially supported Open VSX publishing flow requires it.

No Open VSX token may appear in source, package metadata, workflow logs, docs, or test fixtures.

## 7. Static-site proposal

GitHub Pages is a suitable first hosting candidate because the intended site is static and requires no Jinn backend. A proposed local source tree is `site/` with English and Portuguese pages, but it is excluded from the VSIX.

Proposed sections: product overview, current capabilities and limitations, installation, provider configuration, privacy, security, roadmap, licensing status, documentation, and links that are activated only after the relevant channels exist.

No DNS, Pages configuration, or site deployment is authorized by this plan.