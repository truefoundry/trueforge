export const SLACK_APPS_URL = 'https://api.slack.com/apps';

const DEFAULT_AGENT_NAME = 'TrueForge';
/** Slack rejects `display_information.name` values longer than 35 characters. */
const SLACK_APP_NAME_MAX_LENGTH = 35;

/** Slack app manifest YAML; the request URL line is dropped when the server has no public webhook URL. */
export function slackAppManifest({ webhookUrl, agentName }: { webhookUrl?: string; agentName?: string }): string {
  const trimmedName = agentName?.trim() ?? '';
  const botDisplayName = trimmedName.length > 0 ? trimmedName : DEFAULT_AGENT_NAME;
  const appName = botDisplayName.slice(0, SLACK_APP_NAME_MAX_LENGTH);
  const requestUrl = webhookUrl == null || webhookUrl === '' ? [] : [`    request_url: ${webhookUrl}`];
  return [
    'display_information:',
    `  name: ${JSON.stringify(appName)}`,
    'features:',
    '  app_home:',
    '    home_tab_enabled: false',
    '    messages_tab_enabled: true',
    '    messages_tab_read_only_enabled: false',
    '  bot_user:',
    `    display_name: ${JSON.stringify(botDisplayName)}`,
    '    always_online: true',
    'oauth_config:',
    '  scopes:',
    '    bot:',
    '      - app_mentions:read',
    '      - channels:history',
    '      - groups:history',
    '      - im:history',
    '      - chat:write',
    '      - reactions:write',
    '      - users:read',
    '      - channels:read',
    '      - groups:read',
    '      - files:read',
    '  pkce_enabled: false',
    'settings:',
    '  event_subscriptions:',
    '    bot_events:',
    '      - app_mention',
    '      - message.channels',
    '      - message.groups',
    '      - message.im',
    ...requestUrl,
    '  org_deploy_enabled: false',
    '  socket_mode_enabled: false',
    '  is_mcp_enabled: false',
    '  token_rotation_enabled: false',
    '  app_level_token_rotation_enabled: false',
    '',
  ].join('\n');
}
