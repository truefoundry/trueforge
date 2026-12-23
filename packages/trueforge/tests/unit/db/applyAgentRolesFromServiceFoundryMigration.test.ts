import { toAgentRoleGrants } from '../../../src/db/applyAgentRolesFromServiceFoundryMigration';

const AGENTS = [
  { id: 'a1', tenant_id: 'acme', external_id: 'ag_1' },
  { id: 'a2', tenant_id: 'acme', external_id: 'ag_2' },
];

describe('toAgentRoleGrants', () => {
  it('maps access to agent-access and manager to session viewer plus manager', () => {
    const rows = toAgentRoleGrants({
      agents: AGENTS,
      response: {
        agents: [
          {
            agentId: 'ag_1',
            tenantName: 'acme',
            grants: [
              { subjectType: 'user', subjectId: 'u_1', roleId: 'agent-access' },
              { subjectType: 'team', subjectId: 't_1', roleId: 'agent-manager' },
              { subjectType: 'serviceaccount', subjectId: 'sa_1', roleId: 'agent-access' },
            ],
          },
        ],
        notFoundAgentIds: [],
      },
    });

    expect(rows).toEqual([
      {
        tenant_id: 'acme',
        resource_id: 'a1',
        subject: { subject_type: 'user', subject_id: 'u_1' },
        role: 'agent-access',
      },
      {
        tenant_id: 'acme',
        resource_id: 'a1',
        subject: { subject_type: 'team', subject_id: 't_1' },
        role: 'agent-session-viewer',
      },
      {
        tenant_id: 'acme',
        resource_id: 'a1',
        subject: { subject_type: 'team', subject_id: 't_1' },
        role: 'agent-manager',
      },
      {
        tenant_id: 'acme',
        resource_id: 'a1',
        subject: { subject_type: 'virtual_account', subject_id: 'sa_1' },
        role: 'agent-access',
      },
    ]);
  });

  it('skips custom roles, unsupported subject types, repeats and agents of another tenant', () => {
    const rows = toAgentRoleGrants({
      agents: AGENTS,
      response: {
        agents: [
          {
            agentId: 'ag_1',
            tenantName: 'acme',
            grants: [
              { subjectType: 'user', subjectId: 'u_1', roleId: 'my-custom-role' },
              { subjectType: 'agent-identity', subjectId: 'ai_1', roleId: 'agent-access' },
              { subjectType: 'user', subjectId: 'u_2', roleId: 'agent-access' },
              { subjectType: 'user', subjectId: 'u_2', roleId: 'agent-access' },
            ],
          },
          {
            agentId: 'ag_2',
            tenantName: 'other',
            grants: [{ subjectType: 'user', subjectId: 'u_3', roleId: 'agent-access' }],
          },
        ],
        notFoundAgentIds: [],
      },
    });

    expect(rows).toEqual([
      {
        tenant_id: 'acme',
        resource_id: 'a1',
        subject: { subject_type: 'user', subject_id: 'u_2' },
        role: 'agent-access',
      },
    ]);
  });
});
