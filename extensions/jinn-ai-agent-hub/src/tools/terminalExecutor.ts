import { exec } from "child_process";
import { promisify } from "util";
import { RiskAssessment } from "../core/risk";
import { Result, failure, success } from "../core/result";
import { Logger } from "../core/logger";

const execAsync = promisify(exec);

export interface ExecutionResult { stdout: string; stderr: string; exitCode: number; durationMs: number; truncated: boolean; }
export interface CommandPreview { command: string; cwd?: string; risk: RiskAssessment; }

export class TerminalExecutor {
  constructor(private readonly logger: Logger, private readonly maxOutputChars = 12000, private readonly defaultTimeoutMs = 120000) {}

  assessCommand(command: string): RiskAssessment {
    const lower = command.toLowerCase().trim();
    const blocked = ["rm -rf /", "rm -rf ~", "format c:", "diskpart", "shutdown /", "reboot", "git push --force", "git reset --hard", "del /f /s /q c:\\", "remove-item -recurse -force c:\\"];
    if (blocked.some(pattern => lower.includes(pattern))) return { level: "BLOCKED", reason: "Destructive system, disk, or irreversible Git command." };
    if (/\b(vsce|ovsx)\s+publish\b|\bgit\s+push\b|\bgh\s+release\b|\bcurl\b|\binvoke-webrequest\b|\bnpm\s+(install|ci)\b|\bpip\s+install\b|\bcargo\s+add\b/.test(lower)) return { level: "REQUIRE_APPROVAL", reason: "Network, publication, or dependency-changing command." };
    if (/\bnpm\s+(run\s+)?(compile|test|bundle|lint)\b|\bnpx\s+vitest\b|\btsc\b|\bcargo\s+test\b|\bgradlew\b.*\btest\b/.test(lower)) return { level: "REQUIRE_APPROVAL", reason: "Build, test, or linter command requires initial user approval." };
    if (/^(git\s+(status|diff|log)|dir\b|ls\b|get-childitem\b|findstr\b|rg\b)/.test(lower)) return { level: "LOW_RISK_AUTO", reason: "Local read-only diagnostic command." };
    return { level: "REQUIRE_APPROVAL", reason: "Unknown command requires explicit approval." };
  }

  preview(command: string, cwd?: string): CommandPreview { return { command, cwd, risk: this.assessCommand(command) }; }

  async runCommand(command: string, cwd?: string, timeoutMs = this.defaultTimeoutMs): Promise<Result<ExecutionResult>> {
    const risk = this.assessCommand(command);
    if (risk.level === "BLOCKED") return failure(`Blocked command: ${risk.reason}`);
    this.logger.info(`Executing approved terminal command (cwd: ${cwd || "default"}): ${command}`);
    const startedAt = Date.now();
    try {
      const { stdout, stderr } = await execAsync(command, { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 });
      return success(this.result(stdout, stderr, 0, startedAt));
    } catch (error: any) {
      return success(this.result(error.stdout ?? "", error.stderr ?? error.message ?? "", typeof error.code === "number" ? error.code : 1, startedAt));
    }
  }

  private result(stdout: string, stderr: string, exitCode: number, startedAt: number): ExecutionResult {
    const combined = `${stdout}\n${stderr}`;
    const truncated = combined.length > this.maxOutputChars;
    const trim = (value: string) => value.length > this.maxOutputChars ? `${value.slice(0, this.maxOutputChars)}\n...[truncated locally for model context]` : value;
    return { stdout: trim(stdout).trim(), stderr: trim(stderr).trim(), exitCode, durationMs: Date.now() - startedAt, truncated };
  }
}