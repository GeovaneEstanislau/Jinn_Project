import { AIProvider } from "./providerTypes";

/** Runtime registry; concrete provider adapters will be registered in milestone 2. */
export class ProviderRegistry {
  private readonly providers = new Map<string, AIProvider>();

  register(provider: AIProvider): void {
    if (this.providers.has(provider.id)) {
      throw new Error(`Provider already registered: ${provider.id}`);
    }
    this.providers.set(provider.id, provider);
  }

  get(providerId: string): AIProvider | undefined {
    return this.providers.get(providerId);
  }

  list(): AIProvider[] {
    return [...this.providers.values()];
  }
}
