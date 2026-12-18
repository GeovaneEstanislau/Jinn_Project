import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { RiskAssessment } from "../core/risk";
import { Result, failure, success } from "../core/result";

export interface WorkspaceEntry { path: string; type: "file" | "directory"; }
export interface TextMatch { path: string; line: number; preview: string; }
export interface WritePreview { path: string; original: string; modified: string; diff: string; risk: RiskAssessment; }
export interface ReplaceBlock { search: string; replace: string; }

export class WorkspaceService {
  private readonly sensitivePatterns = [/(^|\/)\.env[^/]*$/i, /(^|\/)(id_rsa[^/]*)$/i, /\.(pem|key|pfx)$/i, /(credential|secret|token)/i];
  private readonly ignoredDirectories = new Set(["node_modules", ".git", "dist", "out"]);

  constructor(private readonly rootPath?: string) {}

  private getRoot(): string | undefined { return this.rootPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath; }

  private resolve(relativePath: string): Result<string> {
    const root = this.getRoot();
    if (!root) return failure("No active workspace folder found.");
    const normalized = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
    
    // Check if path is absolute or relative
    let target = path.isAbsolute(relativePath) ? path.resolve(relativePath) : path.resolve(root, normalized);
    
    const config = typeof vscode !== "undefined" && vscode.workspace && typeof vscode.workspace.getConfiguration === "function"
      ? vscode.workspace.getConfiguration("jinnAgentHub")
      : undefined;
    const externalRoots = config?.get<string[]>("allowedExternalRoots") ?? [];
    const allowedRoots = [root, ...externalRoots];
    
    for (const allowedRoot of allowedRoots) {
      const resolvedRoot = path.resolve(allowedRoot);
      const relative = path.relative(resolvedRoot, target);
      if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
        if (target === resolvedRoot || target.startsWith(resolvedRoot + path.sep) || target.startsWith(resolvedRoot + "/")) {
          return success(target);
        }
      }
    }

    return failure("Access outside the workspace is blocked.");
  }

  isSensitivePath(relativePath: string): boolean {
    const normalized = relativePath.replace(/\\/g, "/").toLowerCase();
    return this.sensitivePatterns.some(pattern => pattern.test(normalized));
  }

  isIgnoredPath(relativePath: string): boolean { return relativePath.replace(/\\/g, "/").split("/").some(part => this.ignoredDirectories.has(part)); }

  assessRead(relativePath: string): RiskAssessment {
    if (this.isSensitivePath(relativePath) || this.isIgnoredPath(relativePath)) return { level: "BLOCKED", reason: "Sensitive or excluded workspace path." };
    const resolved = this.resolve(relativePath);
    return resolved.ok ? { level: "LOW_RISK_AUTO", reason: "Read inside allowed workspace." } : { level: "BLOCKED", reason: resolved.message };
  }

  assessWrite(relativePath: string): RiskAssessment {
    if (this.isSensitivePath(relativePath) || this.isIgnoredPath(relativePath)) return { level: "BLOCKED", reason: "Sensitive or excluded workspace path." };
    if (/^(package(-lock)?\.json|tsconfig\.json|esbuild\.js|\.github\/|\.vscode\/)/i.test(relativePath.replace(/\\/g, "/"))) return { level: "REQUIRE_APPROVAL", reason: "Build, CI, editor, or dependency configuration requires explicit approval." };
    return { level: "REQUIRE_APPROVAL", reason: "Workspace writes require an explicit reviewed diff." };
  }

  async readFile(filePath: string): Promise<Result<string>> {
    const assessment = this.assessRead(filePath);
    if (assessment.level === "BLOCKED") return failure("Access denied by workspace safety policy.");
    const target = this.resolve(filePath);
    if (!target.ok) return failure(target.message);
    try { return success(await fs.readFile(target.value, "utf8")); }
    catch (error: any) {
      if (error?.code === "EISDIR") return failure(`Target path is a directory, not a file: ${filePath}. Use list_tree to inspect directory contents or pass a specific file path to read_file.`, error);
      return failure(`Failed to read file: ${String(error)}`, error);
    }
  }

  async fileExists(filePath: string): Promise<Result<boolean>> {
    const target = this.resolve(filePath);
    if (!target.ok) return failure(target.message);
    try { await fs.access(target.value); return success(true); }
    catch (error: any) { return error?.code === "ENOENT" ? success(false) : failure(`Failed to inspect file: ${String(error)}`, error); }
  }

  async listTree(maxEntries = 200): Promise<Result<WorkspaceEntry[]>> {
    const root = this.getRoot();
    if (!root) return failure("No active workspace folder found.");
    const entries: WorkspaceEntry[] = [];
    const visit = async (directory: string): Promise<void> => {
      if (entries.length >= maxEntries) return;
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        if (entries.length >= maxEntries || this.ignoredDirectories.has(entry.name)) continue;
        const absolute = path.join(directory, entry.name);
        const relative = path.relative(root, absolute).replace(/\\/g, "/");
        if (this.isSensitivePath(relative)) continue;
        entries.push({ path: relative, type: entry.isDirectory() ? "directory" : "file" });
        if (entry.isDirectory()) await visit(absolute);
      }
    };
    try { await visit(root); return success(entries); }
    catch (error) { return failure(`Failed to list workspace: ${String(error)}`, error); }
  }

  async searchText(query: string, maxResults = 50): Promise<Result<TextMatch[]>> {
    if (!query.trim()) return failure("Search query must not be empty.");
    const tree = await this.listTree(1000);
    if (!tree.ok) return failure(tree.message);
    const matches: TextMatch[] = [];
    for (const entry of tree.value) {
      if (entry.type !== "file" || matches.length >= maxResults) continue;
      const content = await this.readFile(entry.path);
      if (!content.ok || content.value.includes("\0")) continue;
      content.value.split(/\r?\n/).forEach((line, index) => {
        if (matches.length < maxResults && line.includes(query)) matches.push({ path: entry.path, line: index + 1, preview: line.slice(0, 240) });
      });
    }
    return success(matches);
  }

  async prepareWrite(filePath: string, content: string): Promise<Result<WritePreview>> {
    const risk = this.assessWrite(filePath);
    if (risk.level === "BLOCKED") return failure("Modification denied by workspace safety policy.");
    const target = this.resolve(filePath);
    if (!target.ok) return failure(target.message);
    let original = "";
    try { original = await fs.readFile(target.value, "utf8"); }
    catch (error: any) { if (error?.code !== "ENOENT") return failure(`Failed to prepare write: ${String(error)}`, error); }
    return success({ path: filePath, original, modified: content, diff: this.generateDiff(original, content, filePath), risk });
  }

  async prepareReplaceInFile(filePath: string, blocks: ReplaceBlock[]): Promise<Result<WritePreview>> {
    if (!Array.isArray(blocks) || blocks.length === 0) return failure("replace_in_file requires at least one SEARCH/REPLACE block.");
    const risk = this.assessWrite(filePath);
    if (risk.level === "BLOCKED") return failure("Modification denied by workspace safety policy.");
    const target = this.resolve(filePath);
    if (!target.ok) return failure(target.message);
    let original: string;
    try { original = await fs.readFile(target.value, "utf8"); }
    catch (error) { return failure(`replace_in_file requires an existing readable file: ${String(error)}`, error); }
    let modified = original;
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index];
      if (!block || typeof block.search !== "string" || typeof block.replace !== "string" || !block.search) return failure(`Invalid SEARCH/REPLACE block at index ${index}.`);
      const first = modified.indexOf(block.search);
      if (first < 0) return failure(`SEARCH block ${index + 1} was not found in ${filePath}.`);
      if (modified.indexOf(block.search, first + block.search.length) >= 0) return failure(`SEARCH block ${index + 1} is ambiguous in ${filePath}; it must occur exactly once.`);
      modified = `${modified.slice(0, first)}${block.replace}${modified.slice(first + block.search.length)}`;
    }
    return success({ path: filePath, original, modified, diff: this.generateDiff(original, modified, filePath), risk });
  }

  async applyWrite(preview: WritePreview): Promise<Result<void>> {
    if (preview.risk.level === "BLOCKED") return failure("Blocked write cannot be applied.");
    const target = this.resolve(preview.path);
    if (!target.ok) return failure(target.message);
    try { await fs.mkdir(path.dirname(target.value), { recursive: true }); await fs.writeFile(target.value, preview.modified, "utf8"); return success(undefined); }
    catch (error) { return failure(`Failed to write file: ${String(error)}`, error); }
  }

  generateDiff(original: string, modified: string, filename: string): string {
    if (original === modified) return `--- a/${filename}\n+++ b/${filename}\n(no changes)`;
    const oldLines = original.split(/\r?\n/); const newLines = modified.split(/\r?\n/);
    return [`--- a/${filename}`, `+++ b/${filename}`, `@@ -1,${oldLines.length} +1,${newLines.length} @@`, ...oldLines.map(line => `-${line}`), ...newLines.map(line => `+${line}`)].join("\n");
  }
}