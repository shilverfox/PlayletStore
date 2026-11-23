import { FoundationSessionPackage, FoundationSessionLitePackage } from '@foundation/native-session';
import { HostSessionHttpAccess,HostSessionImageIdentityAccess } from './foundation/HostSessionService';
import { FoundationBootPackage } from '@foundation/native-boot';
import { FoundationAppStorePackage } from '@foundation/native-app-store';
import { configureHostAppStore } from './foundation/HostAppStoreConfiguration';
import { FoundationPermissionsPackage } from '@foundation/native-permissions';
import { configureHostPermissions } from './foundation/HostPermissionsConfiguration';
import { FoundationSecurityPackage } from '@foundation/native-security';
import { hostSecurityErrorFactory } from './foundation/HostSecurityErrorFactory';
import { FoundationLifecyclePackage } from '@foundation/native-lifecycle';
import { FoundationAppInfoPackage } from '@foundation/native-app-info';
import { FoundationFilesPackage } from '@foundation/native-files';
import { FoundationHttpPackage } from '@foundation/native-http';
import { FoundationHttpHostAdapter } from './foundation/FoundationHttpHostAdapter';
import BuildProfile from 'BuildProfile';
import { FOUNDATION_INTERNAL_HOST } from './foundation/InternalBuild';
import { FoundationImagePackage } from '@foundation/native-image';
import { FoundationConnectivityPackage } from '@foundation/connectivity';
/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { FoundationPackage } from './foundation/FoundationPackage';
import type { RNPackageContext, RNOHPackage } from '@rnoh/react-native-openharmony';
import { createRNOHPackages as createRNOHPackagesAutolinking } from './RNOHPackagesFactory';

export function getRNOHPackages(ctx: RNPackageContext): RNOHPackage[] {
  configureHostAppStore();
  configureHostPermissions();
  return [
    ...createRNOHPackagesAutolinking(ctx),
    new FoundationConnectivityPackage(ctx),
    new FoundationAppInfoPackage(ctx),
    new FoundationLifecyclePackage(ctx),
    new FoundationAppStorePackage(ctx),
    new FoundationPermissionsPackage(ctx),
    new FoundationSecurityPackage(ctx, hostSecurityErrorFactory),
    new FoundationFilesPackage(ctx, {production:BuildProfile.FOUNDATION_PRODUCTION,debug:BuildProfile.DEBUG,internal:FOUNDATION_INTERNAL_HOST}),
    new FoundationHttpPackage(ctx, (uiCtx) => new FoundationHttpHostAdapter(uiCtx), {production:BuildProfile.FOUNDATION_PRODUCTION,debug:BuildProfile.DEBUG,internal:FOUNDATION_INTERNAL_HOST},new HostSessionHttpAccess()),
    new FoundationImagePackage(ctx, {production:BuildProfile.FOUNDATION_PRODUCTION,debug:BuildProfile.DEBUG,internal:FOUNDATION_INTERNAL_HOST},new HostSessionImageIdentityAccess()),
    new FoundationBootPackage(ctx),
    new FoundationSessionPackage(ctx),
    new FoundationSessionLitePackage(ctx),
    new FoundationPackage(ctx)
  ];
}
