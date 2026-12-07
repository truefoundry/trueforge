import { createCatalogRouter } from '../../../src/apis/catalog';
import { DecisionModelCatalog } from '../../../src/catalog/DecisionModelCatalog';
import { McpCatalog } from '../../../src/catalog/McpCatalog';
import { MemoryCatalog } from '../../../src/catalog/MemoryCatalog';
import { ModelCatalog } from '../../../src/catalog/ModelCatalog';
import { SandboxCatalog } from '../../../src/catalog/SandboxCatalog';
import { SkillCatalog } from '../../../src/catalog/SkillCatalog';
import { WebSearchCatalog } from '../../../src/catalog/WebSearchCatalog';

describe('decision model catalog', () => {
  const catalogRouter = createCatalogRouter({
    modelCatalog: ModelCatalog.load(),
    mcpCatalog: McpCatalog.load(),
    skillCatalog: SkillCatalog.load(),
    sandboxCatalog: SandboxCatalog.load(),
    webSearchCatalog: WebSearchCatalog.load(),
    memoryCatalog: MemoryCatalog.load(),
    decisionModelCatalog: DecisionModelCatalog.load(),
  });

  it('ships at least one preset without credentials', () => {
    const presets = DecisionModelCatalog.load().list();
    expect(presets.length).toBeGreaterThan(0);
    for (const preset of presets) {
      expect(preset).not.toHaveProperty('auth');
    }
  });

  it('GET /catalogs/decision-models returns the shipped catalog verbatim', async () => {
    const response = await catalogRouter.request('/decision-models');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [...DecisionModelCatalog.load().list()] });
  });
});
