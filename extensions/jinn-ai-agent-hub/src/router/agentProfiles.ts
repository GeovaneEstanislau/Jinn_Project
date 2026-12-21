import * as vscode from "vscode";

export interface AgentProfile {
  id: string;
  label: string;
  providerId: string;
  model: string;
  isLocal: boolean;
  enabled: boolean;
}

export const DEFAULT_AGENT_PROFILES: AgentProfile[] = [
  { id: "gpt-4o-mini", label: "OpenAI GPT-4o Mini", providerId: "openai", model: "gpt-4o-mini", isLocal: false, enabled: true },
  { id: "gpt-4o", label: "OpenAI GPT-4o", providerId: "openai", model: "gpt-4o", isLocal: false, enabled: true },
  { id: "anthropic-claude", label: "Anthropic Claude Sonnet", providerId: "anthropic", model: "claude-sonnet-4-5", isLocal: false, enabled: true },
  { id: "gemini-flash", label: "Google Gemini Flash", providerId: "gemini", model: "gemini-1.5-flash", isLocal: false, enabled: true },
  { id: "ollama-local", label: "Ollama Local Llama3.2", providerId: "ollama", model: "llama3.2", isLocal: true, enabled: true },
  { id: "opencode-default", label: "OpenCode Coder", providerId: "opencode", model: "opencode-coder-v1", isLocal: false, enabled: true },
  { id: "opencode-local", label: "OpenCode Local", providerId: "opencode", model: "opencode-coder-v1", isLocal: true, enabled: true }
];

export function getAgentProfiles(): AgentProfile[] {
  try {
    const cfg = vscode.workspace?.getConfiguration?.("jinnAgentHub");
    const custom = cfg?.get<AgentProfile[]>("agentProfiles");
    if (custom && Array.isArray(custom) && custom.length > 0) {
      return custom;
    }
  } catch {}
  return DEFAULT_AGENT_PROFILES;
}

export function isAgentProfileLocal(profileIdOrProviderId: string, profiles: AgentProfile[] = getAgentProfiles()): boolean {
  const found = profiles.find(p => p.id === profileIdOrProviderId || p.providerId === profileIdOrProviderId);
  if (found) return found.isLocal;
  if (/ollama|local|opencode-local/i.test(profileIdOrProviderId)) return true;
  return false;
}
