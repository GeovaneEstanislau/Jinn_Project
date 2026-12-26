import { randomUUID } from "crypto";

export type CredentialStatus = "unverified" | "valid" | "invalid" | "unavailable";

export interface CredentialMetadata {
  credentialId: string;
  providerId: string;
  displayName: string;
  secretReference: string;
  createdAt: number;
  updatedAt: number;
  enabled: boolean;
  status: CredentialStatus;
  lastValidatedAt?: number;
  preferred: boolean;
}

export interface SecretStore {
  get(key: string): Thenable<string | undefined>;
  store(key: string, value: string): Thenable<void>;
  delete(key: string): Thenable<void>;
}

export interface MetadataStore {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

const METADATA_KEY = "jinnAgentHub.credentials.v1";

/**
 * Unbounded, multi-credential manager per provider.
 * Secrets are stored ONLY in SecretStore (VS Code SecretStorage);
 * MetadataStore holds strictly non-sensitive references and metadata.
 */
export class CredentialManager {
  constructor(
    private readonly secrets: SecretStore,
    private readonly metadataStore: MetadataStore
  ) {}

  private loadAll(): CredentialMetadata[] {
    const raw = this.metadataStore.get<CredentialMetadata[]>(METADATA_KEY);
    return Array.isArray(raw) ? raw : [];
  }

  private async saveAll(items: CredentialMetadata[]): Promise<void> {
    await this.metadataStore.update(METADATA_KEY, items);
  }

  listCredentials(providerId?: string): CredentialMetadata[] {
    const all = this.loadAll();
    if (!providerId) return [...all];
    return all.filter(c => c.providerId === providerId);
  }

  async addCredential(input: {
    providerId: string;
    displayName: string;
    secretValue: string;
    preferred?: boolean;
  }): Promise<CredentialMetadata> {
    const providerId = input.providerId.trim();
    const displayName = input.displayName.trim();
    if (!providerId) throw new Error("providerId is required.");
    if (!displayName) throw new Error("displayName is required.");
    if (!input.secretValue) throw new Error("secretValue is required.");

    const now = Date.now();
    const credentialId = `cred-${randomUUID()}`;
    const secretReference = `jinn.cred.${providerId}.${credentialId}`;

    await this.secrets.store(secretReference, input.secretValue);

    const all = this.loadAll();
    const sameProvider = all.filter(c => c.providerId === providerId);
    const shouldBePreferred = Boolean(input.preferred) || sameProvider.length === 0;

    const updated = all.map(c =>
      shouldBePreferred && c.providerId === providerId ? { ...c, preferred: false, updatedAt: now } : c
    );

    const entry: CredentialMetadata = {
      credentialId,
      providerId,
      displayName,
      secretReference,
      createdAt: now,
      updatedAt: now,
      enabled: true,
      status: "unverified",
      preferred: shouldBePreferred
    };

    updated.push(entry);
    await this.saveAll(updated);
    return entry;
  }

  getPreferredCredential(providerId: string): CredentialMetadata | undefined {
    const candidates = this.loadAll().filter(c => c.providerId === providerId && c.enabled);
    return candidates.find(c => c.preferred) ?? candidates[0];
  }

  async setPreferred(credentialId: string): Promise<void> {
    const all = this.loadAll();
    const target = all.find(c => c.credentialId === credentialId);
    if (!target) throw new Error(`Credential not found: ${credentialId}`);
    const now = Date.now();
    const updated = all.map(c =>
      c.providerId === target.providerId
        ? { ...c, preferred: c.credentialId === credentialId, updatedAt: now }
        : c
    );
    await this.saveAll(updated);
  }

  async setEnabled(credentialId: string, enabled: boolean): Promise<void> {
    const all = this.loadAll();
    const idx = all.findIndex(c => c.credentialId === credentialId);
    if (idx < 0) throw new Error(`Credential not found: ${credentialId}`);
    all[idx] = { ...all[idx], enabled, updatedAt: Date.now() };
    await this.saveAll(all);
  }

  async renameCredential(credentialId: string, displayName: string): Promise<CredentialMetadata> {
    const trimmed = displayName.trim();
    if (!trimmed) throw new Error("displayName is required.");
    const all = this.loadAll();
    const idx = all.findIndex(c => c.credentialId === credentialId);
    if (idx < 0) throw new Error(`Credential not found: ${credentialId}`);
    const updated: CredentialMetadata = { ...all[idx], displayName: trimmed, updatedAt: Date.now() };
    all[idx] = updated;
    await this.saveAll(all);
    return updated;
  }

  async updateStatus(credentialId: string, status: CredentialStatus): Promise<CredentialMetadata> {
    const all = this.loadAll();
    const idx = all.findIndex(c => c.credentialId === credentialId);
    if (idx < 0) throw new Error(`Credential not found: ${credentialId}`);
    const now = Date.now();
    const updated: CredentialMetadata = { ...all[idx], status, lastValidatedAt: now, updatedAt: now };
    all[idx] = updated;
    await this.saveAll(all);
    return updated;
  }

  async removeCredential(credentialId: string): Promise<void> {
    const all = this.loadAll();
    const target = all.find(c => c.credentialId === credentialId);
    if (!target) return;
    await this.secrets.delete(target.secretReference);
    const remaining = all.filter(c => c.credentialId !== credentialId);
    if (target.preferred) {
      const next = remaining.find(c => c.providerId === target.providerId && c.enabled);
      if (next) next.preferred = true;
    }
    await this.saveAll(remaining);
  }

  async getSecret(credentialId: string): Promise<string | undefined> {
    const target = this.loadAll().find(c => c.credentialId === credentialId && c.enabled);
    if (!target) return undefined;
    return this.secrets.get(target.secretReference);
  }
}
