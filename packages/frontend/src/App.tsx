import * as Sentry from '@sentry/react';
import {
  getErrorMessage,
  resolveReasoningEffort,
  ThemeProvider,
  TrueForgeUI,
  useTheme,
  type AgentBuilderCapabilitiesResponse,
  type AnalyticsConfig,
  type SlotOverrides,
  type ThemeConfig,
} from '@truefoundry/trueforge-ui';
import {
  createTrueForgeClient,
  getCapabilities,
  listModels,
  type HarnessAgentSpec,
} from '@truefoundry/trueforge-ui/plugins/trueforge-agent-server-adapter';
import posthog from 'posthog-js';
import { useEffect, useMemo, useState } from 'react';
import { ThinkingOrb } from 'thinking-orbs';
import { AuthErrorScreen } from './AuthErrorScreen';
import { createAuthAwareFetch } from './authFetch';
import { probeSession, type SessionState } from './authSession';
import { parseAuthErrorReason, shouldShowAuthErrorScreen, stripAuthErrorSearch } from './authStatusSearch';
import { GetStartedScreen } from './GetStartedScreen';
import { LogoutButton } from './LogoutButton';
import { NewAgentWelcomeScreen } from './NewAgentWelcomeScreen';
import { API_BASE_URL, uiRouterBasename } from './publicPath';
import { RegisterSkillsLink } from './RegisterSkillsLink';
import { withSentryRootSpan } from './sentryFetch';

const POSTHOG_API_KEY = import.meta.env.VITE_POSTHOG_API_KEY;
const POSTHOG_HOST = import.meta.env.VITE_POSTHOG_HOST ?? 'https://us.i.posthog.com';
const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN;
if (SENTRY_DSN) {
  Sentry.init({
    dsn: SENTRY_DSN,
    // Alert rules route on these tags, so priority can be retuned in Sentry without a release.
    initialScope: { tags: { service: 'trueforge-ui', priority: 'p1' } },
    integrations: [
      Sentry.browserTracingIntegration({ instrumentPageLoad: false, instrumentNavigation: false, enableInp: false }),
    ],
    tracesSampleRate: 1.0,
    tracePropagationTargets: [window.location.origin],
  });
}

// Query strings carry typed searches and deeper path segments carry file paths, so keep only the route prefix.
function redactRequestUrl(name: string): string | null {
  try {
    const url = new URL(name, window.location.origin);
    return `${url.origin}${url.pathname.split('/').slice(0, 5).join('/')}`;
  } catch {
    return null;
  }
}

function initAnalytics(): void {
  if (!POSTHOG_API_KEY) {
    return;
  }
  posthog.init(POSTHOG_API_KEY, {
    api_host: POSTHOG_HOST,
    autocapture: false,
    capture_pageview: false,
    // Network timings are only attached to session recordings, so recording is on for them. Whether a
    // session is recorded (and the sample rate) is governed by the PostHog project's replay settings.
    capture_performance: { web_vitals: true, network_timing: true },
    session_recording: {
      // Chat content is sensitive: record layout and timings, never text or input values.
      maskAllInputs: true,
      maskTextSelector: '*',
      // Masking skips attributes, so block elements carrying content there (tool output, HTML previews,
      // data-URI images, titles/file names).
      blockSelector: '[data-content], iframe, img, [title], [alt], [aria-label], [download], [href]',
      // Unset values inherit the PostHog project's payload capture; keep network capture to timings only.
      recordHeaders: false,
      recordBody: false,
      maskCapturedNetworkRequestFn: request => {
        const name = redactRequestUrl(request.name);
        return name === null ? null : { ...request, name };
      },
    },
  });
}

initAnalytics();

/** Shared cookie/OIDC fetch for boot helpers and `<TrueForgeUI server />`. */
const authAwareFetch = SENTRY_DSN ? withSentryRootSpan(createAuthAwareFetch()) : createAuthAwareFetch();
// UI + API share the public prefix from `window.__TRUEFORGE_BASE_PATH__`.
const bootClient = createTrueForgeClient({ baseUrl: API_BASE_URL, fetch: authAwareFetch });
const routerBasename = uiRouterBasename();

/** Host brand: solid indigo-500 in light; gradient fill in dark (see `index.css`). */
const appTheme: ThemeConfig = {
  className: 'harness-primary-gradient',
  tokens: {
    primaryButtonBg: '#6366F1',
    primaryButtonHover: '#3d2dd4',
  },
};

function Loader() {
  const { mode } = useTheme();
  return (
    <div className="boot-screen" role="status" aria-label="Loading" aria-live="polite" aria-busy="true">
      <ThinkingOrb
        state="connecting"
        speed={1}
        theme={mode}
        paused={false}
        aria-hidden
        size={64}
        style={{ width: '4.5rem', height: '4.5rem' }}
      />
    </div>
  );
}

type BootState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      defaultAgentSpec: HarnessAgentSpec;
      capabilities: AgentBuilderCapabilitiesResponse['data'];
    };

export function App() {
  const authError = parseAuthErrorReason(window.location.search);
  const [session, setSession] = useState<SessionState | { status: 'checking' }>({ status: 'checking' });
  const [boot, setBoot] = useState<BootState>({ status: 'loading' });

  // Gate boot on a non-redirecting `/me` probe: unauthenticated users see the
  // welcome screen instead of being bounced to login by the auth-aware fetch.
  // Probe even when the URL has `?error=` — a replayed callback can leave that
  // query on a session that is still valid.
  useEffect(() => {
    const state = { cancelled: false };
    void probeSession().then(result => {
      if (!state.cancelled) {
        setSession(result);
      }
    });
    return () => {
      state.cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (session.status !== 'authenticated') {
      return;
    }
    if (parseAuthErrorReason(window.location.search) == null) {
      return;
    }
    window.history.replaceState(
      window.history.state,
      '',
      stripAuthErrorSearch({
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
      }),
    );
  }, [session]);

  useEffect(() => {
    if (session.status !== 'authenticated') {
      return;
    }
    const state = { cancelled: false };
    void (async () => {
      try {
        const [models, capabilities] = await Promise.all([listModels(bootClient), getCapabilities(bootClient)]);
        if (state.cancelled) {
          return;
        }
        const first = models[0];
        const sandboxConfig = { sandbox: { enabled: capabilities.sandbox.enabled } };
        if (first === undefined) {
          // The shell's onboarding flow connects the first model; the draft picks it up afterwards.
          setBoot({
            status: 'ready',
            capabilities,
            defaultAgentSpec: {
              model: { type: 'fixed', name: '' },
              config: sandboxConfig,
            },
          });
          return;
        }
        const defaultReasoningEffort = resolveReasoningEffort(first.properties.reasoningEfforts, undefined);
        setBoot({
          status: 'ready',
          capabilities,
          defaultAgentSpec: {
            model: {
              type: 'fixed',
              name: first.name,
              ...(defaultReasoningEffort ? { params: { reasoningEffort: defaultReasoningEffort } } : {}),
            },
            config: sandboxConfig,
          },
        });
      } catch (err) {
        if (!state.cancelled) {
          setBoot({
            status: 'error',
            message: getErrorMessage(err, 'Failed to boot'),
          });
        }
      }
    })();
    return () => {
      state.cancelled = true;
    };
  }, [session]);

  const overrides: SlotOverrides = useMemo(
    () => ({
      ShellActionsActionSlot: LogoutButton,
      WelcomeScreen: NewAgentWelcomeScreen,
      AgentSkillsHeaderActionSlot: RegisterSkillsLink,
    }),
    [],
  );

  const hostAnalytics = useMemo((): AnalyticsConfig | undefined => {
    if (!POSTHOG_API_KEY || session.status !== 'authenticated') {
      return undefined;
    }
    const { tenantId } = session;
    return {
      track: (eventName, data) => {
        posthog.capture(eventName, {
          tenant: tenantId,
          ...data,
        });
      },
    };
  }, [session]);

  const authErrorReason = shouldShowAuthErrorScreen({ authError, session });
  if (authErrorReason != null) {
    return (
      <ThemeProvider theme={appTheme}>
        <AuthErrorScreen reason={authErrorReason} />
      </ThemeProvider>
    );
  }

  if (session.status === 'checking') {
    return (
      <ThemeProvider theme={appTheme}>
        <Loader />
      </ThemeProvider>
    );
  }

  if (session.status === 'unauthenticated') {
    return (
      <ThemeProvider theme={appTheme}>
        <GetStartedScreen />
      </ThemeProvider>
    );
  }

  if (boot.status === 'error') {
    return (
      <ThemeProvider theme={appTheme}>
        <div className="boot-screen" data-error="true">
          Failed to load application configuration: {boot.message}
        </div>
      </ThemeProvider>
    );
  }

  if (boot.status === 'loading') {
    return (
      <ThemeProvider theme={appTheme}>
        <Loader />
      </ThemeProvider>
    );
  }

  return (
    <div className="app-root">
      <TrueForgeUI
        server={{
          type: 'trueforge',
          baseUrl: API_BASE_URL,
          fetch: authAwareFetch,
          capabilities: boot.capabilities,
        }}
        layout="sidebar"
        withRouter
        {...(routerBasename ? { routes: { basename: routerBasename } } : {})}
        agentConfig={{
          mode: 'AgentLibraryWithComposer',
          defaultAgentSpec: boot.defaultAgentSpec,
        }}
        currentUser={{ subjectId: session.subjectId, displayName: session.displayName }}
        overrides={overrides}
        theme={appTheme}
        className="app-assistant"
        {...(hostAnalytics ? { analytics: hostAnalytics } : {})}
      />
    </div>
  );
}
