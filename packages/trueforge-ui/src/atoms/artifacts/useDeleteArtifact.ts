import { useMutation } from '@tanstack/react-query';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { useToasterOptional } from '../../containers/ToasterContainer.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useArtifactServer } from '../../server/ServerContext.js';
import type { Artifact } from '../../server/types.js';
import { artifactPreviewKey } from './artifactDisplay.js';

export function useDeleteArtifact() {
  const artifactServer = useArtifactServer();
  const queryClient = useServerQueryClient();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();

  return useMutation(
    {
      mutationFn: ({ artifact }: { artifact: Artifact }) => artifactServer.deleteArtifact({ id: artifact.id }),
      onSuccess: (_result, { artifact }) => {
        track(AnalyticsEvents.Artifact.DELETED, { artifact_id: artifact.id });
        toaster?.showSuccess({ title: 'Artifact deleted' });
        queryClient.removeQueries({ queryKey: queryKeys.artifacts.filesOf(artifactPreviewKey(artifact)) });
        queryClient.removeQueries({ queryKey: queryKeys.artifacts.detail(artifact.id) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.lists() });
        void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.sessions() });
      },
    },
    queryClient,
  );
}
