/** Shared C05 protocol/client only. Native provider and Host wiring are separate. */
export type * from "./deep-link-inbox-types.ts";
export {
  createDeepLinkInboxClient,
  DeepLinkInboxClient,
  DeepLinkInboxError,
} from "./deep-link-inbox-client.ts";
export type {
  DeepLinkInboxClientOptions,
  DeepLinkCallOptions,
} from "./deep-link-inbox-client.ts";
export {
  createDeepLinkInboxCoordinator,
  DeepLinkInboxCoordinator,
} from "./deep-link-inbox-coordinator.ts";
export type {
  DeepLinkDelivery,
  DeepLinkHostControls,
  DeepLinkPrepared,
  DeepLinkCoordinatorOptions,
  DeepLinkCoordinatorSnapshot,
} from "./deep-link-inbox-coordinator.ts";
export type { DeepLinkInboxCode } from "./deep-link-inbox-codec.ts";
