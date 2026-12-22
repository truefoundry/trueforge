import { describe, expect, it } from 'vitest';

import {
  buildArtifactShareHref,
  buildPath,
  buildPlaceHref,
  buildSessionResumeHref,
  buildSharedSessionHref,
  matchLocation,
  matchPath,
  placesEqual,
  resolveRoutesConfig,
  sanitizeSearchForPlace,
} from '@/routing/paths.js';

describe('resolveRoutesConfig', () => {
  it('applies defaults', () => {
    expect(resolveRoutesConfig()).toEqual({
      basename: '',
      root: '/',
      settings: '/settings',
      library: '/library',
      libraryAgent: '/library/:agentId',
      schedules: '/schedules',
      environments: '/environments',
      artifacts: '/artifacts',
      artifact: '/artifacts/:artifactRef',
      sharedArtifact: '/artifacts/share/:artifactRef',
      buildAgent: '/build-agent',
      agent: '/agents/:agentName',
      session: '/sessions/:sessionId',
      sharedSession: '/sessions/share/:sessionId',
      sessionsBrowser: '/sessions',
    });
  });

  it('honors overrides and disabled places', () => {
    const resolved = resolveRoutesConfig({
      basename: '/app',
      paths: { root: '/home', settings: false, agent: '/a/:agentName' },
    });
    expect(resolved.basename).toBe('/app');
    expect(resolved.root).toBe('/home');
    expect(resolved.settings).toBeNull();
    expect(resolved.agent).toBe('/a/:agentName');
    expect(resolved.session).toBe('/sessions/:sessionId');
    expect(resolved.sharedSession).toBe('/sessions/share/:sessionId');
    expect(resolved.sharedArtifact).toBe('/artifacts/share/:artifactRef');
  });

  it('normalizes trailing slashes but keeps root', () => {
    const resolved = resolveRoutesConfig({ paths: { root: '/', session: '/s/:sessionId/' } });
    expect(resolved.root).toBe('/');
    expect(resolved.session).toBe('/s/:sessionId');
  });
});

describe('buildPath', () => {
  const routes = resolveRoutesConfig();

  it('builds each place', () => {
    expect(buildPath({ type: 'root' }, routes)).toBe('/');
    expect(buildPath({ type: 'settings' }, routes)).toBe('/settings');
    expect(buildPath({ type: 'library' }, routes)).toBe('/library');
    expect(buildPath({ type: 'libraryAgent', agentId: 'agent/id' }, routes)).toBe('/library/agent%2Fid');
    expect(buildPath({ type: 'schedules' }, routes)).toBe('/schedules');
    expect(buildPath({ type: 'environments' }, routes)).toBe('/environments');
    expect(buildPath({ type: 'artifacts' }, routes)).toBe('/artifacts');
    expect(buildPath({ type: 'artifact', artifactRef: 'q4-brief--a1' }, routes)).toBe('/artifacts/q4-brief--a1');
    expect(buildPath({ type: 'sharedArtifact', artifactRef: 'q4-brief--a1' }, routes)).toBe(
      '/artifacts/share/q4-brief--a1',
    );
    expect(buildPath({ type: 'buildAgent' }, routes)).toBe('/build-agent');
    expect(buildPath({ type: 'agent', agentName: 'code-helper' }, routes)).toBe('/agents/code-helper');
    expect(buildPath({ type: 'session', sessionId: 'abc123' }, routes)).toBe('/sessions/abc123');
    expect(buildPath({ type: 'sharedSession', sessionId: 'abc123' }, routes)).toBe('/sessions/share/abc123');
    expect(buildPath({ type: 'sessionsBrowser' }, routes)).toBe('/sessions');
  });

  it('encodes param values', () => {
    expect(buildPath({ type: 'agent', agentName: 'a/b c' }, routes)).toBe('/agents/a%2Fb%20c');
  });

  it('returns null for disabled places', () => {
    const disabled = resolveRoutesConfig({
      paths: { settings: false, library: false, libraryAgent: false, agent: false, artifacts: false },
    });
    expect(buildPath({ type: 'settings' }, disabled)).toBeNull();
    expect(buildPath({ type: 'library' }, disabled)).toBeNull();
    expect(buildPath({ type: 'libraryAgent', agentId: 'x' }, disabled)).toBeNull();
    expect(buildPath({ type: 'agent', agentName: 'x' }, disabled)).toBeNull();
    expect(buildPath({ type: 'artifacts' }, disabled)).toBeNull();
    expect(buildPath({ type: 'artifact', artifactRef: 'x--a1' }, disabled)).toBeNull();
    expect(buildPath({ type: 'sharedArtifact', artifactRef: 'x--a1' }, disabled)).toBeNull();
  });

  it('nests the artifact preview under a custom artifacts path', () => {
    const custom = resolveRoutesConfig({ paths: { artifacts: '/files' } });
    expect(custom.artifact).toBe('/files/:artifactRef');
    expect(custom.sharedArtifact).toBe('/files/share/:artifactRef');
    expect(buildPath({ type: 'artifact', artifactRef: 'q4--a1' }, custom)).toBe('/files/q4--a1');
    expect(buildPath({ type: 'sharedArtifact', artifactRef: 'q4--a1' }, custom)).toBe('/files/share/q4--a1');
    expect(matchPath('/files/q4--a1', custom)).toEqual({ type: 'artifact', artifactRef: 'q4--a1' });
    expect(matchPath('/files/share/q4--a1', custom)).toEqual({ type: 'sharedArtifact', artifactRef: 'q4--a1' });
  });

  it('honors an independently customized artifact share path', () => {
    const custom = resolveRoutesConfig({
      paths: { artifacts: '/files', sharedArtifact: '/shared-files/:artifactRef' },
    });
    expect(custom.sharedArtifact).toBe('/shared-files/:artifactRef');
    expect(buildPath({ type: 'sharedArtifact', artifactRef: 'q4--a1' }, custom)).toBe('/shared-files/q4--a1');
  });

  it('builds a relative place href with basename and cleared share search', () => {
    const withBasename = resolveRoutesConfig({ basename: '/trueforge' });
    expect(
      buildPlaceHref({
        place: { type: 'library' },
        routes: withBasename,
        search: '?sessionId=old&agentId=agent-1&theme=dark',
      }),
    ).toBe('/trueforge/library?theme=dark');
    expect(
      buildPlaceHref({
        place: { type: 'session', sessionId: 'sess-1' },
        routes: withBasename,
        search: '?sessionId=old&theme=dark',
      }),
    ).toBe('/trueforge/sessions/sess-1?theme=dark');
    expect(
      buildPlaceHref({
        place: { type: 'settings' },
        routes: resolveRoutesConfig({ paths: { settings: false } }),
      }),
    ).toBeNull();
  });

  it('builds an absolute resume href with basename and cleared share search', () => {
    const withBasename = resolveRoutesConfig({ basename: '/trueforge' });
    expect(
      buildSessionResumeHref({
        sessionId: 'sess-1',
        routes: withBasename,
        href: 'https://app.example/trueforge/library/agent-1?sessionId=old&agentId=agent-1&theme=dark',
      }),
    ).toBe('https://app.example/trueforge/sessions/sess-1?theme=dark');
  });

  it('builds routed and query-fallback shared-session hrefs', () => {
    const withBasename = resolveRoutesConfig({ basename: '/trueforge' });
    expect(
      buildSharedSessionHref({
        sessionId: 'sess/1',
        routes: withBasename,
        href: 'https://app.example/trueforge/sessions?view=sessions&theme=dark',
      }),
    ).toBe('https://app.example/trueforge/sessions/share/sess%2F1?theme=dark');
    expect(
      buildSharedSessionHref({
        sessionId: 'sess-1',
        routes: null,
        href: 'https://app.example/embed?view=sessions&agentId=agent-1&s_tw=30&theme=dark&createdByMe=true',
      }),
    ).toBe('https://app.example/embed?view=shared-session&theme=dark&sessionId=sess-1');
  });

  it('builds routed and query-fallback artifact share hrefs', () => {
    const withBasename = resolveRoutesConfig({ basename: '/trueforge' });
    expect(
      buildArtifactShareHref({
        artifact: { id: '01abc', name: 'Dummy File' },
        routes: withBasename,
        href: 'https://app.example/trueforge/artifacts?theme=dark',
      }),
    ).toBe('https://app.example/trueforge/artifacts/share/dummy-file--01abc?theme=dark');
    expect(
      buildArtifactShareHref({
        artifact: { id: '01abc', name: 'Dummy File' },
        routes: null,
        href: 'https://app.example/embed?theme=dark',
      }),
    ).toBe('https://app.example/embed?theme=dark&sharedArtifact=dummy-file--01abc');
    expect(
      buildArtifactShareHref({
        artifact: { id: '01abc', name: 'Dummy File' },
        routes: null,
        href: 'https://app.example/embed?theme=dark&view=sessions&agentId=agent-1&sessionId=s1',
      }),
    ).toBe('https://app.example/embed?theme=dark&sharedArtifact=dummy-file--01abc');
    const disabled = resolveRoutesConfig({ basename: '/trueforge', paths: { sharedArtifact: false } });
    expect(
      buildArtifactShareHref({
        artifact: { id: '01abc', name: 'Dummy File' },
        routes: disabled,
        href: 'https://app.example/trueforge/artifacts',
      }),
    ).toBe('');
  });
});

describe('sanitizeSearchForPlace', () => {
  const sessionSearch = '?theme=dark&sessionId=sess-1&agentId=agent-1&tab=sessions&view=sessions&s_sts=1&s_ets=2';

  it('drops createdByMe outside the sessions list and keeps it there', () => {
    const search = '?theme=dark&createdByMe=true&sessionId=sess-1&agentId=agent-1';
    expect(sanitizeSearchForPlace({ type: 'sessionsBrowser' }, search)).toBe(
      '?theme=dark&createdByMe=true&sessionId=sess-1&agentId=agent-1',
    );
    expect(sanitizeSearchForPlace({ type: 'library' }, search)).toBe('?theme=dark');
    expect(sanitizeSearchForPlace({ type: 'root' }, search)).toBe('?theme=dark');
    expect(sanitizeSearchForPlace({ type: 'schedules' }, search)).toBe('?theme=dark');
    expect(sanitizeSearchForPlace({ type: 'environments' }, search)).toBe('?theme=dark');
    expect(sanitizeSearchForPlace({ type: 'sharedSession', sessionId: 'sess-2' }, search)).toBe('?theme=dark');
    expect(sanitizeSearchForPlace({ type: 'libraryAgent', agentId: 'agent-1' }, search)).toBe(
      '?theme=dark&sessionId=sess-1&agentId=agent-1',
    );
    expect(sanitizeSearchForPlace({ type: 'libraryAgent', agentId: 'agent-2' }, search)).toBe('?theme=dark');
    expect(sanitizeSearchForPlace({ type: 'settings' }, search)).toBe(search);
  });

  it('clears session-owned query keys on unrelated places without dropping host keys', () => {
    expect(sanitizeSearchForPlace({ type: 'library' }, sessionSearch)).toBe('?theme=dark');
    expect(sanitizeSearchForPlace({ type: 'root' }, sessionSearch)).toBe('?theme=dark');
    expect(sanitizeSearchForPlace({ type: 'session', sessionId: 'sess-2' }, sessionSearch)).toBe('?theme=dark');
    expect(sanitizeSearchForPlace({ type: 'sharedSession', sessionId: 'sess-2' }, sessionSearch)).toBe('?theme=dark');
  });

  it('keeps only the query state owned by the destination place', () => {
    expect(sanitizeSearchForPlace({ type: 'sessionsBrowser' }, sessionSearch)).toBe(
      '?theme=dark&sessionId=sess-1&agentId=agent-1&view=sessions&s_sts=1&s_ets=2',
    );
    expect(sanitizeSearchForPlace({ type: 'libraryAgent', agentId: 'agent-1' }, sessionSearch)).toBe(
      '?theme=dark&sessionId=sess-1&agentId=agent-1&tab=sessions',
    );
    expect(sanitizeSearchForPlace({ type: 'libraryAgent', agentId: 'agent-2' }, sessionSearch)).toBe(
      '?theme=dark&tab=sessions',
    );
    expect(sanitizeSearchForPlace({ type: 'settings' }, sessionSearch)).toBe(sessionSearch);
  });

  it('keeps schedules filters on the schedules place and clears them elsewhere', () => {
    const scheduleSearch =
      '?theme=dark&agent=alpha&status=paused&q=digest&scheduleId=s1&sessionId=sess-1&agentId=agent-1';
    expect(sanitizeSearchForPlace({ type: 'schedules' }, scheduleSearch)).toBe(
      '?theme=dark&agent=alpha&status=paused&q=digest&scheduleId=s1',
    );
    expect(sanitizeSearchForPlace({ type: 'library' }, scheduleSearch)).toBe('?theme=dark');
  });

  it('keeps library agent_name on the library place and clears it elsewhere', () => {
    const librarySearch = '?theme=dark&agent_name=ask-ai-clone&sessionId=sess-1&agentId=agent-1&q=digest';
    expect(sanitizeSearchForPlace({ type: 'library' }, librarySearch)).toBe('?theme=dark&agent_name=ask-ai-clone');
    expect(sanitizeSearchForPlace({ type: 'root' }, librarySearch)).toBe('?theme=dark');
    expect(sanitizeSearchForPlace({ type: 'schedules' }, librarySearch)).toBe('?theme=dark&q=digest');
    expect(sanitizeSearchForPlace({ type: 'libraryAgent', agentId: 'agent-1' }, librarySearch)).toBe(
      '?theme=dark&sessionId=sess-1&agentId=agent-1',
    );
  });

  it('keeps embedded schedule state on an agent Schedules tab', () => {
    const search =
      '?theme=dark&agentId=agent-1&tab=schedules&agent=stale&status=paused&q=digest&isNew=true&scheduleId=s1';
    expect(sanitizeSearchForPlace({ type: 'libraryAgent', agentId: 'agent-1' }, search)).toBe(
      '?theme=dark&agentId=agent-1&tab=schedules&status=paused&q=digest&isNew=true&scheduleId=s1',
    );
  });

  it('keeps the channel create flag on an agent Chat Channels tab', () => {
    const search = '?theme=dark&agentId=agent-1&tab=channels&channelIsNew=true&isNew=true';
    expect(sanitizeSearchForPlace({ type: 'libraryAgent', agentId: 'agent-1' }, search)).toBe(
      '?theme=dark&agentId=agent-1&tab=channels&channelIsNew=true',
    );
    expect(sanitizeSearchForPlace({ type: 'library' }, search)).toBe('?theme=dark');
  });
});

describe('matchPath', () => {
  const routes = resolveRoutesConfig();

  it('matches each place and decodes params', () => {
    expect(matchPath('/', routes)).toEqual({ type: 'root' });
    expect(matchPath('/settings', routes)).toEqual({ type: 'settings' });
    expect(matchPath('/library', routes)).toEqual({ type: 'library' });
    expect(matchPath('/library/agent%2Fid', routes)).toEqual({ type: 'libraryAgent', agentId: 'agent/id' });
    expect(matchPath('/schedules', routes)).toEqual({ type: 'schedules' });
    expect(matchPath('/environments', routes)).toEqual({ type: 'environments' });
    expect(matchPath('/artifacts', routes)).toEqual({ type: 'artifacts' });
    expect(matchPath('/artifacts/q4-brief--a1', routes)).toEqual({ type: 'artifact', artifactRef: 'q4-brief--a1' });
    expect(matchPath('/artifacts/share/q4-brief--a1', routes)).toEqual({
      type: 'sharedArtifact',
      artifactRef: 'q4-brief--a1',
    });
    expect(matchPath('/build-agent', routes)).toEqual({ type: 'buildAgent' });
    expect(matchPath('/agents/a%2Fb', routes)).toEqual({ type: 'agent', agentName: 'a/b' });
    expect(matchPath('/sessions', routes)).toEqual({ type: 'sessionsBrowser' });
    expect(matchPath('/sessions/xyz', routes)).toEqual({ type: 'session', sessionId: 'xyz' });
    expect(matchPath('/sessions/share/xyz', routes)).toEqual({ type: 'sharedSession', sessionId: 'xyz' });
  });

  it('returns null for unknown paths', () => {
    expect(matchPath('/nope/here', routes)).toBeNull();
    expect(matchPath('/agents', routes)).toBeNull();
  });

  // A pasted URL is untrusted input; a bad escape must not throw out of the router.
  it('treats malformed percent-escapes as no match', () => {
    expect(matchPath('/sessions/%', routes)).toBeNull();
    expect(matchPath('/sessions/%E0%A4%A', routes)).toBeNull();
    expect(matchPath('/agents/100%', routes)).toBeNull();
  });

  it('does not match disabled places', () => {
    const disabled = resolveRoutesConfig({ paths: { session: false } });
    expect(matchPath('/sessions/xyz', disabled)).toBeNull();
  });

  it('round-trips build and match', () => {
    for (const place of [
      { type: 'root' as const },
      { type: 'settings' as const },
      { type: 'library' as const },
      { type: 'libraryAgent' as const, agentId: 'agent id/1' },
      { type: 'schedules' as const },
      { type: 'environments' as const },
      { type: 'artifacts' as const },
      { type: 'artifact' as const, artifactRef: 'q4-brief--a1' },
      { type: 'sharedArtifact' as const, artifactRef: 'q4-brief--a1' },
      { type: 'buildAgent' as const },
      { type: 'agent' as const, agentName: 'weird name/1' },
      { type: 'session' as const, sessionId: 'sess 9' },
      { type: 'sharedSession' as const, sessionId: 'sess 9' },
      { type: 'sessionsBrowser' as const },
    ]) {
      const path = buildPath(place, routes);
      if (path == null) throw new Error(`Expected a path for ${place.type}`);
      expect(matchPath(path, routes)).toEqual(place);
    }
  });
});

describe('matchLocation', () => {
  const routes = resolveRoutesConfig();

  it('opens a library agent from ?agentId= when the path is root', () => {
    expect(matchLocation({ pathname: '/', search: '?agentId=agent-1&sessionId=sess-1', routes })).toEqual({
      type: 'libraryAgent',
      agentId: 'agent-1',
    });
  });

  it('keeps a concrete pathname over the share query', () => {
    expect(matchLocation({ pathname: '/sessions/sess-1', search: '?agentId=agent-1', routes })).toEqual({
      type: 'session',
      sessionId: 'sess-1',
    });
    expect(matchLocation({ pathname: '/sessions', search: '?agentId=agent-1&view=sessions', routes })).toEqual({
      type: 'sessionsBrowser',
    });
  });

  it('opens a shared session from the no-router query form on the root path', () => {
    expect(
      matchLocation({
        pathname: '/',
        search: '?view=shared-session&sessionId=sess-1',
        routes,
      }),
    ).toEqual({ type: 'sharedSession', sessionId: 'sess-1' });
  });
});

describe('placesEqual', () => {
  it('compares type and params', () => {
    expect(placesEqual({ type: 'root' }, { type: 'root' })).toBe(true);
    expect(placesEqual({ type: 'agent', agentName: 'a' }, { type: 'agent', agentName: 'a' })).toBe(true);
    expect(placesEqual({ type: 'agent', agentName: 'a' }, { type: 'agent', agentName: 'b' })).toBe(false);
    expect(placesEqual({ type: 'libraryAgent', agentId: 'a' }, { type: 'libraryAgent', agentId: 'a' })).toBe(true);
    expect(
      placesEqual({ type: 'sharedArtifact', artifactRef: 'q4--a1' }, { type: 'sharedArtifact', artifactRef: 'q4--a1' }),
    ).toBe(true);
    expect(
      placesEqual({ type: 'sharedArtifact', artifactRef: 'q4--a1' }, { type: 'sharedArtifact', artifactRef: 'q4--a2' }),
    ).toBe(false);
    expect(placesEqual({ type: 'session', sessionId: '1' }, { type: 'root' })).toBe(false);
    expect(placesEqual({ type: 'sharedSession', sessionId: '1' }, { type: 'sharedSession', sessionId: '1' })).toBe(
      true,
    );
  });
});
