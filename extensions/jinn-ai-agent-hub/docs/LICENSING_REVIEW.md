# Licensing Review — GPL-3.0-only vs GPL-3.0-or-later

**Project:** Jinn AI Agent Hub  
**Status:** decision record and technical inventory; not legal advice.  
**Decision:** GPL-3.0-or-later approved for this extension; the official GPLv3 text is included in `LICENSE`.

## 1. Scope and current state

The package metadata declares `GPL-3.0-or-later`. The extension is distributed as JavaScript in a VSIX, with its corresponding TypeScript source expected to be made available in the repository for every distributed version.

This review covers the source tree, direct development dependencies, transitive packages recorded in `package-lock.json`, and assets expected to enter a VSIX. It does **not** replace review by qualified legal counsel before public distribution.

## 2. GPL options

| Topic | GPL-3.0-only (`GPL-3.0`) | GPL-3.0-or-later |
| --- | --- | --- |
| Recipient's version choice | May use the work only under GPL version 3. | May use it under GPL version 3 or any later GPL version published by the FSF. |
| Copyleft on distributed modified versions | Corresponding source and GPLv3 notices must remain available under GPLv3. | Same baseline obligation, with the additional recipient option for later GPL versions. |
| Patent and anti-tivoization provisions | GPLv3 provisions apply. | GPLv3 provisions apply unless a recipient chooses a later GPL version. |
| Maintainer governance | Freezes the project to GPLv3 unless relicensing is separately arranged. | Delegates part of future-version choice to recipients. |
| Ecosystem flexibility | More conservative and predictable. | Usually more flexible for future GPL-family compatibility. |

Both options are strong copyleft licenses. Neither one prevents commercial use; each requires corresponding source and preservation of license notices when a covered modified work is conveyed.

## 3. Distribution obligations for a VSIX

For a GPL-covered release distributed through GitHub, the Visual Studio Marketplace, Open VSX, or direct VSIX download, maintainers should:

1. Provide the complete corresponding source for that exact release, including build scripts and source needed to generate the distributed extension.
2. Include a copy of the selected GPL text and preserve copyright, warranty, and attribution notices.
3. State material modifications in redistributed modified versions where required by the license.
4. Ensure the VSIX metadata, README, release notes, and repository identify where recipients can obtain the corresponding source.
5. Preserve third-party notices and comply with the licenses of separately distributed assets and dependencies.

The VSIX is a distribution artifact; minified/bundled JavaScript alone is not a sufficient substitute for corresponding source. A tagged source revision plus a release artifact and reproducible build instructions is the recommended operational model.

## 4. Dependency and asset inventory

### Direct dependencies declared by the project

| Package | Declared range | Role | License observed in installed metadata | GPLv3 distribution assessment |
| --- | --- | --- | --- | --- |
| `@types/node` | `^22.10.0` | Development typings | MIT | Generally compatible; development-only. |
| `@types/vscode` | `^1.95.0` | Development typings | MIT | Generally compatible; development-only. |
| `esbuild` | `^0.24.0` | Development bundler | MIT | Generally compatible; development-only, but review its generated artifact and notices. |
| `typescript` | `^5.7.2` | Development compiler | Apache-2.0 | Compatible with GPLv3; development-only. |
| `vitest` | `^2.1.8` | Development test runner | MIT | Generally compatible; development-only. |

### Transitive dependency review method

The lockfile is the authoritative version inventory for a reproducible install. Before a public release, CI should generate and archive a license report from every installed `node_modules/**/package.json`, then flag the following for human review:

- missing, custom, dual, or unclear license metadata;
- GPL-2.0-only, AGPL, proprietary, or non-commercial terms;
- bundled runtime code or assets whose license requires a notice in the VSIX;
- native binaries or post-install downloads that are included in the released artifact.

The current dependency set is used only for compile/test/bundle tooling. `node_modules` is excluded from the VSIX, and `esbuild.js` marks VS Code as external. This reduces distribution scope but does not remove the need to review what is actually bundled in `dist/extension.js`.

### Assets

- `resources/jinn.svg` is referenced by the Activity Bar contribution. Its provenance and copyright owner must be recorded before public release.
- No Marketplace/Open VSX PNG icon exists yet. A PNG icon must be created or licensed before setting `package.json.icon`.
- Demonstration images, screenshots, logos, and website assets require their own provenance and license record.

## 5. Compatibility conclusion

MIT, ISC, BSD-2-Clause, BSD-3-Clause, and Apache-2.0 are generally compatible with GPLv3 when their notice conditions are honored. Apache-2.0 is not compatible with GPLv2-only, which is one reason the GPLv3 family avoids that specific conflict.

This review found no intentional runtime third-party library in `package.json`; however, it cannot certify every transitive package or future asset as compatible solely from package metadata. The public-release gate must fail or require explicit review for missing/ambiguous licenses and must preserve notices for bundled or redistributed components.

## 6. Approved decision and remaining release checks

The approved license is **GPL-3.0-or-later**, allowing recipients to use version 3 or a later GPL version published by the Free Software Foundation.

Before public publication:

1. Confirm contributor copyright/assignment policy.
2. Confirm provenance of `resources/jinn.svg` and any planned PNG/screenshots.
3. Re-run the lockfile license inventory on the release commit.
4. Keep the official GPLv3 text in `LICENSE` with every distributed version.
5. Keep `package.json.license`, Marketplace metadata, Open VSX metadata, release notes, and source notices consistent.