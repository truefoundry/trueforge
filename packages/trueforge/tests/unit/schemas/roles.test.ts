import { ROLES, roleActions, rolesGranting } from '../../../src/schemas/roles';

describe('agent roles', () => {
  it('grant agent actions on the agent and session actions on its sessions', () => {
    const permissions = Object.fromEntries(ROLES.map(role => [role.name, role.permissions]));

    expect(permissions['agent-access']).toEqual([{ resource_type: 'agent', actions: ['READ', 'USE'] }]);
    expect(permissions['agent-session-viewer']).toEqual([
      { resource_type: 'agent', actions: ['READ', 'USE'] },
      { resource_type: 'session', actions: ['READ'] },
    ]);
    expect(permissions['agent-session-editor']).toEqual([
      { resource_type: 'agent', actions: ['READ', 'USE'] },
      { resource_type: 'session', actions: ['READ', 'MANAGE'] },
    ]);
    expect(permissions['agent-manager']).toEqual([
      { resource_type: 'agent', actions: ['READ', 'USE', 'MANAGE', 'DELETE'] },
    ]);
  });

  it('keep resolving roles on their own resource type only', () => {
    expect(roleActions({ role: 'agent-manager', resource_type: 'agent' })).toEqual(['READ', 'USE', 'MANAGE', 'DELETE']);
    expect(roleActions({ role: 'agent-session-viewer', resource_type: 'session' })).toEqual([]);
    expect(roleActions({ role: 'artifact-editor', resource_type: 'artifact' })).toEqual(['READ', 'WRITE']);
    expect(rolesGranting({ resource_type: 'artifact', action: 'MANAGE' })).toEqual(['artifact-manager']);
  });
});
