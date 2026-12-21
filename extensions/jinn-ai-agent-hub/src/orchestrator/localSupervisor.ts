import { HandoffBriefing } from "./contextEngine";
import { DeliverableItem } from "../router/continuityManager";

export type SupervisorAction =
  | "REQUEST_HUMAN"
  | "INVESTIGATE_UNKNOWN"
  | "CONTINUE_PENDING"
  | "VERIFY_ACCEPTANCE";

export interface SupervisorDecision {
  action: SupervisorAction;
  reason: string;
  source: "DETERMINISTIC";
  verified: true;
}

export interface SupervisorModelExplanation {
  text: string;
  source: "MODEL";
  verified: false;
}

export interface SupervisorResult {
  decision: SupervisorDecision;
  modelExplanation?: SupervisorModelExplanation;
}

export interface SupervisorModel {
  generate(request: {
    prompt: string;
    maxTokens?: number;
    temperature?: number;
    timeoutMs?: number;
  }): Promise<{ text: string }>;
}

export interface SupervisorInput {
  taskId: string;
  briefing: HandoffBriefing;
  deliverables?: readonly DeliverableItem[];
  reconciliationTaskId?: string;
  structuredConflicts?: readonly string[];
}

export interface LocalSupervisorOptions {
  enableModelExplanation?: boolean;
}

export class LocalSupervisor {
  constructor(
    private readonly model?: SupervisorModel,
    private readonly options: LocalSupervisorOptions = {}
  ) {}

  evaluate(input: SupervisorInput): SupervisorDecision {
    const conflicts = [...(input.structuredConflicts ?? [])];
    if (input.briefing.taskId !== input.taskId) {
      conflicts.push("taskId diverges from briefing taskId");
    }
    if (input.reconciliationTaskId !== undefined && input.reconciliationTaskId !== input.taskId) {
      conflicts.push("taskId diverges from reconciliation taskId");
    }
    if (input.briefing.status === "BUDGET_INSUFFICIENT") {
      conflicts.push("context budget is insufficient");
    }
    if (input.deliverables !== undefined && input.deliverables.length === 0) {
      conflicts.push("no deliverables are available");
    }
    if (conflicts.length > 0) {
      return {
        action: "REQUEST_HUMAN",
        reason: `Structured conflict or missing required input: ${conflicts.join("; ")}`,
        source: "DETERMINISTIC",
        verified: true
      };
    }

    if (
      input.briefing.unknownItems.length > 0 ||
      input.briefing.diagnostics.some(d => {
        const normalized = d.toLowerCase();
        return normalized.includes("hash_diverged") ||
          normalized.includes("hash diverged") ||
          normalized.includes("lacks evidence") ||
          normalized.includes("completed without evidence");
      })
    ) {
      return {
        action: "INVESTIGATE_UNKNOWN",
        reason: "UNKNOWN state, divergent hash, or missing evidence requires investigation",
        source: "DETERMINISTIC",
        verified: true
      };
    }

    if (input.briefing.pendingItems.length > 0) {
      return {
        action: "CONTINUE_PENDING",
        reason: "One or more deliverables remain pending",
        source: "DETERMINISTIC",
        verified: true
      };
    }

    return {
      action: "VERIFY_ACCEPTANCE",
      reason: "No structured conflict, UNKNOWN state, or pending deliverable remains",
      source: "DETERMINISTIC",
      verified: true
    };
  }

  async supervise(input: SupervisorInput): Promise<SupervisorResult> {
    const decision = this.evaluate(input);
    if (!this.model || this.options.enableModelExplanation !== true) {
      return { decision };
    }

    const prompt = [
      "Explain this deterministic supervisor decision in one short sentence.",
      "The text is explanatory only and must not change the action.",
      `Action: ${decision.action}`,
      `Reason: ${decision.reason}`
    ].join("\n");

    try {
      const response = await this.model.generate({
        prompt,
        maxTokens: 80,
        temperature: 0,
        timeoutMs: 5_000
      });
      const explanation = typeof response.text === "string" ? response.text.trim() : "";
      if (!explanation) {
        return { decision };
      }
      return {
        decision,
        modelExplanation: {
          text: explanation,
          source: "MODEL",
          verified: false
        }
      };
    } catch {
      return { decision };
    }
  }
}
