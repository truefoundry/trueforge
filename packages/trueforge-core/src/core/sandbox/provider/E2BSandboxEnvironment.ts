import { SANDBOX_IMAGE_URI } from '../sandboxImage';

/** getBuildStatus reason when this environment has never been registered with E2B. */
export const E2B_TEMPLATE_NOT_STARTED_REASON = 'Sandbox image build not started.';

export interface E2BSandboxEnvironmentOptions {
  /** E2B template alias to build or boot from (persisted env-version external_ref). */
  template_ref: string;
  /**
   * Base container image the template is built from. Defaults to the release sandbox image so
   * the pre-installed tooling (git, python3, MCP client runtime) is present.
   */
  image_uri?: string | undefined;
  /** E2B templates fix cpu and memory at build time; disk is image-defined and ignored. */
  resources: {
    cpu: number;
    memory: number;
    disk: number;
  };
  image?:
    | {
        type: 'build';
        build_script?: string | undefined;
      }
    | undefined;
  environment_variables?: Record<string, string> | undefined;
  networking?:
    | {
        network_block_all?: boolean | undefined;
        domain_allow_list?: string | undefined;
        secrets?: E2BSandboxSecretInjection[] | undefined;
      }
    | undefined;
}

/** One E2B secret the egress proxy writes into a header on requests to the listed hosts. */
export interface E2BSandboxSecretInjection {
  /** Name of the E2B secret holding the value. */
  secret_name: string;
  hosts: string[];
  header: string;
  /** Text placed before the secret in the header value, for example `Bearer `. */
  prefix?: string | undefined;
}

/** Plain E2B create/build input (template alias + create params). */
export interface E2BSandboxEnvironment {
  template_ref: string;
  image_uri: string;
  resources: E2BSandboxEnvironmentOptions['resources'];
  image?: E2BSandboxEnvironmentOptions['image'];
  environment_variables?: E2BSandboxEnvironmentOptions['environment_variables'];
  networking?: E2BSandboxEnvironmentOptions['networking'];
}

/** Apply defaults (e.g. release image) onto E2B env options. */
export function createE2BSandboxEnvironment(options: E2BSandboxEnvironmentOptions): E2BSandboxEnvironment {
  return {
    template_ref: options.template_ref,
    image_uri: options.image_uri ?? SANDBOX_IMAGE_URI,
    resources: options.resources,
    ...(options.image !== undefined ? { image: options.image } : {}),
    ...(options.environment_variables !== undefined ? { environment_variables: options.environment_variables } : {}),
    ...(options.networking !== undefined ? { networking: options.networking } : {}),
  };
}
