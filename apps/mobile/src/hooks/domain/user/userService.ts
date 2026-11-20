import type { BusinessKyClient } from '@/services/foundation-ky';

import { instance } from '@/services/instance';

import { type User, userSchema } from './schema';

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
  fetchOne: async (
    id: number,
    client?: BusinessKyClient,
    requestOptions?: UserRequestOptions,
  ): Promise<User> => {
    if (client) {
      return createUserServices(client).fetchOne(id, requestOptions);
    }
    const response = await (
      requestOptions
        ? instance.get(`users/${id}`, requestOptions)
        : instance.get(`users/${id}`)
    ).json();
    return userSchema.parse(response);
  },
};
