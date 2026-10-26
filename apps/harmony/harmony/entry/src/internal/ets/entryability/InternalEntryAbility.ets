import Want from '@ohos.app.ability.Want';
import AbilityConstant from '@ohos.app.ability.AbilityConstant';
import FoundationBaseAbility from '../../../main/ets/entryability/FoundationBaseAbility';
import { installInternalModules } from '../foundation/InternalRegistration';
export default class InternalEntryAbility extends FoundationBaseAbility {
  override onCreate(want: Want, launchParam?: AbilityConstant.LaunchParam): void {
    installInternalModules(); super.onCreate(want, launchParam);
  }
  override getPagePath(): string { return '../../internal/ets/pages/Index'; }
}
