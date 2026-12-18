import * as vscode from "vscode";

export interface LineRange {
  startLine: number;
  startChar: number;
  endLine: number;
  endChar: number;
}

export function computeHighlightRange(content: string, search?: string): LineRange {
  if (!search) return { startLine: 0, startChar: 0, endLine: 0, endChar: 0 };
  const index = content.indexOf(search);
  if (index < 0) return { startLine: 0, startChar: 0, endLine: 0, endChar: 0 };
  const before = content.slice(0, index).split(/\r?\n/);
  const matched = search.split(/\r?\n/);
  const startLine = before.length - 1;
  const startChar = before[before.length - 1].length;
  const endLine = startLine + matched.length - 1;
  const endChar = matched.length === 1 ? startChar + matched[0].length : matched[matched.length - 1].length;
  return { startLine, startChar, endLine, endChar };
}

export async function trackFileInEditor(filePath: string, search?: string): Promise<void> {
  try {
    const uri = vscode.Uri.file(filePath);
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc, { preview: true, preserveFocus: true });
    const lr = computeHighlightRange(doc.getText(), search);
    const range = new vscode.Range(lr.startLine, lr.startChar, lr.endLine, lr.endChar);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    const decoration = vscode.window.createTextEditorDecorationType({ backgroundColor: "rgba(255, 215, 0, 0.22)", isWholeLine: true });
    editor.setDecorations(decoration, [range]);
    setTimeout(() => decoration.dispose(), 2500);
  } catch {
    // Best-effort visual tracking; never block agent execution.
  }
}
