import * as vscode from "vscode";
import { Logger } from "../core/logger";
import { Result, failure, success } from "../core/result";

const TEMPLATES: Record<string, string> = {
  "PROJECT_BIBLE.md": `# Project Bible\n\n## Project identity\n- Name:\n- Purpose:\n- Current version:\n\n## Source of truth\nThis directory is the canonical project context for Jinn Agent Hub.\n\n## Working principles\n- Verify repository state before changing files.\n- Never claim a task is complete without recorded evidence.\n- Keep provider-specific behavior outside the orchestration core.\n`,
  "ARCHITECTURE.md": `# Architecture\n\n## System overview\n\n## Modules and boundaries\n\n## Data flow\n\n## Security boundaries\n`,
  "ROADMAP.md": `# Roadmap\n\n| ID | Milestone | Status | Acceptance evidence |\n|---|---|---|---|\n| M0 | Extension foundation | IN_PROGRESS | Build and Extension Host smoke test |\n| M1 | Provider contracts and adapters | PENDING | Provider contract tests |\n| M2 | Agent routing and quota-aware fallback | PENDING | Router tests |\n| M3 | Project memory and context retrieval | PENDING | Persistence and retrieval tests |\n| M4 | Controlled tool execution | PENDING | Permission and recovery tests |\n`,
  "CURRENT_STATE.md": `# Current State\n\n- Status: FOUNDATION\n- Last verified:\n- Current milestone: M0 — Extension foundation\n- Known limitations: No real provider adapters or persistent database yet.\n- Next action: Implement and test the provider adapter contract.\n`,
  "AGENT_RULES.md": `# Agent Rules\n\n1. Inspect the repository and Git status before proposing changes.\n2. Read this Project Bible and the task-specific acceptance criteria.\n3. Do not overwrite user changes or discard uncommitted work.\n4. Make the smallest coherent change that satisfies the task.\n5. Run relevant tests and report exact commands and outcomes.\n6. Never mark a task VERIFIED without evidence.\n7. Ask before destructive operations, publishing, or credential changes.\n`,
  "DECISIONS.md": `# Architecture Decision Records\n\n## ADR-0001 — Provider-neutral core\n- Status: Accepted\n- Decision: Provider integrations implement a shared interface; provider-specific payloads remain inside adapters.\n- Rationale: Add or replace providers without rewriting orchestration logic.\n`,
  "TASKS.md": `# Tasks\n\n## M0 — Extension foundation\n- [ ] Install dependencies\n- [ ] Compile TypeScript\n- [ ] Bundle extension\n- [ ] Launch Extension Development Host\n- [ ] Verify sidebar and Project Bible initialization\n`,
  "CHANGELOG.md": `# Changelog\n\n## 0.1.0\n- Initial extension scaffold and modular architecture.\n- Added Project Bible initialization command.\n- Added provider, router and memory contracts (no live integrations yet).\n`
};

export class ProjectBibleService {
  constructor(private readonly logger: Logger) {}

  async initializeWorkspace(): Promise<Result<string>> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return failure("Open a folder or workspace before initializing the Project Bible.");

    const base = vscode.Uri.joinPath(folder.uri, ".jinn");
    try {
      await vscode.workspace.fs.createDirectory(base);
      for (const [name, content] of Object.entries(TEMPLATES)) {
        const target = vscode.Uri.joinPath(base, name);
        try {
          await vscode.workspace.fs.stat(target);
          continue; // Never overwrite existing user documentation.
        } catch {
          await vscode.workspace.fs.writeFile(target, Buffer.from(content, "utf8"));
        }
      }
      this.logger.info(`Project Bible initialized at ${base.fsPath}`);
      return success(base.fsPath);
    } catch (error) {
      this.logger.error(`Project Bible initialization failed: ${String(error)}`);
      return failure("Could not initialize the Project Bible. See the Jinn Agent Hub output channel.", error);
    }
  }
}
