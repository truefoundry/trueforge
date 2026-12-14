import type { AgentConfig, SettingsSection, ShellMode } from '../server/ShellModeContext.js';

/**
 * A navigable place in the chat shell. The router mirrors these to the URL;
 * shell state stays the source of truth.
 */
export type RoutePlace =
  | { type: 'root' }
  | { type: 'agent'; agentName: string }
  | { type: 'session'; sessionId: string }
  | { type: 'sharedSession'; sessionId: string }
  | { type: 'settings' }
  | { type: 'library' }
  | { type: 'libraryAgent'; agentId: string }
  | { type: 'sessionsBrowser' }
  | { type: 'schedules' }
  | { type: 'environments' }
  | { type: 'artifacts' }
  | { type: 'artifact'; artifactRef: string }
  | { type: 'sharedArtifact'; artifactRef: string }
  | { type: 'buildAgent' };

/**
 * Host-facing route path customization. Only honored when `withRouter`.
 * The shell owns the pathname only; query string and hash are left untouched.
 */
export type RoutesConfig = {
  /** Passed to the router; not used for our own match/build (router strips it). */
  basename?: string;
  /** Parameterized templates MUST keep their `:param` segment to stay addressable. */
  paths?: {
    /** New-chat / landing. Default `'/'`. */
    root?: string;
    /** Settings overlay. `false` keeps settings overlay-only (no URL). Default `'/settings'`. */
    settings?: string | false;
    /** Agents overlay. `false` keeps library overlay-only (no URL). Default `'/library'`. */
    library?: string | false;
    /** Agent detail under the library. Default `'/library/:agentId'`. */
    libraryAgent?: string | false;
    /** Schedules page. `false` keeps schedules overlay-only (no URL). Default `'/schedules'`. */
    schedules?: string | false;
    /** Environments page. `false` keeps environments overlay-only (no URL). Default `'/environments'`. */
    environments?: string | false;
    /** Artifacts page. Preview lives at `<artifacts>/:artifactRef`. `false` keeps artifacts overlay-only (no URL). Default `'/artifacts'`. */
    artifacts?: string | false;
    /** Detail-only artifact share link. `false` disables. Default `'/artifacts/share/:artifactRef'`. */
    sharedArtifact?: string | false;
    /** Agent builder. `false` disables its dedicated URL. Default `'/build-agent'`. */
    buildAgent?: string | false;
    /** Immutable "Try" agent. `false` disables. Default `'/agents/:agentName'`. */
    agent?: string | false;
    /** Session deep link. `false` disables. Default `'/sessions/:sessionId'`. */
    session?: string | false;
    /** Detail-only session share link. `false` disables. Default `'/sessions/share/:sessionId'`. */
    sharedSession?: string | false;
    /** All-user sessions browser. `false` disables. Default `'/sessions'`. */
    sessionsBrowser?: string | false;
  };
};

/** Fully-resolved templates with defaults applied. `null` = that place has no URL. */
export type ResolvedRoutes = {
  basename: string;
  root: string;
  settings: string | null;
  library: string | null;
  libraryAgent: string | null;
  schedules: string | null;
  environments: string | null;
  artifacts: string | null;
  artifact: string | null;
  sharedArtifact: string | null;
  buildAgent: string | null;
  agent: string | null;
  session: string | null;
  sharedSession: string | null;
  sessionsBrowser: string | null;
};

/** Inputs for deriving the current place from shell + runtime state. */
export type ShellSnapshot = {
  settingsOpen: boolean;
  /** When settings is open on Environments, place stays `/environments`. */
  settingsSection?: SettingsSection;
  libraryOpen: boolean;
  sessionsOpen: boolean;
  sharedSessionId: string | null;
  libraryAgentId: string | null;
  schedulesOpen: boolean;
  environmentsOpen: boolean;
  artifactsOpen: boolean;
  artifactRef: string | null;
  sharedArtifactRef: string | null;
  pendingSessionId?: string;
  /** Remote id of the active thread once a fresh chat is persisted. */
  activeRemoteId?: string;
  /** When set, prefer pendingSessionId over a stale activeRemoteId for URL sync. */
  sessionAccessError?: string | null;
  mode: ShellMode;
  agentConfigMode: AgentConfig['mode'];
};
