import { HTTPException } from 'hono/http-exception';

import type { Authenticator } from './authenticator';
import { STANDALONE_REQUEST_CONTEXT, type RequestContext } from './identity';

export class StandaloneAuthenticator implements Authenticator {
  authenticate(): Promise<RequestContext> {
    return Promise.resolve(STANDALONE_REQUEST_CONTEXT);
  }

  refresh(): Promise<void> {
    return Promise.reject(new HTTPException(401, { message: 'Session refresh not supported' }));
  }
}
