import * as vscode from "vscode";

export class Logger {
  private readonly output = vscode.window.createOutputChannel("Jinn AI Agent Hub");

  info(message: string): void {
    this.output.appendLine(`[INFO] ${new Date().toISOString()} ${message}`);
  }

  warn(message: string): void {
    this.output.appendLine(`[WARN] ${new Date().toISOString()} ${message}`);
  }

  error(message: string): void {
    this.output.appendLine(`[ERROR] ${new Date().toISOString()} ${message}`);
  }

  show(): void {
    this.output.show(true);
  }
}
