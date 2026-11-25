import React, { useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { type PrivatePoster } from '../api/playletApi';
import { usePlayletStore } from '../state/playletStore';
import { formatDuration, playletTokens } from '../theme/tokens';

export type ProfileScreenProps = {
  onOpenLogin: () => void;
  onSelectPlaylet: (playletId: string) => void;
  onOpenVipCampaign: () => void;
};

export function ProfileScreen({
  onOpenLogin,
  onSelectPlaylet,
  onOpenVipCampaign,
}: ProfileScreenProps) {
  const {
    api,
    user,
    epoch,
    privateImageTokenEpoch,
    favorites,
    vipPosters,
    vipPostersLockedReason,
    getWatchProgress,
    getPrivateImageHeaders,
    toggleFavorite,
    switchAccount,
    simulate401Refresh,
    logout,
    showToast,
  } = usePlayletStore();

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [previewPoster, setPreviewPoster] = useState<PrivatePoster | null>(null);
  const [lastRefreshStatus, setLastRefreshStatus] = useState<string | null>(
    null,
  );

  const privateHeaders = getPrivateImageHeaders();

  if (!user) {
    return (
      <View testID="profile-guest-screen" style={styles.guestContainer}>
        <View style={styles.guestCard}>
          <View style={styles.guestAvatar}>
            <Text style={styles.guestAvatarText}>访客</Text>
          </View>
          <Text style={styles.guestTitle}>登录 PlayletStore</Text>
          <Text style={styles.guestSubtitle}>
            同步您的追剧列表、观看进度与 VIP 专属私密画廊
          </Text>
          <Pressable
            testID="profile-guest-login-btn"
            style={styles.primaryBtn}
            onPress={onOpenLogin}
          >
            <Text style={styles.primaryBtnText}>立即登录</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const targetSwitchUser = user.username === 'alice' ? 'bob' : 'alice';
  const isVip = user.tier === 'vip';

  const handleSwitchAccount = async () => {
    setBusyAction('switch');
    try {
      const nextUser = await switchAccount(targetSwitchUser, 'playlet123');
      setLastRefreshStatus(null);
      showToast(`已切换至 ${nextUser.nickname}（零串号隔离）`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '切号失败，已回落匿名态');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulate401 = async () => {
    setBusyAction('refresh');
    try {
      const result = await simulate401Refresh();
      setLastRefreshStatus(
        result.refreshed ? '401 静默刷新已验证通过' : '未触发刷新',
      );
    } catch (err) {
      setLastRefreshStatus(
        err instanceof Error ? err.message : '401 刷新测试失败',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleLogout = async () => {
    setBusyAction('logout');
    try {
      await logout('profile_logout');
      setLastRefreshStatus(null);
      showToast('已退出登录并清理私有缓存');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <ScrollView
      testID="profile-authenticated-screen"
      style={styles.container}
      contentContainerStyle={styles.scrollContent}
    >
      {/* Identity Card */}
      <View
        testID="profile-identity-card"
        style={[styles.identityCard, isVip && styles.identityCardVip]}
      >
        <View style={styles.identityHeader}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarText}>
              {user.username.slice(0, 1).toUpperCase()}
            </Text>
          </View>
          <View style={styles.identityInfo}>
            <Text style={[styles.nickname, isVip && styles.nicknameVip]}>
              {user.nickname}
            </Text>
            <Text
              testID="profile-user-id"
              style={[styles.userIdText, isVip && styles.userIdTextVip]}
            >
              ID: {user.userId} · Epoch #{epoch}
            </Text>
            {isVip && user.vipExpireAt ? (
              <Text style={styles.vipExpireText}>
                VIP 会员 · 有效期至 {user.vipExpireAt.slice(0, 10)}
              </Text>
            ) : (
              <Text style={styles.standardBadge}>普通会员</Text>
            )}
          </View>
        </View>
      </View>

      {/* Account Controls */}
      <View style={styles.controlsRow}>
        <Pressable
          testID="profile-switch-account-btn"
          disabled={busyAction !== null}
          style={styles.controlBtn}
          onPress={handleSwitchAccount}
        >
          <Text style={styles.controlBtnText}>
            切换至 {targetSwitchUser === 'bob' ? 'Bob' : 'Alice'}
          </Text>
        </Pressable>

        <Pressable
          testID="profile-simulate-401-btn"
          disabled={busyAction !== null}
          style={styles.controlBtn}
          onPress={handleSimulate401}
        >
          <Text style={styles.controlBtnText}>模拟 401 刷新</Text>
        </Pressable>

        <Pressable
          testID="profile-logout-btn"
          disabled={busyAction !== null}
          style={[styles.controlBtn, styles.logoutBtn]}
          onPress={handleLogout}
        >
          <Text style={styles.logoutBtnText}>退出登录</Text>
        </Pressable>
      </View>

      {lastRefreshStatus ? (
        <View testID="profile-refresh-status" style={styles.refreshBanner}>
          <Text style={styles.refreshBannerText}>{lastRefreshStatus}</Text>
        </View>
      ) : null}

      {/* My Favorites */}
      <View testID="profile-favorites-section" style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>
          我的追剧列表（{favorites.length}）
        </Text>
        {favorites.length === 0 ? (
          <Text testID="profile-favorites-empty" style={styles.emptyText}>
            还没有追剧，去剧场逛逛
          </Text>
        ) : (
          favorites.map((fav) => {
            const progress = getWatchProgress(fav.playletId);
            return (
              <View
                key={`${user.userId}-${fav.playletId}`}
                testID={`profile-favorite-item-${fav.playletId}`}
                style={styles.favoriteRow}
              >
                <Pressable
                  style={styles.favoriteInfo}
                  onPress={() => onSelectPlaylet(fav.playletId)}
                >
                  <Text style={styles.favoriteTitle}>{fav.playlet.title}</Text>
                  <Text style={styles.favoriteMeta}>
                    {progress
                      ? `上次看到 第 ${progress.episodeNumber} 集 ${formatDuration(progress.positionSec)}`
                      : `全 ${fav.playlet.totalEpisodes} 集`}
                  </Text>
                </Pressable>
                <Pressable
                  testID={`profile-unfavorite-${fav.playletId}`}
                  style={styles.unfavBtn}
                  onPress={() => toggleFavorite(fav.playletId)}
                >
                  <Text style={styles.unfavBtnText}>取消追剧</Text>
                </Pressable>
              </View>
            );
          })
        )}
      </View>

      {/* VIP Private Poster Gallery */}
      <View testID="profile-vip-gallery-section" style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>VIP 专属私密封面画廊</Text>
        {isVip && vipPosters.length > 0 ? (
          <View testID="vip-posters-grid" style={styles.posterGrid}>
            {vipPosters.map((poster) => (
              <Pressable
                key={`${user.userId}-${privateImageTokenEpoch}-${poster.id}`}
                testID={`vip-poster-${poster.id}`}
                style={styles.posterCard}
                onPress={() => setPreviewPoster(poster)}
              >
                <Image
                  source={{
                    uri: api.resolveAssetUrl(poster.imageUrl),
                    headers: privateHeaders ?? undefined,
                  }}
                  style={styles.posterImage}
                  resizeMode="cover"
                />
                <Text numberOfLines={1} style={styles.posterTitle}>
                  {poster.title}
                </Text>
                <Text style={styles.posterTag}>受控私有图 · 已鉴权</Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <View testID="vip-posters-locked" style={styles.lockedBox}>
            <Text style={styles.lockedTitle}>🔒 仅限 VIP 查看</Text>
            <Text style={styles.lockedDesc}>
              {vipPostersLockedReason ??
                '当前账号为普通会员，升级 VIP 即可解锁 4 张幕后典藏高清海报'}
            </Text>
            <Pressable
              testID="vip-posters-upgrade-btn"
              style={styles.vipBtn}
              onPress={onOpenVipCampaign}
            >
              <Text style={styles.vipBtnText}>前往 VIP 会场</Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* Fullscreen Poster Preview Modal */}
      <Modal
        visible={previewPoster !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewPoster(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            {previewPoster ? (
              <>
                <Image
                  source={{
                    uri: api.resolveAssetUrl(previewPoster.imageUrl),
                    headers: privateHeaders ?? undefined,
                  }}
                  style={styles.modalImage}
                  resizeMode="contain"
                />
                <Text style={styles.modalTitle}>{previewPoster.title}</Text>
              </>
            ) : null}
            <Pressable
              style={styles.primaryBtn}
              onPress={() => setPreviewPoster(null)}
            >
              <Text style={styles.primaryBtnText}>关闭预览</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: playletTokens.color.bgCanvas,
  },
  scrollContent: {
    padding: playletTokens.spacing.lg,
    gap: playletTokens.spacing.md,
  },
  guestContainer: {
    flex: 1,
    backgroundColor: playletTokens.color.bgCanvas,
    alignItems: 'center',
    justifyContent: 'center',
    padding: playletTokens.spacing.xl,
  },
  guestCard: {
    width: '100%',
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.xl,
    padding: playletTokens.spacing.xxl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
  },
  guestAvatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: playletTokens.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: playletTokens.spacing.md,
  },
  guestAvatarText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textTertiary,
  },
  guestTitle: {
    ...playletTokens.typography.h1,
    color: playletTokens.color.textPrimary,
  },
  guestSubtitle: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textSecondary,
    textAlign: 'center',
    marginTop: 8,
    marginBottom: playletTokens.spacing.xl,
  },
  identityCard: {
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.lg,
    padding: playletTokens.spacing.lg,
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
  },
  identityCardVip: {
    backgroundColor: playletTokens.color.vipDarkBg,
    borderColor: playletTokens.color.vipGold,
  },
  identityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: playletTokens.spacing.md,
  },
  avatarCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: playletTokens.color.brandPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    ...playletTokens.typography.h1,
    color: playletTokens.color.textInverse,
  },
  identityInfo: {
    flex: 1,
  },
  nickname: {
    ...playletTokens.typography.h1,
    color: playletTokens.color.textPrimary,
  },
  nicknameVip: {
    color: playletTokens.color.vipGoldBright,
  },
  userIdText: {
    ...playletTokens.typography.mono,
    color: playletTokens.color.textSecondary,
    marginTop: 2,
  },
  userIdTextVip: {
    color: playletTokens.color.textTertiary,
  },
  vipExpireText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.vipGoldBright,
    marginTop: 4,
  },
  standardBadge: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
    marginTop: 4,
  },
  controlsRow: {
    flexDirection: 'row',
    gap: playletTokens.spacing.sm,
  },
  controlBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: playletTokens.radius.md,
    backgroundColor: playletTokens.color.bgSurface,
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  controlBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textPrimary,
  },
  logoutBtn: {
    borderColor: playletTokens.color.danger,
    backgroundColor: playletTokens.color.dangerSoft,
  },
  logoutBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.danger,
  },
  refreshBanner: {
    backgroundColor: playletTokens.color.successSoft,
    borderRadius: playletTokens.radius.md,
    padding: playletTokens.spacing.sm,
  },
  refreshBannerText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.success,
  },
  sectionCard: {
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.lg,
    padding: playletTokens.spacing.lg,
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
  },
  sectionTitle: {
    ...playletTokens.typography.h2,
    color: playletTokens.color.textPrimary,
    marginBottom: playletTokens.spacing.md,
  },
  emptyText: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textTertiary,
  },
  favoriteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: playletTokens.spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: playletTokens.color.borderHairline,
  },
  favoriteInfo: {
    flex: 1,
  },
  favoriteTitle: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textPrimary,
  },
  favoriteMeta: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
    marginTop: 2,
  },
  unfavBtn: {
    paddingHorizontal: playletTokens.spacing.md,
    paddingVertical: 6,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgSubtle,
  },
  unfavBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
  },
  posterGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: playletTokens.spacing.sm,
  },
  posterCard: {
    width: '48%',
    backgroundColor: playletTokens.color.bgCinema,
    borderRadius: playletTokens.radius.md,
    overflow: 'hidden',
    paddingBottom: playletTokens.spacing.sm,
  },
  posterImage: {
    width: '100%',
    height: 110,
  },
  posterTitle: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
    paddingHorizontal: 8,
    marginTop: 6,
  },
  posterTag: {
    ...playletTokens.typography.micro,
    color: playletTokens.color.vipGoldBright,
    paddingHorizontal: 8,
    marginTop: 2,
  },
  lockedBox: {
    backgroundColor: playletTokens.color.vipDarkBg,
    borderRadius: playletTokens.radius.md,
    padding: playletTokens.spacing.lg,
    alignItems: 'center',
    gap: playletTokens.spacing.sm,
  },
  lockedTitle: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.vipGoldBright,
  },
  lockedDesc: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
    textAlign: 'center',
  },
  primaryBtn: {
    paddingHorizontal: playletTokens.spacing.xl,
    paddingVertical: 12,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.brandPrimary,
    alignItems: 'center',
  },
  primaryBtnText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textInverse,
  },
  vipBtn: {
    paddingHorizontal: playletTokens.spacing.xl,
    paddingVertical: 10,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.vipGoldBright,
  },
  vipBtnText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.vipDarkBg,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: playletTokens.color.overlayScrim,
    alignItems: 'center',
    justifyContent: 'center',
    padding: playletTokens.spacing.xl,
  },
  modalCard: {
    width: '100%',
    backgroundColor: playletTokens.color.bgCinema,
    borderRadius: playletTokens.radius.lg,
    padding: playletTokens.spacing.lg,
    alignItems: 'center',
    gap: playletTokens.spacing.md,
  },
  modalImage: {
    width: '100%',
    height: 220,
  },
  modalTitle: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textInverse,
  },
});
