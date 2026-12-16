import * as path from "path";
import * as vscode from "vscode";
import { WritePreview } from "./workspaceService";

let activeHighlightDecoration: vscode.TextEditorDecorationType | undefined;

export async function highlightLiveEdit(workspaceRoot: string | undefined, preview: WritePreview): Promise<void> {
  if (!vscode.window?.showTextDocument || !vscode.workspace?.openTextDocument) return;
  try {
    const targetPath = path.isAbsolute(preview.path) || !workspaceRoot
      ? preview.path
      : path.join(workspaceRoot, preview.path);
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(targetPath));
    const editor = await vscode.window.showTextDocument(document, { preserveFocus: true, preview: false });

    const beforeText = (preview as any).before ?? (preview as any).originalContent ?? "";
    const afterText = (preview as any).after ?? (preview as any).content ?? "";
    const { startLine, endLine } = findChangedLineRange(beforeText, afterText);
    const clampedStart = Math.max(0, Math.min(startLine, Math.max(0, document.lineCount - 1)));
    const clampedEnd = Math.max(clampedStart, Math.min(endLine, Math.max(0, document.lineCount - 1)));
    const range = new vscode.Range(clampedStart, 0, clampedEnd, document.lineAt(clampedEnd).text.length);

    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);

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
  } catch {
    // Live editor highlight is best-effort and must never fail a file edit.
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
