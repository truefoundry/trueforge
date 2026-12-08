import {
  DecisionModelCatalogFileSchema,
  type CatalogWellKnownDecisionModelProvider,
} from '../schemas/decisionModelCatalog';
import { shippedDecisionModelCatalogYaml } from './decisionModelCatalog.gen';
import { parseYamlString } from './loadYaml';

export class DecisionModelCatalog {
  private readonly providers: readonly CatalogWellKnownDecisionModelProvider[];

  constructor(providers: readonly CatalogWellKnownDecisionModelProvider[]) {
    this.providers = providers;
  }

  static load(): DecisionModelCatalog {
    const file = parseYamlString(
      shippedDecisionModelCatalogYaml,
      DecisionModelCatalogFileSchema,
      'shipped decision-model-catalog',
    );
    return new DecisionModelCatalog(file.providers);
  }

  list(): readonly CatalogWellKnownDecisionModelProvider[] {
    return this.providers;
  }
}
