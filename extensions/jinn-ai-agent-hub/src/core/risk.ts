export type RiskLevel = "BLOCKED" | "REQUIRE_APPROVAL" | "LOW_RISK_AUTO" | "MODERATE_AUTO_OR_POLICY";

export interface RiskAssessment {
  level: RiskLevel;
  reason: string;
}

export interface PendingApproval {
  operationId: string;
  idempotencyKey: string;
  summary: string;
  risk: RiskAssessment;
}