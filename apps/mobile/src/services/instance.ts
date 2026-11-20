import ky from 'ky';

const prefixUrl = `${process.env.API_URL ?? ''}/`;

/**
 * Legacy unauthenticated `ky` instance kept for backward compatibility.
 * New and migrated business modules should prefer `createBusinessKyClient(resources)`
 * bound to `HostServices.session.resources()` so requests inherit Session realm isolation,
 * auth refresh, and cancellation.
 */
export const instance = ky.extend({
  headers: {
    Accept: 'application/json',
  },
  prefixUrl,
});

export {
  type BusinessHeaderInit,
  type BusinessKyClient,
  type BusinessKyClientOptions,
  type BusinessQueryInit,
  type BusinessQueryValue,
  type BusinessRequestOptions,
  type BusinessResponsePromise,
  createBusinessKyClient,
  createKyNetworkTransport,
  type KyNetworkTransportOptions,
} from './foundation-ky';
