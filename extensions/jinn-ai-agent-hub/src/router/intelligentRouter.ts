import { AIProvider, QuotaSnapshot } from "../providers/providerTypes";
import { ProviderRegistry } from "../providers/providerRegistry";

export type TaskType =
  | "SIMPLE_QUESTION" | "CODE_EXPLANATION" | "CODE_GENERATION" | "CODE_REFACTORING"
  | "BUG_FIX" | "CODE_REVIEW" | "TEST_GENERATION" | "ARCHITECTURE_DESIGN"
  | "REPOSITORY_ANALYSIS" | "MULTI_FILE_IMPLEMENTATION" | "DOCUMENTATION"
  | "DEBUGGING" | "TOOL_EXECUTION" | "LONG_RUNNING_TASK";

export interface TaskProfile {
  taskType: TaskType;
  complexity: "LOW" | "MEDIUM" | "HIGH";
  requiresToolCalling: boolean;
  estimatedContextSize: number;
}

export interface ProviderCapabilityMetadata {
  providerId: string;
  modelId: string;
  contextWindow: number;
  supportsToolCalling: boolean;
  qualityScoreForTask: Record<TaskType, number>;
}

export class TaskClassifier {
  classify(goal: string): TaskProfile {
    const lower = goal.toLowerCase();
    let taskType: TaskType = "CODE_GENERATION";
    let requiresToolCalling = true;
    let complexity: "LOW" | "MEDIUM" | "HIGH" = "MEDIUM";

    if (/test|spec/i.test(lower)) taskType = "TEST_GENERATION";
    else if (/refactor|clean/i.test(lower)) taskType = "CODE_REFACTORING";
    else if (/fix|bug|error/i.test(lower)) taskType = "BUG_FIX";
    else if (/explain|how/i.test(lower)) { taskType = "CODE_EXPLANATION"; requiresToolCalling = false; complexity = "LOW"; }
    else if (/inspect|analyze|read/i.test(lower)) taskType = "REPOSITORY_ANALYSIS";

    return { taskType, complexity, requiresToolCalling, estimatedContextSize: 16384 };
  }
}

export interface RoutingDecision {
  selectedProviderId: string;
  selectedModel: string;
  score: number;
  explanation: string;
  consideredProviders: { providerId: string; score: number; eligible: boolean; reason: string }[];
}

export class IntelligentProviderRouter {
  private readonly classifier = new TaskClassifier();
  private readonly capabilities = new Map<string, ProviderCapabilityMetadata>();

  constructor(
    private readonly registry: ProviderRegistry,
    defaultCapabilities: ProviderCapabilityMetadata[] = []
  ) {
    for (const cap of defaultCapabilities) {
      this.capabilities.set(cap.providerId, cap);
    }
  }

  registerCapability(metadata: ProviderCapabilityMetadata): void {
    this.capabilities.set(metadata.providerId, metadata);
  }

  async selectProvider(
    goal: string,
    candidateIds: string[],
    quotas: Map<string, QuotaSnapshot> = new Map(),
    preferences: { preferredProviderId?: string; localOnly?: boolean } = {}
  ): Promise<RoutingDecision> {
    const profile = this.classifier.classify(goal);
    const considered: { providerId: string; score: number; eligible: boolean; reason: string }[] = [];

    let bestProviderId: string | undefined;
    let bestModel = "default-model";
    let bestScore = -1;

    for (const id of candidateIds) {
      const provider = this.registry.get(id);
      if (!provider) {
        considered.push({ providerId: id, score: -1, eligible: false, reason: "Provider not registered." });
        continue;
      }

      const health = await provider.checkHealth();
      if (!health.available) {
        considered.push({ providerId: id, score: -1, eligible: false, reason: health.reason ?? "Provider unhealthy." });
        continue;
      }

      const quota = quotas.get(id);
      if (quota && quota.status === "EXHAUSTED") {
        considered.push({ providerId: id, score: -1, eligible: false, reason: "Quota exhausted." });
        continue;
      }

      if (preferences.localOnly && !/ollama|local/i.test(id)) {
        considered.push({ providerId: id, score: -1, eligible: false, reason: "Blocked by localOnly preference." });
        continue;
      }

      const caps = this.capabilities.get(id) ?? {
        providerId: id,
        modelId: "default",
        contextWindow: 128000,
        supportsToolCalling: true,
        qualityScoreForTask: {
          SIMPLE_QUESTION: 80, CODE_EXPLANATION: 80, CODE_GENERATION: 85, CODE_REFACTORING: 85,
          BUG_FIX: 90, CODE_REVIEW: 85, TEST_GENERATION: 85, ARCHITECTURE_DESIGN: 90,
          REPOSITORY_ANALYSIS: 85, MULTI_FILE_IMPLEMENTATION: 90, DOCUMENTATION: 80,
          DEBUGGING: 90, TOOL_EXECUTION: 85, LONG_RUNNING_TASK: 85
        }
      };

      if (profile.requiresToolCalling && !caps.supportsToolCalling) {
        considered.push({ providerId: id, score: -1, eligible: false, reason: "Does not support required tool calling." });
        continue;
      }

      let score = caps.qualityScoreForTask[profile.taskType] ?? 80;
      if (preferences.preferredProviderId === id) score += 25;
      if (quota && quota.remainingPercent !== undefined) {
        if (quota.remainingPercent > 50) score += 10;
        else if (quota.remainingPercent <= 20) score -= 20;
      }

      considered.push({ providerId: id, score, eligible: true, reason: `Eligible. Score: ${score}` });

      if (score > bestScore) {
        bestScore = score;
        bestProviderId = id;
        bestModel = caps.modelId;
      }
    }

    if (!bestProviderId) {
      throw new Error("No eligible provider found by IntelligentProviderRouter for task type: " + profile.taskType);
    }

    return {
      selectedProviderId: bestProviderId,
      selectedModel: bestModel,
      score: bestScore,
      explanation: `Selected ${bestProviderId} for task type ${profile.taskType} with score ${bestScore}.`,
      consideredProviders: considered
    };
  }
}

