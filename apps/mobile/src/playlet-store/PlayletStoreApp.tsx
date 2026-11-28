import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaContainer } from '@foundation/ui';
import {
  ControlledWebView,
  type WebViewSecurityPolicy,
} from '@foundation/webview';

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
  | { kind: 'webview'; url: string; title: string }
  | {
      kind: 'login';
      returnToDetail?: { playletId: string; episode: number };
    };

const PLAYLET_WEBVIEW_POLICY: WebViewSecurityPolicy = {
  allowedHosts: ['127.0.0.1', 'localhost'],
  authTrustedHosts: ['127.0.0.1', 'localhost'],
  allowLoopbackHttp: true,
  allowedBridgeMethods: [
    'getAppInfo',
    'openDeepLink',
    'requestPermission',
    'getAuthHeader',
    'closeWebView',
    'trackEvent',
  ],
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
  initialConsentGranted?: boolean;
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
    getSessionLiteSnapshot,
    getVideoAuthToken,
    privacyConsentGranted,
    grantPrivacyConsent,
    revokePrivacyConsent,
    toastMessage,
    showToast,
  } = usePlayletStore();

  const sessionSnapshot = getSessionLiteSnapshot();
  const webViewAuthHeader = useMemo(() => {
    const token = getVideoAuthToken();
    return token ? `Bearer ${token}` : null;
  }, [getVideoAuthToken, sessionSnapshot.epoch, sessionSnapshot.status]);

  const webViewHandlers = useMemo(
    () => ({
      getAppInfo: async () => ({
        appName: 'PlayletStore',
        version: '2.0.0',
        platform: Platform.OS,
        accountId: sessionSnapshot.accountId,
        sessionEpoch: sessionSnapshot.epoch,
      }),
      trackEvent: async (params: Record<string, unknown>) => {
        showToast(`H5 埋点已收到: ${String(params.event ?? 'custom')}`);
        return { accepted: true };
      },
    }),
    [sessionSnapshot.accountId, sessionSnapshot.epoch, showToast],
  );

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
    <SafeAreaContainer
      testID="playlet-store-root"
      edges={['top', 'bottom']}
      backgroundColor={playletTokens.color.bgSurface}
    >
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
        ) : overlay.kind === 'webview' ? (
          <View testID="playlet-webview-screen" style={styles.webviewContainer}>
            <View style={styles.webviewHeader}>
              <Pressable
                testID="webview-back-btn"
                style={styles.webviewBackBtn}
                onPress={() => setOverlay({ kind: 'none' })}
              >
                <Text style={styles.webviewBackText}>← 返回</Text>
              </Pressable>
              <Text style={styles.webviewTitle} numberOfLines={1}>
                {overlay.title}
              </Text>
              <View style={styles.webviewBackBtn} />
            </View>
            <ControlledWebView
              testID="playlet-controlled-webview"
              url={overlay.url}
              policy={PLAYLET_WEBVIEW_POLICY}
              authHeader={webViewAuthHeader}
              sessionEpoch={sessionSnapshot.epoch}
              handlers={webViewHandlers}
              onDeepLink={(uri) =>
                handleDeepLinkUri(uri, `h5:${Date.now()}:${uri}`)
              }
              onClose={() => setOverlay({ kind: 'none' })}
              style={styles.webviewBody}
            />
          </View>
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
          <SettingsDiagnosticsScreen
            onOpenH5Activity={() =>
              setOverlay({
                kind: 'webview',
                url: 'http://127.0.0.1:18080/h5/vip-activity',
                title: 'H5 活动会场（JSBridge）',
              })
            }
            onOpenDeepLink={(uri) =>
              handleDeepLinkUri(uri, `push:${Date.now()}:${uri}`)
            }
          />
        )}
      </View>

      {!privacyConsentGranted ? (
        <View testID="privacy-consent-modal" style={styles.consentBackdrop}>
          <View style={styles.consentCard}>
            <Text style={styles.consentTitle}>隐私保护协议与合规授权</Text>
            <Text style={styles.consentBody}>
              欢迎使用 PlayletStore。在您点击「同意并继续」前，我们严格遵循工信部隐私合规要求，不会初始化个推推送
              SDK，也不会采集任何分析埋点事件。
            </Text>
            <View style={styles.consentBtnRow}>
              <Pressable
                testID="privacy-consent-decline-btn"
                style={styles.consentDeclineBtn}
                onPress={() => {
                  void revokePrivacyConsent();
                  showToast('暂未授权：埋点与个推推送保持禁用');
                }}
              >
                <Text style={styles.consentDeclineText}>暂不同意</Text>
              </Pressable>
              <Pressable
                testID="privacy-consent-accept-btn"
                style={styles.consentAcceptBtn}
                onPress={() => {
                  void grantPrivacyConsent();
                }}
              >
                <Text style={styles.consentAcceptText}>同意并继续</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}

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
    </SafeAreaContainer>
  );
}

export function PlayletStoreApp({
  apiClient,
  scopedStorage,
  campaignLoader,
  initialDeepLink,
  initialTab,
  initialOnline,
  initialConsentGranted,
}: PlayletStoreAppProps = {}) {
  return (
    <PlayletStoreProvider
      apiClient={apiClient}
      scopedStorage={scopedStorage}
      campaignLoader={campaignLoader}
      initialOnline={initialOnline}
      initialConsentGranted={initialConsentGranted}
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
  body: {
    flex: 1,
    backgroundColor: playletTokens.color.bgCanvas,
  },
  tabBar: {
    height: playletTokens.tabBarHeight,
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
  webviewContainer: {
    flex: 1,
    backgroundColor: playletTokens.color.bgSurface,
  },
  webviewHeader: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: playletTokens.color.borderHairline,
    backgroundColor: playletTokens.color.bgSurface,
  },
  webviewBackBtn: {
    minWidth: 64,
    paddingVertical: 8,
  },
  webviewBackText: {
    ...playletTokens.typography.body,
    color: playletTokens.color.brandPrimary,
    fontWeight: '600',
  },
  webviewTitle: {
    ...playletTokens.typography.body,
    fontWeight: '700',
    color: playletTokens.color.textPrimary,
    flex: 1,
    textAlign: 'center',
  },
  webviewBody: {
    flex: 1,
  },
  consentBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: playletTokens.color.overlayScrim,
    alignItems: 'center',
    justifyContent: 'center',
    padding: playletTokens.spacing.xl,
  },
  consentCard: {
    width: '100%',
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.xl,
    padding: playletTokens.spacing.xl,
    gap: playletTokens.spacing.md,
  },
  consentTitle: {
    ...playletTokens.typography.h1,
    color: playletTokens.color.textPrimary,
  },
  consentBody: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textSecondary,
  },
  consentBtnRow: {
    flexDirection: 'row',
    gap: playletTokens.spacing.sm,
    marginTop: 4,
  },
  consentDeclineBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgSubtle,
    alignItems: 'center',
  },
  consentDeclineText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textSecondary,
  },
  consentAcceptBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.brandPrimary,
    alignItems: 'center',
  },
  consentAcceptText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textInverse,
  },
});
