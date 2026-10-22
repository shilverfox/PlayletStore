import { useNavigation } from '@react-navigation/native';
import { useMemo } from 'react';

import { Paths } from '@/navigation/paths';
import type { RootScreenProps } from '@/navigation/types';
import { useTheme } from '@/theme';

import {
  FoundationUIProvider,
  tokensFromTCM,
  UIButton,
} from '../../../../packages/foundation-ui/src/index.ts';
import { useHostServices } from './HostContext';
import { useFoundationUIStrings } from './ui-localization';

/** Entry consumes the already validated Host snapshot; no second bootstrap. */
export default function FoundationUIEntry() {
  const host = useHostServices();
  const navigation =
    useNavigation<RootScreenProps<Paths.Startup>['navigation']>();
  const theme = useTheme();
  const tokens = useMemo(() => tokensFromTCM(theme), [theme]);
  const strings = useFoundationUIStrings();
  if (!['diagnostic-services', 'internal-tools'].includes(host.profile))
    return undefined;
  return (
    <FoundationUIProvider
      direction={strings.direction}
      locale={strings.locale}
      messages={strings.messages}
      timeZone={host.appInfo.timeZone}
      tokens={tokens}
    >
      <UIButton
        label={strings.screen.open}
        onPress={() => {
          navigation.navigate(Paths.FoundationUI, { appInfo: host.appInfo });
        }}
      />
    </FoundationUIProvider>
  );
}
