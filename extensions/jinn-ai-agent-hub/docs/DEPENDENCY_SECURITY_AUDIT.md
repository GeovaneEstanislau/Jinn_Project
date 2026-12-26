# Jinn AI Agent Hub — Dependency Security Audit (Scaffold 0.1.0)

**Project:** Jinn AI Agent Hub  
**Version:** 0.1.0  
**Target Directory:** `D:\Projetos\Jinn\extensions\jinn-ai-agent-hub`  
**Date:** 14/12/2026  

---

## 1. Executive Summary

This audit report investigates the dependency tree, vulnerability warnings reported by `npm audit`, and esbuild installation scripts for the Jinn AI Agent Hub 0.1.0 scaffold.

**Key Findings:**
- **Total Vulnerabilities:** 6 (3 moderate, 1 high, 2 critical).
- **Production Impact:** **Zero**. All vulnerable packages belong exclusively to `devDependencies` (`vitest`, `vite`, `esbuild`), used strictly during local build and test execution. They are excluded from the packaged VS Code extension (`dist/extension.js`).
- **Esbuild Duplication:** Two versions are present (`0.24.2` as a direct dependency for bundling, and `0.21.5` as a transitive dependency required by `vite` / `vitest`). Both are standard and expected in this toolchain combination.
- **Recommendation:** Do **not** run `npm audit fix --force`, as it would force major semver bumps (e.g., Vitest to v5), risking test runner instability and breaking changes without production benefits.

---

## 2. Vulnerability Inventory

According to `npm audit --json`, the following 6 vulnerabilities were detected:

| Package | Severity | Direct / Transitive | Affected Range | Primary Advisory / Title | Fix Available (SemVer Major) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **@vitest/mocker** | Moderate | Transitive (`vitest`) | `<=4.1.11` | Path Traversal / Arbitrary File Read (`GHSA-82fw-gwwq-j7x9`) | Vitest v5.1.2 |
| **esbuild** | Moderate | Direct (`0.24.2`) & Transitive (`0.21.5`) | `<=0.24.2` | Dev Server Request Forgery / CORS bypass (`GHSA-67mh-4wv8-2f99`) | esbuild v0.28.2 |
| **tinypool** | Critical | Transitive (`vitest`) | `<=2.1.1` | Prototype Pollution leading to RCE (`GHSA-5gmw-xhrv-c9v3`) | Vitest v5.1.2 |
| **vite** | High | Transitive (`vitest`) | `<=6.4.3` | Path Traversal / Command Execution via launch-editor (`GHSA-587h-7wmj-h5pm`) | Vitest v5.1.2 |
| **vite-node** | Moderate | Transitive (`vitest`) | `<=2.2.0-beta.2` | Dependency tree association with vulnerable Vite | Vitest v5.1.2 |
| **vitest** | Critical | Direct (`2.1.9`) | `<=4.1.10` | UI Server Arbitrary File Read / Execution (`GHSA-5xrq-8626-4rwp`) | Vitest v5.1.2 |

### Detailed Analysis of Impact
- **Test Server / Dev Server context:** The vulnerabilities in `vitest`, `vite`, and `tinypool` relate to local test runner UI servers or mocking features. Since the test suite (`npx vitest run`) executes non-interactively in a controlled local environment and is never exposed as a production network service, the practical exploitability risk in this development context is negligible.
- **Extension Runtime context:** VS Code extensions run inside the VS Code Extension Host (Node.js sandbox). None of these test tools or build tools are bundled into `dist/extension.js`.

---

## 3. Esbuild Investigation

Executing `npm ls esbuild` revealed the following dependency tree:

```text
jinn-ai-agent-hub@0.1.0 D:\Projetos\Jinn\extensions\jinn-ai-agent-hub
├── esbuild@0.24.2
└─┬ vitest@2.1.9
  └─┬ vite@5.4.21
    └── esbuild@0.21.5
```

### Why two versions?
1. **`esbuild@0.24.2` (Direct):** Declared in `devDependencies` and explicitly invoked by `esbuild.js` to compile and bundle `src/extension.ts` into `dist/extension.js` for VS Code.
2. **`esbuild@0.21.5` (Transitive):** Pulled in as a dependency by `vite@5.4.21`, which underpins `vitest@2.1.9`. Vite bundles its own internal esbuild version for asset pre-bundling during test transforms.

### Installation Scripts & Policy
- The npm warning regarding unapproved install scripts for `esbuild` refers to postinstall scripts (`node install.js`) that download platform-specific binary executables for esbuild.
- This is normal behavior for esbuild and is required for it to execute native builds on Windows.

---

## 4. Dependency Structure & Coherence

- **`package.json` vs `package-lock.json`:** Fully synchronized and coherent.
- **Duplicates:** The presence of two esbuild minor versions (`0.24.2` and `0.21.5`) is standard npm tree behavior when tools pin different sub-dependencies.
- **VS Code Engine Compatibility:** Engines declare `"vscode": "^1.95.0"`, and `@types/node` is set to `^22.10.0`, matching modern extension guidelines.

---

## 5. Recommended Fixes & Risk Assessment

| Option | Action | Risk Level | Recommendation |
| :--- | :--- | :--- | :--- |
| **Option A** | Run `npm audit fix --force` | **High** | **Not Recommended.** Forces major version upgrades (Vitest v2 -> v5), risking breaking changes in test setup and configuration. |
| **Option B** | Accept current state (Dev-only vulnerabilities) | **Low / None** | **Recommended.** Vulnerabilities exist solely in test/build tooling (`devDependencies`) executed locally in controlled environments, with zero impact on the production extension. |
| **Option C** | Pin minor updates when available | **Low** | **Deferred.** Can be addressed incrementally in future milestones as upstream packages release patch versions. |

---

## 6. Pending Authorizations

1. **No dependency upgrades or modifications** are requested at this stage.
2. **Authorization requested:** Proceed with the entry into **M1 (Universal Adapter & Continuity Test)** maintaining the current validated foundation.
