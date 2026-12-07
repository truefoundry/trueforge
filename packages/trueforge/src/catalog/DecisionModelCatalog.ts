import { DecisionModelCatalogFileSchema, type CatalogDecisionModel } from '../schemas/decisionModelCatalog';
import { shippedDecisionModelCatalogYaml } from './decisionModelCatalog.gen';
import { parseYamlString } from './loadYaml';

export class DecisionModelCatalog {
  private readonly decisionModels: readonly CatalogDecisionModel[];

  constructor(decisionModels: readonly CatalogDecisionModel[]) {
    this.decisionModels = decisionModels;
  }

  static load(): DecisionModelCatalog {
    const file = parseYamlString(
      shippedDecisionModelCatalogYaml,
      DecisionModelCatalogFileSchema,
      'shipped decision-model-catalog',
    );
    return new DecisionModelCatalog(file.decision_models);
  }

  list(): readonly CatalogDecisionModel[] {
    return this.decisionModels;
  }
}
