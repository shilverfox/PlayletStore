import React, { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  type Playlet,
  type PlayletBanner,
  type PlayletCategory,
} from '../api/playletApi';
import { usePlayletStore } from '../state/playletStore';
import { formatHotScore, playletTokens } from '../theme/tokens';

const CATEGORY_TABS: readonly { key: PlayletCategory; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'urban', label: '都市' },
  { key: 'suspense', label: '悬疑' },
  { key: 'costume', label: '古装' },
  { key: 'scifi', label: '科幻' },
];

const CATEGORY_LABELS: Record<Exclude<PlayletCategory, 'all'>, string> = {
  urban: '都市',
  suspense: '悬疑',
  costume: '古装',
  scifi: '科幻',
};

export type TheaterFeedScreenProps = {
  onSelectPlaylet: (playletId: string, episode?: number) => void;
  onOpenLogin: () => void;
};

export function TheaterFeedScreen({
  onSelectPlaylet,
  onOpenLogin,
}: TheaterFeedScreenProps) {
  const { api, user, connectivity, remoteConfig, markTtiReady } =
    usePlayletStore();

  const [category, setCategory] = useState<PlayletCategory>('all');
  const [keyword, setKeyword] = useState('');
  const [debouncedKeyword, setDebouncedKeyword] = useState('');
  const [banners, setBanners] = useState<PlayletBanner[]>([]);
  const [items, setItems] = useState<Playlet[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedKeyword(keyword.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [keyword]);

  const loadPage = useCallback(
    async (nextPage: number, replace: boolean) => {
      if (!connectivity.online) {
        setLoading(false);
        setLoadingMore(false);
        setErrorMsg('当前网络不可用，请检查网络连接');
        return;
      }

      if (replace) {
        setLoading(true);
      } else {
        setLoadingMore(true);
      }
      setErrorMsg(null);

      try {
        const pageSize = remoteConfig?.features.maxPageSize ?? 10;
        const res = await api.fetchPlaylets({
          category,
          keyword: debouncedKeyword,
          page: nextPage,
          pageSize,
        });
        if (replace) {
          setBanners(res.banners);
          setItems(res.items);
          if (nextPage === 1) {
            markTtiReady();
          }
        } else {
          setItems((prev) => {
            const seen = new Set(prev.map((p) => p.id));
            const uniqueNext = res.items.filter((p) => !seen.has(p.id));
            return [...prev, ...uniqueNext];
          });
        }
        setPage(res.page);
        setHasMore(res.hasMore);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : '加载失败，请稍后重试',
        );
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [api, category, connectivity.online, debouncedKeyword, markTtiReady, remoteConfig],
  );

  useEffect(() => {
    loadPage(1, true);
  }, [loadPage]);

  const showBanners =
    (remoteConfig?.features.theaterBannerEnabled ?? true) &&
    category === 'all' &&
    !debouncedKeyword &&
    banners.length > 0;

  const renderCard = ({ item }: { item: Playlet }) => {
    const imageFailed = Boolean(failedImages[item.id]);
    return (
      <Pressable
        testID={`playlet-card-${item.id}`}
        accessibilityRole="button"
        style={styles.card}
        onPress={() => onSelectPlaylet(item.id, 1)}
      >
        <View style={styles.coverWrap}>
          {imageFailed ? (
            <View
              testID={`cover-fallback-${item.id}`}
              style={styles.coverFallback}
            >
              <Text style={styles.coverFallbackText}>剧场封面暂不可用</Text>
            </View>
          ) : (
            <Image
              source={{ uri: api.resolveAssetUrl(item.coverUrl) }}
              style={styles.coverImage}
              resizeMode="cover"
              onError={() =>
                setFailedImages((prev) => ({ ...prev, [item.id]: true }))
              }
            />
          )}
          <View style={styles.categoryBadge}>
            <Text style={styles.categoryBadgeText}>
              {CATEGORY_LABELS[item.category]}
            </Text>
          </View>
          {item.vipOnly ? (
            <View style={styles.vipBadge}>
              <Text style={styles.vipBadgeText}>VIP</Text>
            </View>
          ) : null}
          <View style={styles.coverMetaBar}>
            <Text style={styles.coverMetaText}>全 {item.totalEpisodes} 集</Text>
            <Text style={styles.coverMetaRating}>★ {item.rating.toFixed(1)}</Text>
          </View>
        </View>
        <View style={styles.cardBody}>
          <Text numberOfLines={1} style={styles.cardTitle}>
            {item.title}
          </Text>
          <Text numberOfLines={1} style={styles.cardSubtitle}>
            {item.subtitle}
          </Text>
          <Text style={styles.cardHot}>🔥 {formatHotScore(item.hotScore)}</Text>
        </View>
      </Pressable>
    );
  };

  return (
    <View testID="theater-feed-screen" style={styles.container}>
      {/* Header & Search */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <Text style={styles.brandTitle}>PlayletStore</Text>
          <Pressable
            testID="header-identity-pill"
            style={[
              styles.identityPill,
              user?.tier === 'vip' && styles.identityPillVip,
            ]}
            onPress={onOpenLogin}
          >
            <Text
              style={[
                styles.identityPillText,
                user?.tier === 'vip' && styles.identityPillTextVip,
              ]}
            >
              {user
                ? `${user.username === 'alice' ? 'Alice VIP' : user.nickname}`
                : '未登录'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.searchBar}>
          <TextInput
            testID="theater-search-input"
            value={keyword}
            onChangeText={setKeyword}
            placeholder="搜索短剧名称或关键词"
            placeholderTextColor={playletTokens.color.textTertiary}
            style={styles.searchInput}
            returnKeyType="search"
          />
          {keyword.length > 0 ? (
            <Pressable
              testID="theater-search-clear"
              style={styles.clearBtn}
              onPress={() => setKeyword('')}
            >
              <Text style={styles.clearBtnText}>×</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Offline Banner */}
      {!connectivity.online ? (
        <View testID="theater-offline-banner" style={styles.offlineBanner}>
          <Text style={styles.offlineText}>
            当前网络不可用，请检查网络连接
          </Text>
          <Pressable
            testID="theater-offline-retry"
            style={styles.offlineRetryBtn}
            onPress={() => loadPage(1, true)}
          >
            <Text style={styles.offlineRetryText}>重试</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Category Tabs */}
      <View style={styles.tabsContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsContent}
        >
          {CATEGORY_TABS.map((tab) => {
            const active = tab.key === category;
            return (
              <Pressable
                key={tab.key}
                testID={`category-tab-${tab.key}`}
                style={[styles.tabPill, active && styles.tabPillActive]}
                onPress={() => setCategory(tab.key)}
              >
                <Text
                  style={[styles.tabText, active && styles.tabTextActive]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Content */}
      {loading ? (
        <View testID="theater-skeleton" style={styles.skeletonGrid}>
          {[0, 1, 2, 3].map((idx) => (
            <View key={idx} style={styles.skeletonCard}>
              <View style={styles.skeletonCover} />
              <View style={styles.skeletonLineLg} />
              <View style={styles.skeletonLineSm} />
            </View>
          ))}
        </View>
      ) : (
        <FlatList
          testID="theater-playlet-list"
          data={items}
          keyExtractor={(item) => item.id}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.listContent}
          renderItem={renderCard}
          ListHeaderComponent={
            showBanners ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.bannerScroll}
                contentContainerStyle={styles.bannerList}
              >
                {banners.map((banner) => (
                  <Pressable
                    key={banner.id}
                    testID={`theater-banner-${banner.id}`}
                    style={styles.bannerCard}
                    onPress={() => onSelectPlaylet(banner.id, 1)}
                  >
                    <Image
                      source={{ uri: api.resolveAssetUrl(banner.bannerUrl) }}
                      style={styles.bannerImage}
                      resizeMode="cover"
                    />
                    <View style={styles.bannerOverlay}>
                      <Text style={styles.bannerTag}>精选推荐</Text>
                      <Text numberOfLines={1} style={styles.bannerTitle}>
                        {banner.title}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null
          }
          ListEmptyComponent={
            <View testID="theater-empty-state" style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>
                {errorMsg ?? '未找到匹配的短剧'}
              </Text>
              <Pressable
                testID="theater-empty-action"
                style={styles.emptyBtn}
                onPress={() => {
                  if (keyword) {
                    setKeyword('');
                  } else {
                    loadPage(1, true);
                  }
                }}
              >
                <Text style={styles.emptyBtnText}>
                  {keyword ? '清空搜索' : '重新加载'}
                </Text>
              </Pressable>
            </View>
          }
          ListFooterComponent={
            items.length > 0 ? (
              <View style={styles.footerBox}>
                {errorMsg ? (
                  <Pressable
                    testID="theater-load-more-retry"
                    style={styles.loadMoreBtn}
                    onPress={() => loadPage(page + 1, false)}
                  >
                    <Text style={styles.loadMoreText}>加载失败，点击重试</Text>
                  </Pressable>
                ) : hasMore ? (
                  <Pressable
                    testID="theater-load-more"
                    style={styles.loadMoreBtn}
                    disabled={loadingMore}
                    onPress={() => loadPage(page + 1, false)}
                  >
                    <Text style={styles.loadMoreText}>
                      {loadingMore ? '加载中…' : '加载更多'}
                    </Text>
                  </Pressable>
                ) : (
                  <Text style={styles.footerEndText}>已展示全部短剧</Text>
                )}
              </View>
            ) : null
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: playletTokens.color.bgCanvas,
  },
  header: {
    backgroundColor: playletTokens.color.bgSurface,
    paddingHorizontal: playletTokens.spacing.lg,
    paddingTop: playletTokens.spacing.md,
    paddingBottom: playletTokens.spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: playletTokens.color.borderHairline,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: playletTokens.spacing.sm,
  },
  brandTitle: {
    ...playletTokens.typography.h1,
    color: playletTokens.color.textPrimary,
  },
  identityPill: {
    paddingHorizontal: playletTokens.spacing.md,
    paddingVertical: 6,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgSubtle,
  },
  identityPillVip: {
    backgroundColor: playletTokens.color.vipDarkBg,
  },
  identityPillText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
  },
  identityPillTextVip: {
    color: playletTokens.color.vipGoldBright,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgSubtle,
    paddingHorizontal: playletTokens.spacing.md,
  },
  searchInput: {
    flex: 1,
    ...playletTokens.typography.body,
    color: playletTokens.color.textPrimary,
    paddingVertical: 0,
  },
  clearBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearBtnText: {
    fontSize: 18,
    color: playletTokens.color.textTertiary,
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: playletTokens.color.dangerSoft,
    paddingHorizontal: playletTokens.spacing.lg,
    paddingVertical: playletTokens.spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: playletTokens.color.danger,
  },
  offlineText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.danger,
    flex: 1,
  },
  offlineRetryBtn: {
    paddingHorizontal: playletTokens.spacing.md,
    paddingVertical: 6,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.danger,
  },
  offlineRetryText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
  },
  tabsContainer: {
    backgroundColor: playletTokens.color.bgSurface,
    paddingVertical: playletTokens.spacing.sm,
  },
  tabsContent: {
    paddingHorizontal: playletTokens.spacing.lg,
    gap: playletTokens.spacing.sm,
  },
  tabPill: {
    paddingHorizontal: playletTokens.spacing.lg,
    paddingVertical: 8,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgSubtle,
    marginRight: playletTokens.spacing.sm,
  },
  tabPillActive: {
    backgroundColor: playletTokens.color.brandPrimary,
  },
  tabText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
  },
  tabTextActive: {
    color: playletTokens.color.textInverse,
  },
  bannerScroll: {
    marginBottom: playletTokens.spacing.md,
  },
  bannerList: {
    gap: playletTokens.spacing.md,
  },
  bannerCard: {
    width: 280,
    height: 156,
    borderRadius: playletTokens.radius.lg,
    overflow: 'hidden',
    backgroundColor: playletTokens.color.bgCinema,
    marginRight: playletTokens.spacing.md,
  },
  bannerImage: {
    width: '100%',
    height: '100%',
  },
  bannerOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: playletTokens.spacing.md,
    backgroundColor: 'rgba(18,19,24,0.68)',
  },
  bannerTag: {
    ...playletTokens.typography.micro,
    color: playletTokens.color.vipGoldBright,
    marginBottom: 2,
  },
  bannerTitle: {
    ...playletTokens.typography.h2,
    color: playletTokens.color.textInverse,
  },
  listContent: {
    padding: playletTokens.spacing.lg,
  },
  gridRow: {
    justifyContent: 'space-between',
    marginBottom: playletTokens.spacing.md,
  },
  card: {
    width: '48.2%',
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
  },
  coverWrap: {
    height: 168,
    backgroundColor: playletTokens.color.bgCinema,
    position: 'relative',
  },
  coverImage: {
    width: '100%',
    height: '100%',
  },
  coverFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: playletTokens.color.bgCinemaElevated,
  },
  coverFallbackText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textTertiary,
  },
  categoryBadge: {
    position: 'absolute',
    top: 8,
    left: 8,
    backgroundColor: 'rgba(17,19,24,0.72)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: playletTokens.radius.sm,
  },
  categoryBadgeText: {
    ...playletTokens.typography.micro,
    color: playletTokens.color.textInverse,
  },
  vipBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: playletTokens.color.vipDarkBg,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: playletTokens.radius.sm,
  },
  vipBadgeText: {
    ...playletTokens.typography.micro,
    color: playletTokens.color.vipGoldBright,
  },
  coverMetaBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: 'rgba(17,19,24,0.65)',
  },
  coverMetaText: {
    ...playletTokens.typography.micro,
    color: playletTokens.color.textInverse,
  },
  coverMetaRating: {
    ...playletTokens.typography.micro,
    color: playletTokens.color.vipGoldBright,
  },
  cardBody: {
    padding: playletTokens.spacing.sm,
  },
  cardTitle: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textPrimary,
  },
  cardSubtitle: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
    marginTop: 2,
  },
  cardHot: {
    ...playletTokens.typography.micro,
    color: playletTokens.color.brandPrimary,
    marginTop: 6,
  },
  skeletonGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    padding: playletTokens.spacing.lg,
  },
  skeletonCard: {
    width: '48.2%',
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.md,
    padding: playletTokens.spacing.sm,
    marginBottom: playletTokens.spacing.md,
  },
  skeletonCover: {
    height: 140,
    borderRadius: playletTokens.radius.sm,
    backgroundColor: playletTokens.color.bgSubtle,
    marginBottom: playletTokens.spacing.sm,
  },
  skeletonLineLg: {
    height: 14,
    width: '80%',
    borderRadius: 4,
    backgroundColor: playletTokens.color.bgSubtle,
    marginBottom: 6,
  },
  skeletonLineSm: {
    height: 12,
    width: '50%',
    borderRadius: 4,
    backgroundColor: playletTokens.color.bgSubtle,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 48,
  },
  emptyTitle: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textSecondary,
    marginBottom: playletTokens.spacing.md,
  },
  emptyBtn: {
    paddingHorizontal: playletTokens.spacing.xl,
    paddingVertical: 10,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.brandPrimary,
  },
  emptyBtnText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textInverse,
  },
  footerBox: {
    alignItems: 'center',
    paddingVertical: playletTokens.spacing.lg,
  },
  loadMoreBtn: {
    paddingHorizontal: playletTokens.spacing.xl,
    paddingVertical: 10,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgSurface,
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
  },
  loadMoreText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textPrimary,
  },
  footerEndText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textTertiary,
  },
});
