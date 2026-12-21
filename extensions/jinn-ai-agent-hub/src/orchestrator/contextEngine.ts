import { CanonicalTaskState, DeliverableItem, calculateDeliverableProgress } from "../router/continuityManager";
import { JournalReadResult, JournalReconciliationReport } from "./eventJournal";
import { TimelineDiff } from "../timeline/developmentTimeline";
import { TaskLedger } from "./taskLedger";
import { sanitizeAuditMeta } from "./auditEvents";

export type ContextPriority = "CRITICAL" | "VERIFIED" | "PENDING" | "UNKNOWN" | "HISTORICAL";

export interface ContextItem {
  id: string;
  priority: ContextPriority;
  text: string;
  source: "checkpoint" | "journal" | "timeline" | "ledger" | "constraint";
  evidenceRefs?: string[];
}

export interface ContextBudget {
  maxTokens: number;
  reserveForResponse: number;
  systemTokens: number;
}

export interface HandoffBriefing {
  status: "OK" | "BUDGET_INSUFFICIENT";
  taskId: string;
  goal: string;
  taskStatus: string;
  verifiedProgressPercent: number;
  constraints: string[];
  criticalItems: ContextItem[];
  verifiedItems: ContextItem[];
  pendingItems: ContextItem[];
  observedItems: ContextItem[];
  unknownItems: ContextItem[];
  historicalItems: ContextItem[];
  omittedCount: number;
  estimatedTokens: number;
  availableTokens: number;
  nextAction: string;
  diagnostics: string[];
  rendered: string;
}

export function estimateTextTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function sanitizeFreeText(text: string): string {
  const res = sanitizeAuditMeta({ value: text });
  return typeof res?.value === "string" ? res.value : text;
}

function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, "/");
}

export interface BuildBriefingInput {
  checkpoint: CanonicalTaskState;
  constraints?: string[];
  journalRead?: JournalReadResult;
  reconciliation?: JournalReconciliationReport;
  timelineDiffs?: TimelineDiff[];
  ledger?: TaskLedger;
  budget: ContextBudget;
}

export class ContextEngine {
  buildHandoffBriefing(input: BuildBriefingInput): HandoffBriefing {
    const { checkpoint, journalRead, reconciliation, timelineDiffs, ledger, budget } = input;
    const constraints = (input.constraints ?? []).map(sanitizeFreeText);
    const safeGoal = sanitizeFreeText(checkpoint.goal);
    const diagnostics: string[] = [
      "Journal coverage is PARTIAL until AgentOrchestrator hooks are integrated (Phase 8)."
    ];

    const criticalItems: ContextItem[] = [
      {
        id: `goal:${checkpoint.taskId}`,
        priority: "CRITICAL",
        text: `Original goal: ${safeGoal}`,
        source: "checkpoint"
      }
    ];
    constraints.forEach((c, idx) => {
      criticalItems.push({
        id: `constraint:${idx}`,
        priority: "CRITICAL",
        text: `Constraint: ${c}`,
        source: "constraint"
      });
    });

    const verifiedItems: ContextItem[] = [];
    const pendingItems: ContextItem[] = [];
    const observedItems: ContextItem[] = [];
    const unknownItems: ContextItem[] = [];
    const historicalItems: ContextItem[] = [];
    const divergentPaths = new Set<string>();

    if (journalRead?.corruptedLines.length) {
      diagnostics.push(`Journal contains ${journalRead.corruptedLines.length} corrupted line(s).`);
    }
    if (reconciliation && reconciliation.taskId !== checkpoint.taskId) {
      diagnostics.push(`Reconciliation taskId (${sanitizeFreeText(reconciliation.taskId)}) does not match checkpoint taskId (${checkpoint.taskId}).`);
    }

    for (const diff of timelineDiffs ?? []) {
      const normPath = normalizeRelPath(diff.path);
      const safePath = sanitizeFreeText(normPath);
      const hashNote = diff.current.sha256 ? ` (sha256:${diff.current.sha256.slice(0, 12)})` : "";
      const comparableHashes = Boolean(diff.previous?.sha256 && diff.current.sha256);
      if (diff.kind === "MODIFIED" && comparableHashes && diff.previous!.sha256 !== diff.current.sha256) {
        divergentPaths.add(normPath);
        diagnostics.push(`File ${safePath} hash diverged from checkpoint; downgraded to UNKNOWN.`);
        unknownItems.push({
          id: `file:${safePath}`,
          priority: "UNKNOWN",
          text: `File ${safePath} HASH_DIVERGED${hashNote}`,
          source: "timeline"
        });
      } else if (diff.kind === "MODIFIED" && !comparableHashes) {
        divergentPaths.add(normPath);
        diagnostics.push(`File ${safePath} modified without comparable hashes; downgraded to UNKNOWN.`);
        unknownItems.push({
          id: `file:${safePath}`,
          priority: "UNKNOWN",
          text: `File ${safePath} MODIFIED_NO_HASH${hashNote}`,
          source: "timeline"
        });
      } else if (diff.kind === "REMOVED") {
        divergentPaths.add(normPath);
        diagnostics.push(`File ${safePath} was REMOVED; dependent deliverables will be downgraded to UNKNOWN.`);
        observedItems.push({
          id: `file:${safePath}`,
          priority: "PENDING",
          text: `Observed file ${safePath} REMOVED${hashNote}`,
          source: "timeline"
        });
      } else if (diff.kind === "MODIFIED" || diff.kind === "CREATED") {
        observedItems.push({
          id: `file:${safePath}`,
          priority: "PENDING",
          text: `Observed file ${safePath} ${diff.kind}${hashNote}`,
          source: "timeline"
        });
      } else if (diff.kind === "INACCESSIBLE") {
        divergentPaths.add(normPath);
        unknownItems.push({
          id: `file:${safePath}`,
          priority: "UNKNOWN",
          text: `File ${safePath} INACCESSIBLE`,
          source: "timeline"
        });
      }
    }

    const effectiveDeliverables: DeliverableItem[] = [];
    for (const d of checkpoint.deliverables ?? []) {
      const safeDesc = sanitizeFreeText(d.description);
      const safeEvidence = d.evidence.map(sanitizeFreeText);
      const safeCriteria = d.acceptanceCriteria.map(sanitizeFreeText);
      if (safeCriteria.length > 0) {
        criticalItems.push({
          id: `criteria:${d.id}`,
          priority: "CRITICAL",
          text: `Acceptance (${d.id}): ${safeCriteria.join("; ")}`,
          source: "checkpoint"
        });
      }

      const dependsOnDivergent = d.evidence.some(ev => divergentPaths.has(normalizeRelPath(ev)));
      if (d.status === "VERIFIED") {
        if (d.evidence.length === 0) {
          diagnostics.push(`Deliverable ${d.id} marked VERIFIED without evidence; downgraded to UNKNOWN.`);
          effectiveDeliverables.push({ ...d, status: "UNKNOWN" });
          unknownItems.push({
            id: `deliv:${d.id}`,
            priority: "UNKNOWN",
            text: `Deliverable ${d.id} (${safeDesc}) lacks evidence`,
            source: "checkpoint"
          });
        } else if (dependsOnDivergent) {
          diagnostics.push(`Deliverable ${d.id} depends on divergent/inaccessible file; downgraded to UNKNOWN.`);
          effectiveDeliverables.push({ ...d, status: "UNKNOWN" });
          unknownItems.push({
            id: `deliv:${d.id}`,
            priority: "UNKNOWN",
            text: `Deliverable ${d.id} (${safeDesc}) invalidated by divergent evidence`,
            source: "checkpoint",
            evidenceRefs: safeEvidence
          });
        } else {
          effectiveDeliverables.push(d);
          verifiedItems.push({
            id: `deliv:${d.id}`,
            priority: "VERIFIED",
            text: `Deliverable ${d.id} (${safeDesc}) verified`,
            source: "checkpoint",
            evidenceRefs: safeEvidence
          });
        }
      } else if (d.status === "UNKNOWN") {
        effectiveDeliverables.push(d);
        unknownItems.push({
          id: `deliv:${d.id}`,
          priority: "UNKNOWN",
          text: `Deliverable ${d.id} (${safeDesc}) status UNKNOWN`,
          source: "checkpoint"
        });
      } else {
        effectiveDeliverables.push(d);
        pendingItems.push({
          id: `deliv:${d.id}`,
          priority: "PENDING",
          text: `Deliverable ${d.id} (${safeDesc}) [${d.status}]`,
          source: "checkpoint"
        });
      }
    }

    for (const op of reconciliation?.operations ?? []) {
      const safeOpId = sanitizeFreeText(op.operationId);
      const safeRefs = op.evidenceRefs.map(sanitizeFreeText);
      if (op.status === "UNKNOWN" || op.status === "PREPARED_ONLY") {
        unknownItems.push({
          id: `op:${safeOpId}`,
          priority: "UNKNOWN",
          text: `Operation ${safeOpId} [${op.status}] autoRetryAllowed=${op.autoRetryAllowed}`,
          source: "journal",
          evidenceRefs: safeRefs
        });
      } else if (op.status === "COMPLETED") {
        verifiedItems.push({
          id: `op:${safeOpId}`,
          priority: "VERIFIED",
          text: `Operation ${safeOpId} completed`,
          source: "journal",
          evidenceRefs: safeRefs
        });
      } else if (op.status === "COMPLETED_WITHOUT_EVIDENCE") {
        unknownItems.push({
          id: `op:${safeOpId}`,
          priority: "UNKNOWN",
          text: `Operation ${safeOpId} completed without evidence`,
          source: "journal"
        });
      } else if (op.status === "FAILED") {
        historicalItems.push({
          id: `op:${safeOpId}`,
          priority: "HISTORICAL",
          text: `Operation ${safeOpId} failed`,
          source: "journal"
        });
      }
    }

    let omittedCount = 0;
    if (ledger) {
      if (ledger.failures.length > 3) {
        omittedCount += ledger.failures.length - 3;
        diagnostics.push(`${ledger.failures.length - 3} older ledger failure(s) omitted.`);
      }
      for (const f of ledger.failures.slice(-3)) {
        historicalItems.push({
          id: `fail:${f.turn}:${f.tool}`,
          priority: "HISTORICAL",
          text: `Failure (${sanitizeFreeText(f.tool)}): ${sanitizeFreeText(f.cause)}`,
          source: "ledger"
        });
      }
    }

    const verifiedProgressPercent = calculateDeliverableProgress(effectiveDeliverables);
    const nextAction =
      unknownItems.length > 0
        ? "Investigate UNKNOWN operations/deliverables before continuing execution."
        : pendingItems.length > 0
          ? `Continue next pending item: ${pendingItems[0].text}`
          : "Verify acceptance criteria before marking task COMPLETED.";

    const availableTokens = Math.max(0, budget.maxTokens - budget.reserveForResponse - budget.systemTokens);

    const renderList = (title: string, items: ContextItem[]): string => {
      if (items.length === 0) return "";
      return `${title}:\n${items.map(i => {
        const refs = i.evidenceRefs?.length ? ` [evidence: ${i.evidenceRefs.join(", ")}]` : "";
        return `- ${i.text}${refs}`;
      }).join("\n")}`;
    };

    const compose = (
      pend: ContextItem[],
      obs: ContextItem[],
      ver: ContextItem[],
      hist: ContextItem[],
      diag: string[]
    ): string => {
      const header = [
        "JINN HANDOFF BRIEFING",
        `Task: ${checkpoint.taskId}`,
        `Status: ${checkpoint.status}`,
        `Verified progress: ${verifiedProgressPercent}%`
      ].join("\n");
      return [
        header,
        renderList("DIAGNOSTICS", diag.map((d, i) => ({ id: `diag:${i}`, priority: "CRITICAL", text: d, source: "checkpoint" }))),
        renderList("CRITICAL", criticalItems),
        renderList("UNKNOWN", unknownItems),
        renderList("PENDING", pend),
        renderList("OBSERVED_FILES", obs),
        renderList("VERIFIED", ver),
        renderList("HISTORICAL", hist),
        `NEXT ACTION:\n${nextAction}`
      ].filter(Boolean).join("\n\n");
    };

    const minimalRendered = compose([], [], [], [], diagnostics);
    const minimalTokens = estimateTextTokens(minimalRendered);
    if (minimalTokens > availableTokens) {
      return {
        status: "BUDGET_INSUFFICIENT",
        taskId: checkpoint.taskId,
        goal: safeGoal,
        taskStatus: checkpoint.status,
        verifiedProgressPercent,
        constraints,
        criticalItems,
        verifiedItems,
        pendingItems,
        observedItems,
        unknownItems,
        historicalItems,
        omittedCount,
        estimatedTokens: minimalTokens,
        availableTokens,
        nextAction,
        diagnostics: [...diagnostics, `Critical+UNKNOWN context (${minimalTokens} est. tokens) exceeds available budget (${availableTokens}).`],
        rendered: minimalRendered
      };
    }

    const includedPending: ContextItem[] = [];
    const includedObserved: ContextItem[] = [];
    const includedVerified: ContextItem[] = [];
    const includedHistorical: ContextItem[] = [];

    const tryAdd = (target: ContextItem[], item: ContextItem): void => {
      target.push(item);
      const projectedOmitted = omittedCount + 1;
      const projectedDiag = [...diagnostics, `${projectedOmitted} lower-priority item(s) omitted due to budget/limit.`];
      const candidate = compose(includedPending, includedObserved, includedVerified, includedHistorical, projectedDiag);
      if (estimateTextTokens(candidate) > availableTokens) {
        target.pop();
        omittedCount += 1;
      }
    };

    for (const item of pendingItems) tryAdd(includedPending, item);
    for (const item of observedItems) tryAdd(includedObserved, item);
    for (const item of verifiedItems) tryAdd(includedVerified, item);
    for (const item of historicalItems) tryAdd(includedHistorical, item);

    const finalDiagnostics = omittedCount > 0 ? [...diagnostics, `${omittedCount} lower-priority item(s) omitted due to budget/limit.`] : diagnostics;
    const rendered = compose(includedPending, includedObserved, includedVerified, includedHistorical, finalDiagnostics);
    const finalTokens = estimateTextTokens(rendered);
    const status: HandoffBriefing["status"] = finalTokens > availableTokens ? "BUDGET_INSUFFICIENT" : "OK";

    return {
      status,
      taskId: checkpoint.taskId,
      goal: safeGoal,
      taskStatus: checkpoint.status,
      verifiedProgressPercent,
      constraints,
      criticalItems,
      verifiedItems: includedVerified,
      pendingItems: includedPending,
      observedItems: includedObserved,
      unknownItems,
      historicalItems: includedHistorical,
      omittedCount,
      estimatedTokens: finalTokens,
      availableTokens,
      nextAction,
      diagnostics: finalDiagnostics,
      rendered
    };
  }
}
