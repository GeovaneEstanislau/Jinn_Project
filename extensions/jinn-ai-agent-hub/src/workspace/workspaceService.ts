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
  private readonly ignoredDirectories = new Set(["node_modules", ".git", "dist", ".vite", "target", "out", "build", "coverage", ".vscode"]);
  private readonly excludedLockFiles = new Set(["Cargo.lock", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"]);
  private readonly excludedBinaryExtensions = new Set([".vsix", ".iso", ".bin", ".o", ".rlib"]);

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

  async readFile(filePath: string, offset?: number, limit?: number): Promise<Result<string>> {
    const assessment = this.assessRead(filePath);
    if (assessment.level === "BLOCKED") return failure("Access denied by workspace safety policy.");
    const target = this.resolve(filePath);
    if (!target.ok) return failure(target.message);
    try {
      const content = await fs.readFile(target.value, "utf8");
      if (offset === undefined && limit === undefined) {
        return success(content);
      }
      const lines = content.split(/\r?\n/);
      const total = lines.length;
      const start = Math.max(1, offset ?? 1);
      const count = Math.max(1, limit ?? total);
      const end = Math.min(total, start + count - 1);
      const slice = lines.slice(start - 1, end).join("\n");
      if (end < total || start > 1) {
        return success(`${slice}\n[truncado: exibindo linhas ${start}–${end} de ${total}; use offset=${end + 1} para continuar]`);
      }
      return success(slice);
    }
    catch (error: any) {
      if (error?.code === "EISDIR") return failure(`Target path is a directory, not a file: ${filePath}. Use list_tree to inspect directory contents or pass a specific file path to read_file.`, error);
      return failure(`Failed to read file: ${String(error)}`, error);
    }
  }

  diagnoseReadError(filePath: string, rawError?: any): {
    code: "ENOENT" | "EISDIR" | "EACCES" | "AMBIGUOUS";
    normalizedPath: string;
    scopeRoot: string;
    message: string;
  } {
    const scopeRoot = this.getRoot() ?? "workspace";
    const normalizedPath = filePath.replace(/\\/g, "/");
    const errCode = (rawError as any)?.code;
    if (errCode === "EISDIR" || /directory/i.test(String(rawError ?? ""))) {
      return { code: "EISDIR", normalizedPath, scopeRoot, message: `Target path is a directory: ${normalizedPath}` };
    }
    if (errCode === "EACCES" || errCode === "EPERM" || /Access denied|blocked/i.test(String(rawError ?? ""))) {
      return { code: "EACCES", normalizedPath, scopeRoot, message: `Access denied for ${normalizedPath}` };
    }
    return { code: "ENOENT", normalizedPath, scopeRoot, message: `File not found in active scope: ${normalizedPath}` };
  }

  async fileExists(filePath: string): Promise<Result<boolean>> {
    const target = this.resolve(filePath);
    if (!target.ok) return failure(target.message);
    try { await fs.access(target.value); return success(true); }
    catch (error: any) { return error?.code === "ENOENT" ? success(false) : failure(`Failed to inspect file: ${String(error)}`, error); }
  }

  async listTreeCompact(subPath?: string, depth = 2, maxEntries = 200): Promise<Result<string>> {
    const root = this.getRoot();
    if (!root) return failure("No active workspace folder found.");
    const maxDepth = Math.max(1, Math.min(4, depth));
    const cap = Math.max(1, maxEntries);
    let startDir = root;
    if (subPath && subPath.trim()) {
      const resolved = this.resolve(subPath.trim());
      if (!resolved.ok) return failure(resolved.message);
      startDir = resolved.value;
    }

    const lines: string[] = [];
    let totalCount = 0;
    let truncated = false;

    const visit = async (directory: string, currentDepth: number): Promise<void> => {
      if (currentDepth > maxDepth) return;
      const dirents = await fs.readdir(directory, { withFileTypes: true });
      dirents.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of dirents) {
        if (this.ignoredDirectories.has(entry.name)) continue;
        const absolute = path.join(directory, entry.name);
        const relative = path.relative(root, absolute).replace(/\\/g, "/");
        if (this.isSensitivePath(relative)) continue;
        totalCount += 1;
        if (lines.length < cap) {
          const indent = "  ".repeat(currentDepth - 1);
          const suffix = entry.isDirectory() ? "/" : "";
          lines.push(`${indent}${entry.name}${suffix}`);
        } else {
          truncated = true;
        }
        if (entry.isDirectory() && currentDepth < maxDepth) {
          await visit(absolute, currentDepth + 1);
        }
      }
    };

    try {
      await visit(startDir, 1);
      if (truncated) {
        lines.push(`truncado: exibindo ${lines.length} de ${totalCount} entradas; chame list_tree com path=<subpasta> ou depth maior`);
      }
      return success(lines.join("\n"));
    } catch (error) {
      return failure(`Failed to list workspace: ${String(error)}`, error);
    }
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

  async resolveScopedTarget(requestedPath: string): Promise<{ status: "exact" | "matched" | "ambiguous" | "not_found"; resolvedPath?: string; candidates: string[] }> {
    const exists = await this.fileExists(requestedPath);
    if (exists.ok && exists.value) {
      return { status: "exact", resolvedPath: requestedPath, candidates: [requestedPath] };
    }
    const tree = await this.listTree(200);
    if (!tree.ok) return { status: "not_found", candidates: [] };

    const targetNorm = requestedPath.replace(/\\/g, "/").toLowerCase();
    const targetBase = path.posix.basename(targetNorm).replace(/[^a-z0-9]/g, "");
    const files = tree.value.filter(e => e.type === "file").map(e => e.path);

    const exactBaseMatches = files.filter(f => path.posix.basename(f).toLowerCase() === path.posix.basename(targetNorm));
    if (exactBaseMatches.length === 1) {
      return { status: "matched", resolvedPath: exactBaseMatches[0], candidates: exactBaseMatches };
    }
    if (exactBaseMatches.length > 1) {
      return { status: "ambiguous", candidates: exactBaseMatches.slice(0, 5) };
    }

    const fuzzyMatches = files.filter(f => {
      const baseSlug = path.posix.basename(f).toLowerCase().replace(/[^a-z0-9]/g, "");
      return targetBase.length >= 3 && (baseSlug.includes(targetBase) || targetBase.includes(baseSlug));
    });

    if (fuzzyMatches.length === 1) {
      return { status: "matched", resolvedPath: fuzzyMatches[0], candidates: fuzzyMatches };
    }
    if (fuzzyMatches.length > 1) {
      return { status: "ambiguous", candidates: fuzzyMatches.slice(0, 5) };
    }
    return { status: "not_found", candidates: [] };
  }

  async searchText(query: string, maxResults = 50): Promise<Result<TextMatch[]>> {
    if (!query.trim()) return failure("Search query must not be empty.");
    const tree = await this.listTree(1000);
    if (!tree.ok) return failure(tree.message);
    const matches: TextMatch[] = [];
    for (const entry of tree.value) {
      if (entry.type !== "file" || matches.length >= maxResults) continue;
      if (this.isSearchExcluded(entry.path)) continue;
      const content = await this.readFile(entry.path);
      if (!content.ok || content.value.includes("\0")) continue;
      content.value.split(/\r?\n/).forEach((line, index) => {
        if (matches.length < maxResults && line.includes(query)) matches.push({ path: entry.path, line: index + 1, preview: line.slice(0, 240) });
      });
    }
    return success(matches);
  }

  private isSearchExcluded(relativePath: string): boolean {
    const normalized = relativePath.replace(/\\/g, "/");
    const parts = normalized.split("/");
    if (parts.some(part => this.ignoredDirectories.has(part))) return true;
    const baseName = parts[parts.length - 1] ?? "";
    if (this.excludedLockFiles.has(baseName)) return true;
    const ext = path.posix.extname(baseName).toLowerCase();
    return this.excludedBinaryExtensions.has(ext);
  }

  async findFilesByProportionalScore(query: string, limit = 5): Promise<Array<{ path: string; score: number }>> {
    const tree = await this.listTree(500);
    if (!tree.ok) return [];
    const normQuery = query.replace(/^%+|%+$/g, "").replace(/\\/g, "/").toLowerCase().trim();
    if (!normQuery) return [];
    const querySlug = normQuery.replace(/[^a-z0-9]/g, "");
    const queryIsTest = /test|spec/.test(normQuery);

    const scored: Array<{ path: string; score: number }> = [];
    for (const entry of tree.value) {
      if (entry.type !== "file" || this.isSearchExcluded(entry.path)) continue;
      const rel = entry.path.replace(/\\/g, "/");
      const base = path.posix.basename(rel).toLowerCase();
      const baseNoExt = base.replace(/\.[^.]+$/, "");
      const baseSlug = base.replace(/[^a-z0-9]/g, "");

      let score = 0;
      if (base === normQuery || rel.toLowerCase() === normQuery) {
        score = 1.0;
      } else if (baseNoExt === normQuery || baseSlug === querySlug) {
        score = 0.95;
      } else if (querySlug.length >= 3 && baseSlug.includes(querySlug)) {
        score = Math.min(0.9, 0.5 + 0.4 * (querySlug.length / Math.max(1, baseSlug.length)));
      } else if (querySlug.length >= 3 && rel.toLowerCase().includes(normQuery)) {
        score = 0.55;
      }

      if (score > 0 && !queryIsTest && /\.(test|spec)\.[^.]+$/i.test(base)) {
        score = Math.max(0.05, score - 0.25);
      }
      if (score > 0) {
        scored.push({ path: entry.path, score: Number(score.toFixed(4)) });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return scored.slice(0, limit);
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
    const hasBom = original.startsWith("\uFEFF");
    const body = hasBom ? original.slice(1) : original;
    const crlfCount = (body.match(/\r\n/g) ?? []).length;
    const lfOnlyCount = (body.replace(/\r\n/g, "").match(/\n/g) ?? []).length;
    const dominantEol = crlfCount >= lfOnlyCount && crlfCount > 0 ? "\r\n" : "\n";
    const hadFinalNewline = /\r?\n$/.test(body);

    let modified = body;
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index];
      if (!block || typeof block.search !== "string" || typeof block.replace !== "string" || !block.search) return failure(`Invalid SEARCH/REPLACE block at index ${index}.`);
      const convertedReplace = block.replace.replace(/\r?\n/g, dominantEol);
      let first = modified.indexOf(block.search);

      if (first >= 0) {
        if (modified.indexOf(block.search, first + block.search.length) >= 0) {
          return failure(`SEARCH block ${index + 1} is ambiguous in ${filePath}; it must occur exactly once.`);
        }
        modified = `${modified.slice(0, first)}${convertedReplace}${modified.slice(first + block.search.length)}`;
        continue;
      }

      // Pass 2: normalized line endings (CRLF/LF)
      const normMod = modified.replace(/\r\n/g, "\n");
      const normSearch = block.search.replace(/\r\n/g, "\n");
      const normFirst = normMod.indexOf(normSearch);
      if (normFirst >= 0) {
        if (normMod.indexOf(normSearch, normFirst + normSearch.length) >= 0) {
          return failure(`SEARCH block ${index + 1} is ambiguous in ${filePath}; it occurs multiple times.`);
        }
        const normReplace = block.replace.replace(/\r\n/g, "\n");
        const updatedNorm = `${normMod.slice(0, normFirst)}${normReplace}${normMod.slice(normFirst + normSearch.length)}`;
        modified = dominantEol === "\r\n" ? updatedNorm.replace(/\n/g, "\r\n") : updatedNorm;
        continue;
      }

      // Pass 3: tolerant whitespace (trailing whitespace + tabs/spaces per line), replacing in original slice
      const tolerant = this.findTolerantLineMatch(modified, block.search);
      if (tolerant.matches.length === 1) {
        const m = tolerant.matches[0];
        modified = `${modified.slice(0, m.start)}${convertedReplace}${modified.slice(m.end)}`;
        continue;
      }
      if (tolerant.matches.length > 1) {
        const linesList = tolerant.matches.map(m => `L${m.startLine}`).join(", ");
        return failure(`anchor aparece ${tolerant.matches.length} vezes (linhas ${linesList}); inclua mais contexto`);
      }

      const hint = this.diagnoseAnchorMismatch(modified, block.search);
      return failure(`SEARCH block ${index + 1} was not found in ${filePath}. ${hint}`);
    }

    if (!hadFinalNewline && /\r?\n$/.test(modified) && !/\r?\n$/.test(blocks[blocks.length - 1]?.replace ?? "")) {
      modified = modified.replace(/\r?\n$/, "");
    }
    const finalModified = hasBom ? `\uFEFF${modified}` : modified;
    return success({ path: filePath, original, modified: finalModified, diff: this.generateDiff(original, finalModified, filePath), risk });
  }

  async prepareReplaceLines(
    filePath: string,
    startLine: number,
    endLine: number,
    newText: string,
    expectedHash?: string
  ): Promise<Result<WritePreview>> {
    const risk = this.assessWrite(filePath);
    if (risk.level === "BLOCKED") return failure("Modification denied by workspace safety policy.");
    const target = this.resolve(filePath);
    if (!target.ok) return failure(target.message);
    let original: string;
    try { original = await fs.readFile(target.value, "utf8"); }
    catch (error) { return failure(`replace_lines requires an existing readable file: ${String(error)}`, error); }

    if (expectedHash) {
      const { createHash } = await import("crypto");
      const currentHash = createHash("sha256").update(original).digest("hex");
      if (currentHash !== expectedHash) {
        return failure(`File ${filePath} changed since last read (expected hash ${expectedHash.slice(0, 8)}, got ${currentHash.slice(0, 8)}). Re-read before replace_lines.`);
      }
    }

    const hasBom = original.startsWith("\uFEFF");
    const body = hasBom ? original.slice(1) : original;
    const dominantEol = body.includes("\r\n") ? "\r\n" : "\n";
    const lines = body.split(/\r?\n/);
    if (startLine < 1 || endLine < startLine || endLine > lines.length) {
      return failure(`Invalid line range ${startLine}-${endLine} for ${filePath} (1..${lines.length}).`);
    }
    const replacementLines = newText.replace(/\r?\n/g, "\n").split("\n");
    const updatedLines = [...lines.slice(0, startLine - 1), ...replacementLines, ...lines.slice(endLine)];
    const modifiedBody = updatedLines.join(dominantEol);
    const finalModified = hasBom ? `\uFEFF${modifiedBody}` : modifiedBody;
    return success({ path: filePath, original, modified: finalModified, diff: this.generateDiff(original, finalModified, filePath), risk });
  }

  private findTolerantLineMatch(content: string, search: string): { matches: Array<{ start: number; end: number; startLine: number }> } {
    const normLine = (line: string) => line.replace(/[ \t]+$/g, "").replace(/\t/g, "  ").replace(/ +/g, " ").trim();
    const searchLines = search.replace(/\r\n/g, "\n").split("\n").map(normLine);
    if (searchLines.length === 0) return { matches: [] };

    const lineOffsets: Array<{ start: number; end: number; text: string }> = [];
    let pos = 0;
    const rawLines = content.split(/\r?\n/);
    for (let i = 0; i < rawLines.length; i += 1) {
      const text = rawLines[i];
      const start = pos;
      const end = start + text.length;
      lineOffsets.push({ start, end, text });
      const eolLen = content.slice(end, end + 2) === "\r\n" ? 2 : content.slice(end, end + 1) === "\n" ? 1 : 0;
      pos = end + eolLen;
    }

    const matches: Array<{ start: number; end: number; startLine: number }> = [];
    for (let i = 0; i <= lineOffsets.length - searchLines.length; i += 1) {
      let ok = true;
      for (let j = 0; j < searchLines.length; j += 1) {
        if (normLine(lineOffsets[i + j].text) !== searchLines[j]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matches.push({
          start: lineOffsets[i].start,
          end: lineOffsets[i + searchLines.length - 1].end,
          startLine: i + 1
        });
      }
    }
    return { matches };
  }

  private diagnoseAnchorMismatch(content: string, search: string): string {
    const fileLines = content.split(/\r?\n/);
    const searchLines = search.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (searchLines.length === 0) return "Probable cause: empty or whitespace-only anchor.";
    const needle = searchLines[0];
    const matches: string[] = [];
    for (let i = 0; i < fileLines.length; i += 1) {
      if (fileLines[i].includes(needle) || (needle.length >= 8 && fileLines[i].trim().includes(needle.slice(0, Math.min(24, needle.length))))) {
        matches.push(`L${i + 1}: ${fileLines[i].trim().slice(0, 80)}`);
        if (matches.length >= 3) break;
      }
    }
    if (matches.length > 0) {
      return `Probable cause: whitespace/indentation or minor text difference. Closest lines: ${matches.join(" | ")}`;
    }
    return "Probable cause: target snippet does not exist in the current file.";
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