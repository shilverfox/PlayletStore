import React, { useCallback, useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  type CampaignLoadResult,
  usePlayletStore,
} from '../state/playletStore';
import { playletTokens } from '../theme/tokens';

export type VipCampaignScreenProps = {
  onSelectPlaylet: (playletId: string) => void;
  onOpenLogin: () => void;
  onBackHome: () => void;
};

export function VipCampaignScreen({
  onSelectPlaylet,
  onOpenLogin,
  onBackHome,
}: VipCampaignScreenProps) {
  const {
    api,
    user,
    connectivity,
    campaignLoader,
    recordDiagnosticEvent,
    showToast,
  } = usePlayletStore();

  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<CampaignLoadResult | null>(null);

  const loadRemoteModule = useCallback(async () => {
    setLoading(true);
    if (!connectivity.online) {
      setResult({
        status: 'offline',
        message: '当前处于离线状态，无法拉取远程活动模块',
      });
      setLoading(false);
      return;
    }

    const res = await campaignLoader.load(api, Platform.OS, '1.0.0');
    setResult(res);
    setLoading(false);

    if (res.status === 'blocked' || res.status === 'rolled_back') {
      recordDiagnosticEvent('ERROR', `VIP campaign verification failed: ${res.errorCode}`, {
        status: res.status,
        errorCode: res.errorCode,
      });
    } else if (res.status === 'loaded') {
      recordDiagnosticEvent('INFO', 'VIP campaign remote module verified & loaded', {
        version: res.release.manifest.version,
      });
    }
  }, [api, campaignLoader, connectivity.online, recordDiagnosticEvent]);

  useEffect(() => {
    loadRemoteModule();
  }, [loadRemoteModule]);

  const statusBadgeText =
    loading
      ? '校验中…'
      : result?.status === 'loaded'
        ? `验签通过 · v${result.release.manifest.version}`
        : result?.status === 'rolled_back'
          ? `已自动回滚 · v${result.release.manifest.version}`
          : result?.status === 'blocked'
            ? '安全拦截'
            : '离线降级';

  return (
    <View testID="vip-campaign-screen" style={styles.container}>
      {/* Host Shell Header */}
      <View style={styles.shellHeader}>
        <View>
          <Text style={styles.shellModuleName}>vip-campaign</Text>
          <Text testID="vip-campaign-status-badge" style={styles.shellStatus}>
            {statusBadgeText}
          </Text>
        </View>
        <Pressable
          testID="vip-campaign-reload-btn"
          style={styles.reloadPill}
          onPress={loadRemoteModule}
        >
          <Text style={styles.reloadPillText}>刷新模块</Text>
        </Pressable>
      </View>

      {loading ? (
        <View testID="vip-campaign-loading" style={styles.centerCard}>
          <Text style={styles.loadingTitle}>
            正在通过 Release Runtime 校验并加载远程模块…
          </Text>
        </View>
      ) : result?.status === 'offline' ? (
        <View testID="vip-campaign-offline" style={styles.centerCard}>
          <Text style={styles.fallbackTitle}>当前处于离线状态</Text>
          <Text style={styles.fallbackDesc}>{result.message}</Text>
          <Pressable
            testID="vip-campaign-offline-retry"
            style={styles.primaryBtn}
            onPress={loadRemoteModule}
          >
            <Text style={styles.primaryBtnText}>网络恢复后重试</Text>
          </Pressable>
        </View>
      ) : result?.status === 'blocked' ? (
        <View testID="vip-campaign-blocked" style={styles.centerCard}>
          <Text style={styles.blockedTitle}>安全校验未通过，已拦截远程模块</Text>
          <Text testID="vip-campaign-error-code" style={styles.monoCode}>
            {result.errorCode}
          </Text>
          <Text style={styles.fallbackDesc}>
            {result.message}（已上报 OTLP 诊断事件）
          </Text>
          <View style={styles.btnRow}>
            <Pressable
              testID="vip-campaign-blocked-retry"
              style={styles.primaryBtn}
              onPress={loadRemoteModule}
            >
              <Text style={styles.primaryBtnText}>重新加载</Text>
            </Pressable>
            <Pressable
              testID="vip-campaign-back-home"
              style={styles.secondaryBtn}
              onPress={onBackHome}
            >
              <Text style={styles.secondaryBtnText}>返回剧场首页</Text>
            </Pressable>
          </View>
        </View>
      ) : result &&
        (result.status === 'loaded' || result.status === 'rolled_back') ? (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          {result.status === 'rolled_back' ? (
            <View testID="vip-campaign-rollback-banner" style={styles.rollbackBanner}>
              <Text style={styles.rollbackText}>
                新版本 v{result.attemptedVersion} 校验异常（{result.errorCode}
                ），已自动回滚至稳定版本 v{result.release.manifest.version}
              </Text>
            </View>
          ) : null}

          <View testID="vip-campaign-hero" style={styles.heroCard}>
            <Text style={styles.heroBadge}>
              vip-campaign@{result.release.manifest.version}
            </Text>
            <Text style={styles.heroTitle}>
              {result.release.manifest.campaignTitle}
            </Text>
            <Text style={styles.heroCountdown}>
              距活动结束 02天 14:35:08 · SHA-256 已验签
            </Text>
          </View>

          <View style={styles.entitlementCard}>
            {user?.tier === 'vip' ? (
              <Text testID="vip-entitlement-vip" style={styles.entitlementVip}>
                👑 您已是尊贵 VIP，已解锁全部活动剧单
              </Text>
            ) : user ? (
              <View style={styles.entitlementRow}>
                <Text style={styles.entitlementText}>
                  普通会员可限时体验活动剧单
                </Text>
                <Pressable
                  testID="vip-claim-mock-btn"
                  style={styles.vipBtn}
                  onPress={() => showToast('已领取 Mock 活动体验权益')}
                >
                  <Text style={styles.vipBtnText}>立即体验</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.entitlementRow}>
                <Text style={styles.entitlementText}>
                  登录后领取 VIP 狂欢权益
                </Text>
                <Pressable
                  testID="vip-campaign-login-btn"
                  style={styles.primaryBtn}
                  onPress={onOpenLogin}
                >
                  <Text style={styles.primaryBtnText}>立即登录</Text>
                </Pressable>
              </View>
            )}
          </View>

          <Text style={styles.sectionTitle}>VIP 专属精选剧单</Text>
          {result.release.manifest.featuredPlayletIds.map((pid, idx) => (
            <Pressable
              key={pid}
              testID={`vip-featured-playlet-${pid}`}
              style={styles.featuredCard}
              onPress={() => onSelectPlaylet(pid)}
            >
              <View>
                <Text style={styles.featuredTitle}>
                  VIP 精选剧目 #{idx + 1} · {pid}
                </Text>
                <Text style={styles.featuredSub}>
                  点击通过宿主路由桥接直达 P2 剧集详情页
                </Text>
              </View>
              <Text style={styles.featuredArrow}>→</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: playletTokens.color.bgCanvas,
  },
  shellHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: playletTokens.color.bgCinema,
    paddingHorizontal: playletTokens.spacing.lg,
    paddingVertical: playletTokens.spacing.md,
  },
  shellModuleName: {
    ...playletTokens.typography.mono,
    color: playletTokens.color.vipGoldBright,
  },
  shellStatus: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
    marginTop: 2,
  },
  reloadPill: {
    paddingHorizontal: playletTokens.spacing.md,
    paddingVertical: 6,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgCinemaElevated,
  },
  reloadPillText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
  },
  centerCard: {
    margin: playletTokens.spacing.lg,
    padding: playletTokens.spacing.xl,
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.lg,
    alignItems: 'center',
    gap: playletTokens.spacing.md,
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
  },
  loadingTitle: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textSecondary,
    textAlign: 'center',
  },
  fallbackTitle: {
    ...playletTokens.typography.h2,
    color: playletTokens.color.textPrimary,
  },
  blockedTitle: {
    ...playletTokens.typography.h2,
    color: playletTokens.color.danger,
    textAlign: 'center',
  },
  monoCode: {
    ...playletTokens.typography.mono,
    color: playletTokens.color.danger,
    backgroundColor: playletTokens.color.dangerSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: playletTokens.radius.sm,
  },
  fallbackDesc: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textSecondary,
    textAlign: 'center',
  },
  btnRow: {
    flexDirection: 'row',
    gap: playletTokens.spacing.sm,
  },
  scrollContent: {
    padding: playletTokens.spacing.lg,
    gap: playletTokens.spacing.md,
  },
  rollbackBanner: {
    backgroundColor: playletTokens.color.warningSoft,
    borderRadius: playletTokens.radius.md,
    padding: playletTokens.spacing.md,
    borderWidth: 1,
    borderColor: playletTokens.color.warning,
  },
  rollbackText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textPrimary,
  },
  heroCard: {
    backgroundColor: playletTokens.color.vipDarkBg,
    borderRadius: playletTokens.radius.xl,
    padding: playletTokens.spacing.xl,
    borderWidth: 1,
    borderColor: playletTokens.color.vipGold,
  },
  heroBadge: {
    ...playletTokens.typography.mono,
    color: playletTokens.color.vipGoldBright,
    marginBottom: 6,
  },
  heroTitle: {
    ...playletTokens.typography.display,
    color: playletTokens.color.textInverse,
  },
  heroCountdown: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.vipGoldBright,
    marginTop: 8,
  },
  entitlementCard: {
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.lg,
    padding: playletTokens.spacing.lg,
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
  },
  entitlementVip: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.vipGold,
  },
  entitlementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: playletTokens.spacing.md,
  },
  entitlementText: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textPrimary,
    flex: 1,
  },
  sectionTitle: {
    ...playletTokens.typography.h2,
    color: playletTokens.color.textPrimary,
  },
  featuredCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.md,
    padding: playletTokens.spacing.lg,
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
  },
  featuredTitle: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textPrimary,
  },
  featuredSub: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
    marginTop: 2,
  },
  featuredArrow: {
    ...playletTokens.typography.h2,
    color: playletTokens.color.vipGold,
  },
  primaryBtn: {
    paddingHorizontal: playletTokens.spacing.lg,
    paddingVertical: 10,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.brandPrimary,
  },
  primaryBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
  },
  secondaryBtn: {
    paddingHorizontal: playletTokens.spacing.lg,
    paddingVertical: 10,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgSubtle,
  },
  secondaryBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textPrimary,
  },
  vipBtn: {
    paddingHorizontal: playletTokens.spacing.lg,
    paddingVertical: 10,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.vipGoldBright,
  },
  vipBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.vipDarkBg,
  },
});
