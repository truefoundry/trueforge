import type { ReactNode } from 'react';
import type {
  AgentDetail,
  AgentMetricChartDefinition,
  AgentMetricGraph,
  AgentMetricMeter,
  CodeSnippet,
  Subject,
  TurnStatus,
} from '../../server/types.js';
import type { SessionMetrics } from '../../utils/buildSessionMetrics.js';
import type { SessionEventTimelineSegment, SessionEventType } from '../../utils/sessionEventTimeline.js';
import type { LibraryAgentTab, SessionTimeRange } from '../../utils/sessionShareUrl.js';
import type { SessionInputTokensBreakdown, SessionTurnView } from '../../utils/sessionTurnViews.js';

export type AgentSessionsProps = {
  /** Library tab locks the list to this agent. Omit on the all-user Sessions page. */
  agentId?: string;
  startTimestamp?: string;
  endTimestamp?: string;
  /** When true, list only sessions created by the current subject. */
  createdByMe?: boolean;
  /** When `sessions`, selection writes `view=sessions` and pins `s_sts`/`s_ets`. */
  shareView?: 'sessions' | null;
  /** Render only the selected detail pane for a shared-session URL. */
  detailOnly?: boolean;
  detailSessionId?: string;
  onCloseDetail?: () => void;
  /** Restores the rolling recent-session window from a URL-loaded session. */
  onLoadRecentSessions?: () => void;
  /** Bump to force a reload of the sessions list and active detail. */
  refreshKey?: number;
  /** Called when the loading state changes (list or detail). */
  onLoadingChange?: (loading: boolean) => void;
};

export type AgentSessionListRowProps = {
  title: string;
  agentName?: string;
  /** Set when the session was created by a schedule run. */
  scheduleId?: string;
  lastActivityAt: string;
  /** Last-turn status for the after-title status dot / running title shimmer. */
  lastTurnStatus?: TurnStatus;
  metrics: {
    totalTurns: number;
    totalCostInUsd?: number;
    totalDurationMs: number;
  };
  /** Session creator; avatar shown in the meta row when present. */
  createdBySubject?: Subject;
  active: boolean;
  onSelect: () => void;
  /** Session share href for right-click / open-in-new-tab. */
  href?: string;
  /** Opens delete confirmation; does not call the API. */
  onRequestDelete?: () => void;
  /** When false, Delete is disabled via PermissionGuard. Defaults to true. */
  canDelete?: boolean;
  /** Opens the originating schedule by id; the tooltip link is hidden when omitted. */
  onOpenSchedule?: (schedule: { id: string; name: string }) => void;
  /** Resolved on first tooltip hover; `null` when the schedule can't be loaded. */
  loadScheduleName?: (scheduleId: string) => Promise<string | null>;
};

export type AgentSessionDetailHeaderProps = {
  title: string;
  sessionId: string;
  onClose: () => void;
  /** Session metadata key-value pairs. */
  metadata?: Record<string, string>;
  /** `draft` for an inline agent spec; `saved` for a named registry agent. */
  agentBinding?: 'draft' | 'saved';
  /**
   * When set with `resumeLabel`, shows Resume Chat / Resume Agent building as a
   * new-tab link (session deep link). Preferred over `onResume` when both are set.
   */
  resumeHref?: string;
  /** In-shell resume fallback when no session deep link is available. */
  onResume?: () => void;
  /** Label for the resume action. */
  resumeLabel?: string;
  /** Whether the current user may resume this session. */
  canResume?: boolean;
  /** Whether the current user may share this session. Defaults to true. */
  canShare?: boolean;
  /** When true with `onOpenArtifacts` and a positive `artifactCount`, shows the Artifacts header control. */
  artifactsSupported?: boolean;
  /** Session artifact count; the Artifacts control is hidden until this is greater than zero. */
  artifactCount?: number;
  /** Opens the session artifacts drawer. */
  onOpenArtifacts?: () => void;
  /** Refetches the open session detail and event timeline. */
  onReload?: () => void;
  /** True while the session detail or events query is refetching. */
  isReloading?: boolean;
};

export type AgentSessionTurnHeaderProps = {
  turnNumber: number;
  totalTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  inputTokensBreakdown?: SessionInputTokensBreakdown;
  durationMs?: number;
  totalCostInUsd?: number;
  modelName?: string;
};

export type AgentSessionMetricsStripProps = {
  metrics: SessionMetrics;
};

export type AgentSessionEventTimelineProps = {
  turns: SessionTurnView[];
  segments: SessionEventTimelineSegment[];
  onSelectTurn?: (index: number) => void;
};

export type AgentSessionEventTimelineChartProps = {
  turns: SessionTurnView[];
  segments: SessionEventTimelineSegment[];
  hiddenTypes: ReadonlySet<SessionEventType>;
  onSelectTurn?: (index: number) => void;
};

export type AgentDetailsTab = LibraryAgentTab;

export type AgentDetailsPageProps = {
  agentId: string;
};

export type AgentDetailsHeaderProps = {
  agentId: string;
  detail?: AgentDetail;
  onBack: () => void;
};

export type AgentDetailsTabsProps = {
  activeTab: AgentDetailsTab;
  onTabChange: (tab: AgentDetailsTab) => void;
  showMetrics?: boolean;
  showSchedules?: boolean;
  end?: ReactNode;
};

export type AgentMetricsProps = {
  agentId: string;
  showTimeRangeFilter?: boolean;
} & (
  | {
      timeRange: SessionTimeRange;
      onTimeRangeChange: (range: SessionTimeRange) => void;
    }
  | {
      timeRange?: undefined;
      onTimeRangeChange?: undefined;
    }
);

export type AgentMetricChartResult = {
  definition: AgentMetricChartDefinition;
  graphs?: AgentMetricGraph[];
  error?: string;
};

export type AgentMetricsViewProps = {
  meters?: AgentMetricMeter[];
  meterError?: string;
  charts: AgentMetricChartResult[];
  chartsLoading: boolean;
  chartsError?: string;
  timeRange: SessionTimeRange;
  onTimeRangeChange: (range: SessionTimeRange) => void;
  showTimeRangeFilter?: boolean;
};

export type AgentMetricStatisticsProps = {
  meters: AgentMetricMeter[];
};

export type AgentMetricsTimeRangeFilterProps = {
  timeRange: SessionTimeRange;
  onTimeRangeChange: (range: SessionTimeRange) => void;
};

export type AgentMetricCardProps = {
  meter: AgentMetricMeter;
};

export type AgentMetricChartProps = {
  graph?: AgentMetricGraph;
  definition: AgentMetricChartDefinition;
  error?: string;
  colorIndex?: number;
};

export type AgentOverviewProps = {
  detail: AgentDetail;
};

export type AgentOverviewCardProps = {
  title: string;
  icon?: string;
  count?: number;
  children: ReactNode;
};

export type AgentCodeSnippetsProps = {
  snippets: CodeSnippet[];
};

export type AgentCodeBlockProps = {
  code: string;
  language: string;
};

export type AgentDetailsUnavailableProps = {
  onBack: () => void;
  reason?: string;
};
