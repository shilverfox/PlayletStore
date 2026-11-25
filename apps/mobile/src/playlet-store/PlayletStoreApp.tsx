import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';

const SAFE_TOP_INSET =
  Platform.OS === 'ios'
    ? 54
    : (Platform.OS as string) === 'harmony'
      ? 44
      : (StatusBar.currentHeight ?? 0);

const SAFE_BOTTOM_INSET =
  Platform.OS === 'ios' ? 20 : (Platform.OS as string) === 'harmony' ? 16 : 0;

import { type PlayletApiClient } from './api/playletApi';
import { LoginScreen } from './screens/LoginScreen';
import { PlayletDetailScreen } from './screens/PlayletDetailScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { SettingsDiagnosticsScreen } from './screens/SettingsDiagnosticsScreen';
import { TheaterFeedScreen } from './screens/TheaterFeedScreen';
import { VipCampaignScreen } from './screens/VipCampaignScreen';
import {
  DeepLinkInbox,
  PlayletStoreProvider,
  type ScopedUserStorage,
  type VipCampaignLoader,
  usePlayletStore,
} from './state/playletStore';
import { playletTokens } from './theme/tokens';

export type PlayletTab = 'theater' | 'vip' | 'profile' | 'settings';

type StackOverlay =
  | { kind: 'none' }
  | { kind: 'detail'; playletId: string; episode: number }
  | {
      kind: 'login';
      returnToDetail?: { playletId: string; episode: number };
    };

const TABS: readonly { key: PlayletTab; label: string }[] = [
  { key: 'theater', label: '剧场' },
  { key: 'vip', label: 'VIP 会场' },
  { key: 'profile', label: '我的' },
  { key: 'settings', label: '设置' },
];

export type PlayletStoreAppProps = {
  apiClient?: PlayletApiClient;
  scopedStorage?: ScopedUserStorage;
  campaignLoader?: VipCampaignLoader;
  initialDeepLink?: string;
  initialTab?: PlayletTab;
  initialOnline?: boolean;
};

function PlayletStoreShell({
  initialDeepLink,
  initialTab = 'theater',
}: {
  initialDeepLink?: string;
  initialTab?: PlayletTab;
}) {
  const {
    consumePendingIntent,
    favoriteIds,
    toggleFavorite,
    toastMessage,
    showToast,
  } = usePlayletStore();

  const [activeTab, setActiveTab] = useState<PlayletTab>(initialTab);
  const [overlay, setOverlay] = useState<StackOverlay>({ kind: 'none' });
  const deepLinkInboxRef = useRef(new DeepLinkInbox());

  const handleDeepLinkUri = useCallback(
    (uri: string, eventId: string) => {
      const parsed = deepLinkInboxRef.current.consume(eventId, uri);
      if (!parsed || !parsed.ok) return;
      if (parsed.clamped) {
        showToast('集数超出范围，已自动定位至第 1 集');
      }
      setOverlay({
        kind: 'detail',
        playletId: parsed.playletId,
        episode: parsed.episode,
      });
    },
    [showToast],
  );

  // Cold-start DeepLink
  useEffect(() => {
    if (initialDeepLink) {
      handleDeepLinkUri(initialDeepLink, `initial:${initialDeepLink}`);
      return;
    }
    Linking.getInitialURL?.()
      .then((url) => {
        if (url) {
          handleDeepLinkUri(url, `cold:${url}`);
        }
      })
      .catch(() => {});
  }, [handleDeepLinkUri, initialDeepLink]);

  // Hot-start DeepLink
  useEffect(() => {
    const subscription = Linking.addEventListener?.('url', ({ url }) => {
      if (url) {
        handleDeepLinkUri(url, `hot:${Date.now()}:${url}`);
      }
    });
    return () => {
      subscription?.remove?.();
    };
  }, [handleDeepLinkUri]);

  const openDetail = useCallback((playletId: string, episode = 1) => {
    setOverlay({ kind: 'detail', playletId, episode });
  }, []);

  const openLogin = useCallback(
    (returnToDetail?: { playletId: string; episode: number }) => {
      setOverlay({ kind: 'login', returnToDetail });
    },
    [],
  );

  const handleLoginSuccess = useCallback(async () => {
    const intent = consumePendingIntent();
    if (intent) {
      if (intent.action === 'favorite' && !favoriteIds.has(intent.playletId)) {
        try {
          await toggleFavorite(intent.playletId);
          showToast('登录成功，已自动完成追剧');
        } catch {
          // Non-fatal
        }
      }
      setOverlay({
        kind: 'detail',
        playletId: intent.playletId,
        episode: intent.episode,
      });
      return;
    }

    if (overlay.kind === 'login' && overlay.returnToDetail) {
      setOverlay({
        kind: 'detail',
        playletId: overlay.returnToDetail.playletId,
        episode: overlay.returnToDetail.episode,
      });
      return;
    }

    setOverlay({ kind: 'none' });
  }, [consumePendingIntent, favoriteIds, overlay, showToast, toggleFavorite]);

  const showTabBar = overlay.kind === 'none';

  return (
    <View testID="playlet-store-root" style={styles.root}>
      <View style={styles.body}>
        {overlay.kind === 'detail' ? (
          <PlayletDetailScreen
            playletId={overlay.playletId}
            initialEpisode={overlay.episode}
            onBack={() => setOverlay({ kind: 'none' })}
            onRequireLogin={() =>
              openLogin({
                playletId: overlay.playletId,
                episode: overlay.episode,
              })
            }
            onOpenVipCampaign={() => {
              setOverlay({ kind: 'none' });
              setActiveTab('vip');
            }}
          />
        ) : overlay.kind === 'login' ? (
          <LoginScreen
            onClose={() => {
              if (overlay.returnToDetail) {
                setOverlay({
                  kind: 'detail',
                  playletId: overlay.returnToDetail.playletId,
                  episode: overlay.returnToDetail.episode,
                });
              } else {
                setOverlay({ kind: 'none' });
              }
            }}
            onLoginSuccess={handleLoginSuccess}
          />
        ) : activeTab === 'theater' ? (
          <TheaterFeedScreen
            onSelectPlaylet={(id, ep) => openDetail(id, ep ?? 1)}
            onOpenLogin={() => openLogin()}
          />
        ) : activeTab === 'vip' ? (
          <VipCampaignScreen
            onSelectPlaylet={(id) => openDetail(id, 1)}
            onOpenLogin={() => openLogin()}
            onBackHome={() => setActiveTab('theater')}
          />
        ) : activeTab === 'profile' ? (
          <ProfileScreen
            onOpenLogin={() => openLogin()}
            onSelectPlaylet={(id) => openDetail(id, 1)}
            onOpenVipCampaign={() => setActiveTab('vip')}
          />
        ) : (
          <SettingsDiagnosticsScreen />
        )}
      </View>

      {toastMessage ? (
        <View testID="playlet-toast" style={styles.toast}>
          <Text style={styles.toastText}>{toastMessage}</Text>
        </View>
      ) : null}

      {showTabBar ? (
        <View testID="playlet-tab-bar" style={styles.tabBar}>
          {TABS.map((tab) => {
            const active = tab.key === activeTab;
            const activeColor =
              tab.key === 'vip'
                ? playletTokens.color.vipGold
                : playletTokens.color.brandPrimary;
            return (
              <Pressable
                key={tab.key}
                testID={`tab-${tab.key}`}
                style={styles.tabItem}
                onPress={() => setActiveTab(tab.key)}
              >
                <Text
                  style={[
                    styles.tabLabel,
                    active && { color: activeColor, fontWeight: '700' },
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export function PlayletStoreApp({
  apiClient,
  scopedStorage,
  campaignLoader,
  initialDeepLink,
  initialTab,
  initialOnline,
}: PlayletStoreAppProps = {}) {
  return (
    <PlayletStoreProvider
      apiClient={apiClient}
      scopedStorage={scopedStorage}
      campaignLoader={campaignLoader}
      initialOnline={initialOnline}
    >
      <PlayletStoreShell
        initialDeepLink={initialDeepLink}
        initialTab={initialTab}
      />
    </PlayletStoreProvider>
  );
}

export default PlayletStoreApp;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: playletTokens.color.bgSurface,
    paddingTop: SAFE_TOP_INSET,
  },
  body: {
    flex: 1,
    backgroundColor: playletTokens.color.bgCanvas,
  },
  tabBar: {
    height: playletTokens.tabBarHeight + SAFE_BOTTOM_INSET,
    paddingBottom: SAFE_BOTTOM_INSET,
    flexDirection: 'row',
    backgroundColor: playletTokens.color.bgSurface,
    borderTopWidth: 1,
    borderTopColor: playletTokens.color.borderHairline,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: playletTokens.touchTargetMin,
  },
  tabLabel: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textTertiary,
  },
  toast: {
    position: 'absolute',
    bottom: playletTokens.tabBarHeight + 16,
    left: 24,
    right: 24,
    backgroundColor: 'rgba(17, 19, 24, 0.9)',
    borderRadius: playletTokens.radius.pill,
    paddingHorizontal: playletTokens.spacing.lg,
    paddingVertical: 10,
    alignItems: 'center',
  },
  toastText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
  },
});
