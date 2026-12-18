import * as path from "path";
import * as vscode from "vscode";
import { WritePreview } from "./workspaceService";

let activeHighlightDecoration: vscode.TextEditorDecorationType | undefined;

export async function highlightLiveEdit(workspaceRoot: string | undefined, preview: WritePreview): Promise<void> {
  if (!vscode.window?.showTextDocument || !vscode.workspace?.openTextDocument) return;
  try {
    const root = workspaceRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const config = vscode.workspace.getConfiguration("jinnAgentHub");
    const externalRoots = config.get<string[]>("allowedExternalRoots") ?? [];
    const allowedRoots = [root, ...externalRoots].filter((r): r is string => Boolean(r));

    const rawPath = preview.path;
    const normalizedRelative = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const targetPath = path.isAbsolute(rawPath) ? path.resolve(rawPath) : (root ? path.resolve(root, normalizedRelative) : path.resolve(rawPath));

    let allowed = allowedRoots.length === 0;
    for (const allowedRoot of allowedRoots) {
      const resolvedRoot = path.resolve(allowedRoot);
      const relative = path.relative(resolvedRoot, targetPath);
      if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
        if (targetPath === resolvedRoot || targetPath.startsWith(resolvedRoot + path.sep) || targetPath.startsWith(resolvedRoot + "/")) {
          allowed = true;
          break;
        }
      }
    }
    if (!allowed) {
      throw new Error(`Live editor track blocked: path ${targetPath} is outside workspace or allowedExternalRoots.`);
    }

    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(targetPath));
    const editor = await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.One, preserveFocus: true, preview: false });

    const beforeText = (preview as any).before ?? (preview as any).originalContent ?? (preview as any).original ?? "";
    const afterText = (preview as any).after ?? (preview as any).content ?? (preview as any).modified ?? "";
    const { startLine, endLine } = findChangedLineRange(beforeText, afterText);
    const clampedStart = Math.max(0, Math.min(startLine, Math.max(0, document.lineCount - 1)));
    const clampedEnd = Math.max(clampedStart, Math.min(endLine, Math.max(0, document.lineCount - 1)));
    const range = new vscode.Range(clampedStart, 0, clampedEnd, document.lineAt(clampedEnd).text.length);

    editor.revealRange(range, vscode.TextEditorRevealType.InCenter);

    activeHighlightDecoration?.dispose();
    activeHighlightDecoration = vscode.window.createTextEditorDecorationType({
      backgroundColor: "rgba(46, 160, 67, 0.22)",
      isWholeLine: true
    });
    editor.setDecorations(activeHighlightDecoration, [range]);
    const decorationRef = activeHighlightDecoration;
    setTimeout(() => {
      decorationRef.dispose();
      if (activeHighlightDecoration === decorationRef) activeHighlightDecoration = undefined;
    }, 2500);
  } catch (error) {
    console.error("Live editor highlight error:", error);
    throw error;
  }
}

export function findChangedLineRange(before: string, after: string): { startLine: number; endLine: number } {
  const beforeLines = before.split(/\r?\n/);
  const afterLines = after.split(/\r?\n/);
  let start = 0;
  while (start < beforeLines.length && start < afterLines.length && beforeLines[start] === afterLines[start]) {
    start += 1;
  }
  let beforeEnd = beforeLines.length - 1;
  let afterEnd = afterLines.length - 1;
  while (beforeEnd >= start && afterEnd >= start && beforeLines[beforeEnd] === afterLines[afterEnd]) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  const endLine = Math.max(start, afterEnd);
  return { startLine: start, endLine };
}
