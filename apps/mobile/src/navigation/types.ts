import type { AppInfo } from '../../../../packages/foundation-environment/src/index.ts';
import type { StackScreenProps } from '@react-navigation/stack';

import type { Paths } from '@/navigation/paths';

export type RootScreenProps<
  S extends keyof RootStackParamList = keyof RootStackParamList,
> = StackScreenProps<RootStackParamList, S>;

export type RootStackParamList = {
  [Paths.Example]: undefined;
  [Paths.FoundationUI]: { readonly appInfo: AppInfo };
  [Paths.Startup]: undefined;
};
