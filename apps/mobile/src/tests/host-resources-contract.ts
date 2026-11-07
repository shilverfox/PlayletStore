import type { HostServices } from '../foundation/HostContext';
import type { HostResources, IdentityTicket } from '@foundation/session/lite';

type Never<T extends never> = T;
type Portable = HostResources<unknown, unknown, unknown, unknown, unknown>;
/** Compiler gate: these fields must never become requirements of portable resources. */
export type NoDurableSessionFields = Never<
  Extract<
    keyof Portable,
    | 'captureFence'
    | 'captureCurrent'
    | 'lease'
    | 'revision'
    | 'bootId'
    | 'receipt'
    | 'session'
  >
>;
export type NoDurableTicketFields = Never<
  Extract<
    keyof IdentityTicket,
    'fence' | 'lease' | 'revision' | 'receipt' | 'bootId'
  >
>;

export type NoDurableHostContextResources = Never<
  Extract<
    keyof ReturnType<NonNullable<HostServices['session']>['resources']>,
    | 'captureFence'
    | 'captureCurrent'
    | 'lease'
    | 'revision'
    | 'bootId'
    | 'receipt'
    | 'session'
  >
>;
