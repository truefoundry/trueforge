import { TrueForgeAuthMode } from '../config';
import { TrueFoundryAuthenticator } from '../truefoundry/TrueFoundryAuthenticator';
import type { TrueFoundryServiceFoundryServerClient } from '../truefoundry/TrueFoundryServiceFoundryServerClient';
import type { Authenticator } from './authenticator';
import { OidcAuthenticator } from './oidcAuthenticator';
import { StandaloneAuthenticator } from './standaloneAuthenticator';

export type CreateAuthenticatorParams =
  | { mode: TrueForgeAuthMode.Standalone }
  | { mode: TrueForgeAuthMode.Oidc }
  | {
      mode: TrueForgeAuthMode.TrueFoundry;
      serviceFoundryClient: TrueFoundryServiceFoundryServerClient;
      clientIpHeader: string;
    };

/** Build the single process authenticator from resolved auth mode. */
export function createAuthenticator(params: CreateAuthenticatorParams): Authenticator {
  switch (params.mode) {
    case TrueForgeAuthMode.TrueFoundry:
      return new TrueFoundryAuthenticator({
        client: params.serviceFoundryClient,
        clientIpHeader: params.clientIpHeader,
      });
    case TrueForgeAuthMode.Oidc:
      return new OidcAuthenticator();
    case TrueForgeAuthMode.Standalone:
      return new StandaloneAuthenticator();
  }
}
