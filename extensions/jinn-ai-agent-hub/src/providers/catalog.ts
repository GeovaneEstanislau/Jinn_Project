export type AdapterFamily = "openai-compatible" | "anthropic" | "gemini" | "vscode-lm" | "native-experimental";

export type ProviderCategory =
  | "Principais"
  | "Nuvem"
  | "Inferência rápida"
  | "Laboratórios"
  | "Gateways"
  | "Editor"
  | "Locais";

export interface ProviderCatalogEntry {
  id: string;
  label: string;
  family: AdapterFamily;
  category: ProviderCategory;
  baseUrl: string | null;
  authScheme: "bearer" | "x-api-key" | "vscode-lm" | "aws-sigv4" | "oauth-adc" | "api-key-header" | "none";
  defaultModels?: string[];
  supportsTools: boolean;
  supportsStreaming: boolean;
  isLocal: boolean;
  docsUrl: string;
  verified: boolean;
  enabledByDefault: boolean;
  experimental?: boolean;
  todoNote?: string;
}

export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}

export function isLocalBaseUrl(baseUrl: string | null | undefined): boolean {
  if (!baseUrl) return false;
  try {
    const parsed = new URL(baseUrl);
    return isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function validateRemoteBaseUrl(baseUrl: string): { ok: true; url: string; isLocal: boolean } | { ok: false; reason: string } {
  try {
    const parsed = new URL(baseUrl.trim());
    const local = isLoopbackHost(parsed.hostname);
    if (!local && parsed.protocol !== "https:") {
      return { ok: false, reason: "Remote baseUrl must use https:// (http:// is only allowed for loopback hosts)." };
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, reason: "Unsupported protocol in baseUrl." };
    }
    return { ok: true, url: parsed.toString().replace(/\/$/, ""), isLocal: local };
  } catch {
    return { ok: false, reason: "Invalid baseUrl format." };
  }
}

export const PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  // Fase 1 — Verificados e habilitados
  {
    id: "openai",
    label: "OpenAI",
    family: "openai-compatible",
    category: "Principais",
    baseUrl: "https://api.openai.com/v1",
    authScheme: "bearer",
    defaultModels: ["gpt-4o", "gpt-4o-mini"],
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://platform.openai.com/docs/api-reference",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    family: "openai-compatible",
    category: "Gateways",
    baseUrl: "https://openrouter.ai/api/v1",
    authScheme: "bearer",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://openrouter.ai/docs/api-reference/overview",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "gemini",
    label: "Google Gemini",
    family: "gemini",
    category: "Principais",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    authScheme: "x-api-key",
    defaultModels: ["gemini-3.5-flash-lite", "gemini-3.5-flash"],
    supportsTools: true,
    supportsStreaming: false,
    isLocal: false,
    docsUrl: "https://ai.google.dev/api",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "anthropic",
    label: "Anthropic",
    family: "anthropic",
    category: "Principais",
    baseUrl: "https://api.anthropic.com/v1",
    authScheme: "x-api-key",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://docs.anthropic.com/en/api/messages",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    family: "openai-compatible",
    category: "Laboratórios",
    baseUrl: "https://api.deepseek.com/v1",
    authScheme: "bearer",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://api-docs.deepseek.com/",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "mistral",
    label: "Mistral",
    family: "openai-compatible",
    category: "Laboratórios",
    baseUrl: "https://api.mistral.ai/v1",
    authScheme: "bearer",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://docs.mistral.ai/api/",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "openai-compatible",
    label: "OpenAI Compatible (Genérico)",
    family: "openai-compatible",
    category: "Gateways",
    baseUrl: null,
    authScheme: "bearer",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://platform.openai.com/docs/api-reference/chat",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "ollama",
    label: "Ollama Local",
    family: "openai-compatible",
    category: "Locais",
    baseUrl: "http://127.0.0.1:11434/v1",
    authScheme: "none",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: true,
    docsUrl: "https://github.com/ollama/ollama/blob/main/docs/openai.md",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    family: "openai-compatible",
    category: "Locais",
    baseUrl: "http://127.0.0.1:1234/v1",
    authScheme: "none",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: true,
    docsUrl: "https://lmstudio.ai/docs/app/api/endpoints/openai",
    verified: true,
    enabledByDefault: true
  },

  // Fase 2 — Inferência rápida, laboratórios, gateways e Editor
  {
    id: "groq",
    label: "Groq",
    family: "openai-compatible",
    category: "Inferência rápida",
    baseUrl: "https://api.groq.com/openai/v1",
    authScheme: "bearer",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://console.groq.com/docs/openai",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "together",
    label: "Together AI",
    family: "openai-compatible",
    category: "Inferência rápida",
    baseUrl: "https://api.together.xyz/v1",
    authScheme: "bearer",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://docs.together.ai/docs/openai-api-compatibility",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    family: "openai-compatible",
    category: "Inferência rápida",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    authScheme: "bearer",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://docs.fireworks.ai/api-reference/introduction",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "xai",
    label: "xAI (Grok)",
    family: "openai-compatible",
    category: "Laboratórios",
    baseUrl: "https://api.x.ai/v1",
    authScheme: "bearer",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://docs.x.ai/api",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "vscode-lm",
    label: "VS Code LM API",
    family: "vscode-lm",
    category: "Editor",
    baseUrl: null,
    authScheme: "vscode-lm",
    supportsTools: false,
    supportsStreaming: true,
    isLocal: false, // Copilot/editor LM runs in the cloud; blocked under localOnly
    docsUrl: "https://code.visualstudio.com/api/extension-guides/language-model",
    verified: true,
    enabledByDefault: true
  },
  {
    id: "cerebras",
    label: "Cerebras",
    family: "openai-compatible",
    category: "Inferência rápida",
    baseUrl: "https://api.cerebras.ai/v1",
    authScheme: "bearer",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://inference-docs.cerebras.ai/openai",
    verified: false,
    enabledByDefault: false,
    todoNote: "TODO: Confirmar suporte completo a tool_calls e limites de header antes de habilitar."
  },
  {
    id: "sambanova",
    label: "SambaNova",
    family: "openai-compatible",
    category: "Inferência rápida",
    baseUrl: "https://api.sambanova.ai/v1",
    authScheme: "bearer",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://docs.sambanova.ai/cloud/docs/get-started/overview",
    verified: false,
    enabledByDefault: false,
    todoNote: "TODO: Confirmar endpoint e tool_calls em produção."
  },

  // Fase 3 — Nuvem / Experimental (autenticação própria)
  {
    id: "aws-bedrock",
    label: "AWS Bedrock",
    family: "native-experimental",
    category: "Nuvem",
    baseUrl: null,
    authScheme: "aws-sigv4",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://docs.aws.amazon.com/bedrock/latest/APIReference/welcome.html",
    verified: false,
    enabledByDefault: false,
    experimental: true,
    todoNote: "TODO: Implementar assinatura AWS SigV4 + configuração de região."
  },
  {
    id: "gcp-vertex",
    label: "GCP Vertex AI",
    family: "native-experimental",
    category: "Nuvem",
    baseUrl: null,
    authScheme: "oauth-adc",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://cloud.google.com/vertex-ai/docs/reference/rest",
    verified: false,
    enabledByDefault: false,
    experimental: true,
    todoNote: "TODO: Implementar OAuth2/ADC e configuração de projectId/location."
  },
  {
    id: "azure-openai",
    label: "Azure OpenAI",
    family: "native-experimental",
    category: "Nuvem",
    baseUrl: null,
    authScheme: "api-key-header",
    supportsTools: true,
    supportsStreaming: true,
    isLocal: false,
    docsUrl: "https://learn.microsoft.com/en-us/azure/ai-services/openai/reference",
    verified: false,
    enabledByDefault: false,
    experimental: true,
    todoNote: "TODO: Implementar rota por deployment + api-version e cabeçalho api-key."
  }
];
