import type { UIPage } from '../../../../packages/foundation-ui/src/index.ts';
import type { UIShowcaseItem } from '../../../../packages/foundation-ui/src/UIShowcase.tsx';

import { useCallback, useMemo, useState } from 'react';
import { I18nManager, Platform, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Paths } from '@/navigation/paths';
import type { RootScreenProps } from '@/navigation/types';
import { useTheme } from '@/theme';

import { validateAppInfo } from '../../../../packages/foundation-environment/src/index.ts';
import {
  formatUIDate,
  formatUINumber,
  FoundationUIProvider,
  nativeDirectionStatus,
  tokensFromTCM,
  UIButton,
  UINotice,
  UIText,
} from '../../../../packages/foundation-ui/src/index.ts';
import { diagnosticFont } from '../../../../packages/foundation-ui/src/native-font.ts';
import { UIShowcase } from '../../../../packages/foundation-ui/src/UIShowcase.tsx';
import { useHostSite } from './HostSiteContext';
import { useFoundationUIStrings } from './ui-localization';

const SAMPLE_NUMBER = 1234.56;
const diagnosticFontFamily =
  Platform.OS === 'ios'
    ? diagnosticFont.ios.family
    : Platform.OS === 'android'
      ? diagnosticFont.android.family
      : undefined;

function readPublicAppInfo(parameters: unknown) {
  if (
    !parameters ||
    typeof parameters !== 'object' ||
    Array.isArray(parameters)
  )
    return undefined;
  try {
    return validateAppInfo((parameters as Record<string, unknown>).appInfo);
  } catch {
    return undefined;
  }
}

/** A bounded navigation screen, rather than a FlatList inside the lab scroll. */
export default function FoundationUIScreen({
  navigation,
  route,
}: RootScreenProps<Paths.FoundationUI>) {
  const { profile } = useHostSite();
  const theme = useTheme();
  const strings = useFoundationUIStrings();
  const tokens = useMemo(() => tokensFromTCM(theme), [theme]);
  const [heading, setHeading] = useState<string>();
  // The timestamp stays fixed for this screen's lifetime.
  // eslint-disable-next-line react/hook-use-state
  const [observedAt] = useState(() => Date.now());
  const [previewRTL, setPreviewRTL] = useState(false);
  const appInfo = useMemo(
    () => readPublicAppInfo(route.params),
    [route.params],
  );
  const items = useMemo<readonly UIShowcaseItem[]>(
    () =>
      appInfo
        ? [
            { id: 'appId', label: appInfo.appId },
            { id: 'hostVersion', label: appInfo.hostVersion },
            { id: 'buildId', label: appInfo.buildId },
            { id: 'platform', label: appInfo.platform },
            { id: 'runtimeId', label: appInfo.runtimeId },
            ...appInfo.capabilities.map((capability) => ({
              id: `capability:${capability}`,
              label: capability,
            })),
          ]
        : [],
    [appInfo],
  );
  // The port pages real, read-only Host declarations. It performs no HTTP,
  // Session mutation, admission or mock business operation.
  const loadPage = useCallback(
    (
      cursor: null | string,
      signal: AbortSignal,
    ): Promise<UIPage<UIShowcaseItem>> => {
      if (signal.aborted) return Promise.reject(new Error('UI cancelled'));
      if (cursor !== null && !/^(0|[1-9]\d*)$/.test(cursor))
        return Promise.reject(new Error('Invalid UI cursor'));
      const start = cursor === null ? 0 : Number(cursor);
      if (!Number.isSafeInteger(start) || start > items.length)
        return Promise.reject(new Error('Invalid UI cursor'));
      const end = Math.min(start + 4, items.length);
      return Promise.resolve({
        items: items.slice(start, end),
        // The shared cursor protocol uses null for the end of the list.
        // eslint-disable-next-line unicorn/no-null
        nextCursor: end < items.length ? String(end) : null,
      });
    },
    [items],
  );
  if (!['diagnostic-services', 'internal-tools'].includes(profile) || !appInfo)
    return <Text accessibilityRole="alert">{strings.screen.blocked}</Text>;
  const direction = previewRTL ? 'rtl' : strings.direction;
  const date = formatUIDate(observedAt, strings.locale, appInfo.timeZone, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const number = formatUINumber(SAMPLE_NUMBER, strings.locale);
  const restartRequired =
    nativeDirectionStatus(direction, I18nManager.isRTL) === 'restart-required';
  return (
    <SafeAreaView style={{ backgroundColor: tokens.color.background, flex: 1 }}>
      <FoundationUIProvider
        direction={direction}
        locale={strings.locale}
        messages={strings.messages}
        timeZone={appInfo.timeZone}
        tokens={tokens}
      >
        <UIShowcase
          header={
            <View style={{ gap: 8 }}>
              <UIButton
                label={strings.screen.back}
                onPress={() => {
                  navigation.goBack();
                }}
              />
              <UIButton
                label={strings.screen.theme}
                onPress={() => {
                  theme.changeTheme(
                    theme.variant === 'dark' ? 'default' : 'dark',
                  );
                }}
              />
              <UIButton
                label={`${strings.screen.direction}: ${direction}`}
                onPress={() => {
                  setPreviewRTL((previous) => !previous);
                }}
              />
              <UIText>{strings.screen.appSnapshot}</UIText>
              <UIText>{`${strings.screen.numberLabel}: ${number.text}`}</UIText>
              <UIText>{`${strings.screen.dateLabel}: ${date.text}`}</UIText>
              {number.status !== 'formatted' || date.status !== 'formatted' ? (
                <UINotice message={strings.screen.formatUnsupported} />
              ) : undefined}
              {restartRequired ? (
                <UINotice message={strings.screen.rtlRestart} />
              ) : undefined}
            </View>
          }
          labels={{ ...strings.labels, title: heading ?? strings.labels.title }}
          loadPage={loadPage}
          onSubmit={(value, signal) => {
            if (!signal.aborted) setHeading(value.name);
          }}
          queryKey={route.key}
          registeredFontFamily={diagnosticFontFamily}
        />
      </FoundationUIProvider>
    </SafeAreaView>
  );
}
