import type { BusinessKyClient } from '@/services/foundation-ky';

import { type User, userSchema } from './schema';

const NO_SESSION_ERROR = 'host-session-required';

export type UserRequestOptions = Readonly<{
  signal?: AbortSignal;
}>;

export type UserServicesApi = Readonly<{
  fetchOne: (id: number, requestOptions?: UserRequestOptions) => Promise<User>;
}>;

/** Creates user domain services strictly bound to a Session-fenced `BusinessKyClient`. */
export function createUserServices(client: BusinessKyClient): UserServicesApi {
  return {
    fetchOne: async (
      id: number,
      requestOptions?: UserRequestOptions,
    ): Promise<User> => {
      const response = await (
        requestOptions
          ? client.get(`users/${id}`, requestOptions)
          : client.get(`users/${id}`)
      ).json();
      return userSchema.parse(response);
    },
  };
}

export const UserServices = {
  fetchOne: (
    id: number,
    client?: BusinessKyClient,
    requestOptions?: UserRequestOptions,
  ): Promise<User> => {
    if (!client) {
      return Promise.reject(new Error(NO_SESSION_ERROR));
    }
    return createUserServices(client).fetchOne(id, requestOptions);
  },
};
