import React, { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { type Episode, type Playlet } from '../api/playletApi';
import { usePlayletStore } from '../state/playletStore';
import { formatDuration, playletTokens } from '../theme/tokens';

export type PlayletDetailScreenProps = {
  playletId: string;
  initialEpisode?: number;
  onBack: () => void;
  onRequireLogin: () => void;
  onOpenVipCampaign: () => void;
};

export function PlayletDetailScreen({
  playletId,
  initialEpisode = 1,
  onBack,
  onRequireLogin,
  onOpenVipCampaign,
}: PlayletDetailScreenProps) {
  const {
    api,
    user,
    favoriteIds,
    toggleFavorite,
    saveWatchProgress,
    getWatchProgress,
    setPendingIntent,
    showToast,
  } = usePlayletStore();

  const [playlet, setPlaylet] = useState<Playlet | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [currentEpisode, setCurrentEpisode] = useState<number>(initialEpisode);
  const [positionSec, setPositionSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [descExpanded, setDescExpanded] = useState<boolean>(false);
  const [favoriteBusy, setFavoriteBusy] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);

  const isFavorited = favoriteIds.has(playletId);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setNotFound(false);

    api
      .fetchPlayletDetail(playletId)
      .then((res) => {
        if (!active) return;
        setPlaylet(res.playlet);
        setEpisodes(res.episodes);

        const saved = getWatchProgress(playletId);
        if (initialEpisode > 1) {
          const clamped =
            initialEpisode <= res.episodes.length ? initialEpisode : 1;
          setCurrentEpisode(clamped);
          setPositionSec(
            saved && saved.episodeNumber === clamped ? saved.positionSec : 0,
          );
        } else if (saved) {
          setCurrentEpisode(saved.episodeNumber);
          setPositionSec(saved.positionSec);
        } else {
          setCurrentEpisode(1);
          setPositionSec(0);
        }
      })
      .catch(() => {
        if (!active) return;
        setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [api, getWatchProgress, initialEpisode, playletId]);

  const activeEpisodeObj =
    episodes.find((ep) => ep.episodeNumber === currentEpisode) ?? episodes[0];

  const isVipLockedForAnonymous = Boolean(activeEpisodeObj?.isVip && !user);
  const isVipLockedForStandard = Boolean(
    activeEpisodeObj?.isVip && user && user.tier !== 'vip',
  );
  const canPlay = !isVipLockedForAnonymous && !isVipLockedForStandard;

  useEffect(() => {
    if (!isPlaying || !canPlay || !activeEpisodeObj) return;
    const timer = setInterval(() => {
      setPositionSec((prev) => {
        const next = Math.min(activeEpisodeObj.durationSec, prev + 1);
        if (next >= activeEpisodeObj.durationSec) {
          setIsPlaying(false);
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [activeEpisodeObj, canPlay, isPlaying]);

  const persistProgress = useCallback(
    (epNum: number, sec: number) => {
      if (user) {
        saveWatchProgress(playletId, epNum, sec);
      }
    },
    [playletId, saveWatchProgress, user],
  );

  const handleTogglePlay = () => {
    if (!canPlay) return;
    if (isPlaying) {
      setIsPlaying(false);
      persistProgress(currentEpisode, positionSec);
    } else {
      setIsPlaying(true);
    }
  };

  const handleSeekForward15 = () => {
    if (!canPlay || !activeEpisodeObj) return;
    const nextSec = Math.min(activeEpisodeObj.durationSec, positionSec + 15);
    setPositionSec(nextSec);
    persistProgress(currentEpisode, nextSec);
  };

  const handleSelectEpisode = (ep: Episode) => {
    if (isPlaying) {
      setIsPlaying(false);
    }
    persistProgress(currentEpisode, positionSec);
    setCurrentEpisode(ep.episodeNumber);
    const saved = getWatchProgress(playletId);
    setPositionSec(
      saved && saved.episodeNumber === ep.episodeNumber ? saved.positionSec : 0,
    );
  };

  const handleFavoritePress = async () => {
    if (!user) {
      setPendingIntent({
        redirectRoute: 'PlayletDetail',
        playletId,
        episode: currentEpisode,
        action: 'favorite',
        playletTitle: playlet?.title,
      });
      onRequireLogin();
      return;
    }
    setFavoriteBusy(true);
    try {
      const nextFav = await toggleFavorite(playletId);
      showToast(nextFav ? '已加入我的追剧' : '已取消追剧');
    } catch {
      showToast('网络异常，收藏失败');
    } finally {
      setFavoriteBusy(false);
    }
  };

  const handleCopyDeepLink = () => {
    const link = `playletstore://playlet/${playletId}?episode=${currentEpisode}`;
    setCopiedLink(link);
    showToast(`已复制 DeepLink：${link}`);
  };

  const savedProgress = getWatchProgress(playletId);

  if (loading) {
    return (
      <View testID="playlet-detail-loading" style={styles.centerBox}>
        <Text style={styles.loadingText}>正在加载剧集详情…</Text>
      </View>
    );
  }

  if (notFound || !playlet) {
    return (
      <View testID="playlet-detail-not-found" style={styles.centerBox}>
        <Text style={styles.notFoundTitle}>该剧集已下架或不存在</Text>
        <Pressable
          testID="playlet-detail-back-home"
          style={styles.primaryBtn}
          onPress={onBack}
        >
          <Text style={styles.primaryBtnText}>返回剧场首页</Text>
        </Pressable>
      </View>
    );
  }

  const durationSec = activeEpisodeObj?.durationSec ?? 90;
  const progressPercent = Math.min(100, (positionSec / durationSec) * 100);

  return (
    <View testID="playlet-detail-screen" style={styles.container}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <Pressable
          testID="detail-back-btn"
          style={styles.topBarBtn}
          onPress={() => {
            persistProgress(currentEpisode, positionSec);
            onBack();
          }}
        >
          <Text style={styles.topBarBtnText}>← 返回</Text>
        </Pressable>
        <Text numberOfLines={1} style={styles.topBarTitle}>
          {playlet.title}
        </Text>
        <Pressable
          testID="detail-copy-deeplink-btn"
          style={styles.topBarBtn}
          onPress={handleCopyDeepLink}
        >
          <Text style={styles.topBarBtnText}>复制链接</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* 16:9 Mock Player */}
        <View testID="mock-player-container" style={styles.playerBox}>
          <Text style={styles.episodeOverlayTitle}>
            {activeEpisodeObj?.title ?? `第 ${currentEpisode} 集`}
          </Text>

          {isVipLockedForAnonymous ? (
            <View testID="vip-lock-anonymous" style={styles.lockOverlay}>
              <Text style={styles.lockTitle}>🔒 登录查看 VIP 专属剧集</Text>
              <Pressable
                testID="vip-lock-login-btn"
                style={styles.primaryBtn}
                onPress={() => {
                  setPendingIntent({
                    redirectRoute: 'PlayletDetail',
                    playletId,
                    episode: currentEpisode,
                    action: 'watch_vip',
                    playletTitle: playlet.title,
                  });
                  onRequireLogin();
                }}
              >
                <Text style={styles.primaryBtnText}>立即登录</Text>
              </Pressable>
            </View>
          ) : isVipLockedForStandard ? (
            <View testID="vip-lock-standard" style={styles.lockOverlay}>
              <Text style={styles.lockTitle}>
                👑 VIP 专享剧集，升级会员解锁全 20 集
              </Text>
              <Pressable
                testID="vip-lock-upgrade-btn"
                style={styles.vipBtn}
                onPress={onOpenVipCampaign}
              >
                <Text style={styles.vipBtnText}>前往 VIP 会场</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.playerControlsCenter}>
              <Pressable
                testID="player-play-pause-btn"
                style={styles.playCircleBtn}
                onPress={handleTogglePlay}
              >
                <Text style={styles.playCircleText}>
                  {isPlaying ? '暂停' : '播放'}
                </Text>
              </Pressable>
              <Pressable
                testID="player-seek-15s-btn"
                style={styles.seekBtn}
                onPress={handleSeekForward15}
              >
                <Text style={styles.seekBtnText}>+15s</Text>
              </Pressable>
            </View>
          )}

          {/* Progress Bar */}
          <View style={styles.progressBarWrap}>
            <View style={styles.progressTrack}>
              <View
                style={[styles.progressFill, { width: `${progressPercent}%` }]}
              />
            </View>
            <Text testID="player-time-text" style={styles.timeText}>
              {formatDuration(positionSec)} / {formatDuration(durationSec)}
            </Text>
          </View>
        </View>

        {copiedLink ? (
          <View testID="copied-deeplink-box" style={styles.copiedBox}>
            <Text style={styles.copiedText}>{copiedLink}</Text>
          </View>
        ) : null}

        {/* Info & Actions */}
        <View style={styles.infoCard}>
          <View style={styles.titleRow}>
            <Text style={styles.playletTitle}>{playlet.title}</Text>
            <Text style={styles.ratingText}>★ {playlet.rating.toFixed(1)}</Text>
          </View>
          <Text style={styles.metaText}>
            已完结 · 全 {playlet.totalEpisodes} 集 · 前 {playlet.freeEpisodes}{' '}
            集免费
          </Text>
          <Text
            numberOfLines={descExpanded ? undefined : 2}
            style={styles.description}
          >
            {playlet.description}
          </Text>
          <Pressable onPress={() => setDescExpanded((v) => !v)}>
            <Text style={styles.expandText}>
              {descExpanded ? '收起简介' : '展开简介'}
            </Text>
          </Pressable>

          <View style={styles.actionRow}>
            <Pressable
              testID="detail-favorite-btn"
              disabled={favoriteBusy}
              style={[
                styles.favoriteBtn,
                isFavorited && styles.favoriteBtnActive,
              ]}
              onPress={handleFavoritePress}
            >
              <Text
                style={[
                  styles.favoriteBtnText,
                  isFavorited && styles.favoriteBtnTextActive,
                ]}
              >
                {isFavorited ? '✓ 已追剧' : '+ 追剧 / 收藏'}
              </Text>
            </Pressable>
            <Pressable
              testID="detail-share-btn"
              style={styles.shareBtn}
              onPress={handleCopyDeepLink}
            >
              <Text style={styles.shareBtnText}>分享 DeepLink</Text>
            </Pressable>
          </View>
        </View>

        {/* Episode Grid (1-20) */}
        <View style={styles.episodesCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>选集列表（1–20 集）</Text>
            {savedProgress ? (
              <Text testID="saved-progress-badge" style={styles.savedProgressText}>
                上次看到 第 {savedProgress.episodeNumber} 集{' '}
                {formatDuration(savedProgress.positionSec)}
              </Text>
            ) : null}
          </View>

          <View style={styles.episodeGrid}>
            {episodes.map((ep) => {
              const selected = ep.episodeNumber === currentEpisode;
              const isSavedEp =
                savedProgress?.episodeNumber === ep.episodeNumber;
              return (
                <Pressable
                  key={ep.episodeNumber}
                  testID={`episode-cell-${ep.episodeNumber}`}
                  style={[
                    styles.episodeCell,
                    selected && styles.episodeCellSelected,
                  ]}
                  onPress={() => handleSelectEpisode(ep)}
                >
                  <Text
                    style={[
                      styles.episodeNum,
                      selected && styles.episodeNumSelected,
                    ]}
                  >
                    {ep.episodeNumber}
                  </Text>
                  {ep.isVip ? (
                    <Text style={styles.epVipTag}>VIP</Text>
                  ) : (
                    <Text style={styles.epFreeTag}>免费</Text>
                  )}
                  {isSavedEp ? (
                    <Text style={styles.epSavedTime}>
                      {formatDuration(savedProgress.positionSec)}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: playletTokens.color.bgCanvas,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: playletTokens.spacing.xl,
    backgroundColor: playletTokens.color.bgCanvas,
  },
  loadingText: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textSecondary,
  },
  notFoundTitle: {
    ...playletTokens.typography.h2,
    color: playletTokens.color.textPrimary,
    marginBottom: playletTokens.spacing.lg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: playletTokens.color.bgCinema,
    paddingHorizontal: playletTokens.spacing.md,
    height: 52,
  },
  topBarBtn: {
    minWidth: 64,
    minHeight: playletTokens.touchTargetMin,
    justifyContent: 'center',
  },
  topBarBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
  },
  topBarTitle: {
    flex: 1,
    textAlign: 'center',
    ...playletTokens.typography.h3,
    color: playletTokens.color.textInverse,
  },
  scrollContent: {
    paddingBottom: playletTokens.spacing.xxl,
  },
  playerBox: {
    width: '100%',
    aspectRatio: playletTokens.playerAspectRatio,
    backgroundColor: playletTokens.color.bgCinema,
    justifyContent: 'space-between',
    padding: playletTokens.spacing.md,
  },
  episodeOverlayTitle: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
  },
  lockOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: playletTokens.spacing.md,
  },
  lockTitle: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.vipGoldBright,
    textAlign: 'center',
  },
  playerControlsCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: playletTokens.spacing.lg,
  },
  playCircleBtn: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: playletTokens.color.brandPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playCircleText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
  },
  seekBtn: {
    paddingHorizontal: playletTokens.spacing.md,
    paddingVertical: 10,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgCinemaElevated,
  },
  seekBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
  },
  progressBarWrap: {
    gap: 4,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: playletTokens.color.brandPrimary,
  },
  timeText: {
    ...playletTokens.typography.mono,
    color: playletTokens.color.textInverse,
    textAlign: 'right',
  },
  copiedBox: {
    backgroundColor: playletTokens.color.infoSoft,
    paddingHorizontal: playletTokens.spacing.lg,
    paddingVertical: playletTokens.spacing.sm,
  },
  copiedText: {
    ...playletTokens.typography.mono,
    color: playletTokens.color.info,
  },
  infoCard: {
    backgroundColor: playletTokens.color.bgSurface,
    padding: playletTokens.spacing.lg,
    marginTop: playletTokens.spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  playletTitle: {
    ...playletTokens.typography.h1,
    color: playletTokens.color.textPrimary,
    flex: 1,
  },
  ratingText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.vipGold,
  },
  metaText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textTertiary,
    marginTop: 4,
  },
  description: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textSecondary,
    marginTop: playletTokens.spacing.sm,
  },
  expandText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.info,
    marginTop: 4,
  },
  actionRow: {
    flexDirection: 'row',
    gap: playletTokens.spacing.md,
    marginTop: playletTokens.spacing.lg,
  },
  favoriteBtn: {
    flex: 1,
    height: 44,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.brandPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  favoriteBtnActive: {
    backgroundColor: playletTokens.color.brandPrimarySoft,
    borderWidth: 1,
    borderColor: playletTokens.color.brandPrimary,
  },
  favoriteBtnText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textInverse,
  },
  favoriteBtnTextActive: {
    color: playletTokens.color.brandPrimary,
  },
  shareBtn: {
    flex: 1,
    height: 44,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareBtnText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textPrimary,
  },
  episodesCard: {
    backgroundColor: playletTokens.color.bgSurface,
    padding: playletTokens.spacing.lg,
    marginTop: playletTokens.spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: playletTokens.spacing.md,
  },
  sectionTitle: {
    ...playletTokens.typography.h2,
    color: playletTokens.color.textPrimary,
  },
  savedProgressText: {
    ...playletTokens.typography.micro,
    color: playletTokens.color.brandPrimary,
  },
  episodeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: playletTokens.spacing.sm,
  },
  episodeCell: {
    width: '18%',
    minHeight: 52,
    borderRadius: playletTokens.radius.md,
    backgroundColor: playletTokens.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  episodeCellSelected: {
    borderWidth: 2,
    borderColor: playletTokens.color.brandPrimary,
    backgroundColor: playletTokens.color.brandPrimarySoft,
  },
  episodeNum: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textPrimary,
  },
  episodeNumSelected: {
    color: playletTokens.color.brandPrimary,
  },
  epVipTag: {
    ...playletTokens.typography.micro,
    color: playletTokens.color.vipGold,
  },
  epFreeTag: {
    ...playletTokens.typography.micro,
    color: playletTokens.color.success,
  },
  epSavedTime: {
    fontSize: 9,
    color: playletTokens.color.brandPrimary,
  },
  primaryBtn: {
    paddingHorizontal: playletTokens.spacing.xl,
    paddingVertical: 10,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.brandPrimary,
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
});
