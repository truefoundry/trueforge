/** Mintlify API Reference groups — the only OpenAPI `tags` values. */
export enum OpenApiTag {
  INTERNAL = 'Internal',
  AUTH = 'Auth',
  USERS = 'Users',
  CAPABILITIES = 'Capabilities',
  MODELS = 'Models',
  MCP_SERVERS = 'MCP Servers',
  SKILLS = 'Skills',
  SANDBOXES = 'Sandboxes',
  WEB_SEARCH = 'Web Search Providers',
  MEMORY = 'Memory Providers',
  CONFIGURATION = 'Configuration',
  AGENTS = 'Agents',
  SCHEDULES = 'Schedules',
  TRIGGERS = 'Triggers',
  AGENT_SESSIONS = 'Agent Sessions',
  ARTIFACTS = 'Artifacts',
}

/** Document-level tag order for `/api/v1/docs` and Mintlify. */
export const OPENAPI_DOCUMENT_TAGS: { name: OpenApiTag }[] = [
  { name: OpenApiTag.INTERNAL },
  { name: OpenApiTag.AUTH },
  { name: OpenApiTag.USERS },
  { name: OpenApiTag.CAPABILITIES },
  { name: OpenApiTag.MODELS },
  { name: OpenApiTag.MCP_SERVERS },
  { name: OpenApiTag.SKILLS },
  { name: OpenApiTag.SANDBOXES },
  { name: OpenApiTag.WEB_SEARCH },
  { name: OpenApiTag.MEMORY },
  { name: OpenApiTag.CONFIGURATION },
  { name: OpenApiTag.AGENTS },
  { name: OpenApiTag.SCHEDULES },
  { name: OpenApiTag.TRIGGERS },
  { name: OpenApiTag.AGENT_SESSIONS },
  { name: OpenApiTag.ARTIFACTS },
];
