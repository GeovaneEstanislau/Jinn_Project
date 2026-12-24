export type RoutingMode = "manual" | "automatic";

export interface ProviderSelection {
  providerId: string;
  modelId: string;
  credentialId?: string;
  routingMode: RoutingMode;
}

/**
 * Resolves the effective provider for a request.
 * In "manual" mode, the user's explicit selection MUST prevail and is never silently overridden.
 */
export function resolveEffectiveSelection(
  selection: ProviderSelection,
  automaticCandidate?: { providerId: string; modelId: string }
): ProviderSelection {
  if (selection.routingMode === "manual") {
    return { ...selection };
  }
  if (automaticCandidate) {
    return {
      ...selection,
      providerId: automaticCandidate.providerId,
      modelId: automaticCandidate.modelId
    };
  }
  return { ...selection };
}
