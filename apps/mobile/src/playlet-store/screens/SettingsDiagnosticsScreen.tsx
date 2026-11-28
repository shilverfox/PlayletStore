import React, { useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  type PermissionKind,
  usePlayletStore,
} from '../state/playletStore';
import { playletTokens } from '../theme/tokens';

export type SettingsDiagnosticsScreenProps = {
  onOpenH5Activity?: () => void;
  onOpenDeepLink?: (uri: string) => void;
};

export function SettingsDiagnosticsScreen({
  onOpenH5Activity,
  onOpenDeepLink,
}: SettingsDiagnosticsScreenProps = {}) {
  const {
    connectivity,
    setConnectivityOnline,
    permissions,
    requestPermission,
    openOsSettings,
    remoteConfig,
    refreshRemoteConfig,
    upgradePolicy,
    checkAppUpgrade,
    dismissUpgradeModal,
    getSessionLiteSnapshot,
    diagnosticLogs,
    lastOtlpReport,
    recordDiagnosticEvent,
    reportOtlpLogs,
    perfSummary,
    lastMetricsReportId,
    reportPerformanceMetrics,
    privacyConsentGranted,
    grantPrivacyConsent,
    revokePrivacyConsent,
    locale,
    setLocale,
    t,
    formatPrice,
    vipCtaVariant,
    pushStatus,
    simulateGeTuiPushClick,
    analyticsTrackedCount,
    ringLogCount,
    showToast,
  } = usePlayletStore();

  const [busyConfig, setBusyConfig] = useState(false);
  const [busyUpgrade, setBusyUpgrade] = useState(false);
  const [busyOtlp, setBusyOtlp] = useState(false);
  const [busyMetrics, setBusyMetrics] = useState(false);
  const [storeFeedback, setStoreFeedback] = useState<string | null>(null);

  const sessionSnapshot = getSessionLiteSnapshot();

  const handleRefreshConfig = async () => {
    if (!connectivity.online) {
      showToast('网络不可用，无法刷新远程配置');
      return;
    }
    setBusyConfig(true);
    try {
      const cfg = await refreshRemoteConfig();
      showToast(`远程配置已更新：${cfg.configVersion}`);
    } catch {
      showToast('远程配置拉取失败');
    } finally {
      setBusyConfig(false);
    }
  };

  const handleCheckUpgrade = async () => {
    if (!connectivity.online) {
      showToast('网络不可用，无法检查更新');
      return;
    }
    setBusyUpgrade(true);
    try {
      await checkAppUpgrade();
    } catch {
      showToast('检查版本更新失败');
    } finally {
      setBusyUpgrade(false);
    }
  };

  const handleReportOtlp = async () => {
    if (!connectivity.online) {
      showToast('当前离线，诊断日志已暂存本地队列');
      return;
    }
    setBusyOtlp(true);
    try {
      await reportOtlpLogs();
    } catch {
      showToast('OTLP 诊断日志上报失败');
    } finally {
      setBusyOtlp(false);
    }
  };

  const handleReportMetrics = async () => {
    if (!connectivity.online) {
      showToast('当前离线，性能指标将在恢复在线后上报');
      return;
    }
    setBusyMetrics(true);
    try {
      await reportPerformanceMetrics();
    } catch {
      showToast('OTLP 性能指标上报失败');
    } finally {
      setBusyMetrics(false);
    }
  };

  const handleTriggerTestError = () => {
    recordDiagnosticEvent('ERROR', 'Simulated JS exception for OTLP verification', {
      source: 'SettingsDiagnosticsScreen',
      synthetic: true,
    });
    showToast('已捕获测试 JS 异常并写入 OTLP 队列');
  };

  const renderPermissionRow = (
    kind: PermissionKind,
    title: string,
    subtitle: string,
  ) => {
    const status = permissions[kind];
    const isBlocked = status === 'blocked';
    return (
      <View key={kind} style={styles.permRow}>
        <View style={styles.permInfo}>
          <Text style={styles.permTitle}>{title}</Text>
          <Text style={styles.permSub}>{subtitle}</Text>
        </View>
        <Text
          testID={`permission-status-${kind}`}
          style={[
            styles.permStatus,
            status === 'granted'
              ? styles.statusGranted
              : status === 'blocked'
                ? styles.statusBlocked
                : styles.statusDenied,
          ]}
        >
          {status}
        </Text>
        <Pressable
          testID={`permission-action-${kind}`}
          style={styles.smallBtn}
          onPress={() =>
            isBlocked ? openOsSettings(kind) : requestPermission(kind)
          }
        >
          <Text style={styles.smallBtnText}>
            {isBlocked ? '前往系统设置' : '申请权限'}
          </Text>
        </Pressable>
      </View>
    );
  };

  const showUpgradeModal =
    upgradePolicy !== null && upgradePolicy.latestVersion !== '1.0.0';

  return (
    <ScrollView
      testID="settings-diagnostics-screen"
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      {/* 1. Permissions */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>系统权限管理</Text>
        {renderPermissionRow('camera', '相机权限', '用于扫码直达短剧')}
        {renderPermissionRow('photos', '相册权限', '用于保存高清海报')}
      </View>

      {/* 2. Remote Config & App Upgrade */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>远程配置与版本升级</Text>
        <Text testID="config-version-text" style={styles.monoLine}>
          configVersion: {remoteConfig?.configVersion ?? '未拉取'}
        </Text>
        <Text style={styles.captionLine}>
          theaterBannerEnabled:{' '}
          {String(remoteConfig?.features.theaterBannerEnabled ?? true)} ·
          vipCampaignEnabled:{' '}
          {String(remoteConfig?.features.vipCampaignEnabled ?? true)}
        </Text>
        <View style={styles.btnRow}>
          <Pressable
            testID="settings-refresh-config-btn"
            disabled={busyConfig}
            style={styles.secondaryBtn}
            onPress={handleRefreshConfig}
          >
            <Text style={styles.secondaryBtnText}>
              {busyConfig ? '拉取中…' : '刷新远程配置'}
            </Text>
          </Pressable>
          <Pressable
            testID="settings-check-upgrade-btn"
            disabled={busyUpgrade}
            style={styles.secondaryBtn}
            onPress={handleCheckUpgrade}
          >
            <Text style={styles.secondaryBtnText}>
              {busyUpgrade ? '检查中…' : '检查版本更新'}
            </Text>
          </Pressable>
        </View>
        {storeFeedback ? (
          <Text testID="upgrade-store-feedback" style={styles.successText}>
            {storeFeedback}
          </Text>
        ) : null}
      </View>

      {/* 3. Live Connectivity */}
      <View testID="settings-connectivity-card" style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>实时网络状态</Text>
          <Pressable
            testID="settings-toggle-offline-btn"
            style={styles.smallBtn}
            onPress={() => setConnectivityOnline(!connectivity.online)}
          >
            <Text style={styles.smallBtnText}>
              {connectivity.online ? '模拟断网' : '恢复在线'}
            </Text>
          </Pressable>
        </View>
        <Text
          testID="connectivity-status-text"
          style={[
            styles.monoLine,
            connectivity.online ? styles.statusGranted : styles.statusBlocked,
          ]}
        >
          {connectivity.online ? '● 在线' : '● 离线'} · {connectivity.type}
        </Text>
        <Text style={styles.captionLine}>
          最近变更：{connectivity.updatedAt}
        </Text>
      </View>

      {/* 4. Runtime & Sanitized Session Lite Snapshot */}
      <View testID="settings-session-snapshot-card" style={styles.card}>
        <Text style={styles.cardTitle}>运行时与 Session Lite 脱敏快照</Text>
        <Text style={styles.monoLine}>
          Platform: {Platform.OS} · Version: 1.0.0 (100) · Env: Mock
        </Text>
        <View testID="session-lite-snapshot-box" style={styles.snapshotBox}>
          <Text style={styles.monoLine}>status: {sessionSnapshot.status}</Text>
          <Text style={styles.monoLine}>
            accountId: {sessionSnapshot.accountId}
          </Text>
          <Text style={styles.monoLine}>
            generation (Epoch): #{sessionSnapshot.epoch}
          </Text>
          <Text style={styles.monoLine}>
            hasAccessToken: {String(sessionSnapshot.hasAccessToken)}
          </Text>
          <Text style={styles.privacyNotice}>🔒 零明文 Token 露出</Text>
        </View>
      </View>

      {/* 4b. Commercial Foundation Live Capabilities Panel (Phase 4) */}
      <View testID="settings-commercial-capabilities-card" style={styles.card}>
        <Text style={styles.cardTitle}>{t('commercial.panelTitle')}</Text>

        {/* Privacy Consent Gate */}
        <View style={styles.rowBetween}>
          <Text testID="privacy-consent-status" style={styles.monoLine}>
            {privacyConsentGranted
              ? t('commercial.privacyGranted')
              : t('commercial.privacyRevoked')}
          </Text>
          <Pressable
            testID="toggle-privacy-consent-btn"
            style={styles.smallBtn}
            onPress={() => {
              if (privacyConsentGranted) {
                void revokePrivacyConsent();
              } else {
                void grantPrivacyConsent();
              }
            }}
          >
            <Text style={styles.smallBtnText}>
              {privacyConsentGranted ? '撤回隐私授权' : '授予隐私授权'}
            </Text>
          </Pressable>
        </View>

        {/* GeTui Push Channel Status + Simulate Click */}
        <View style={styles.snapshotBox}>
          <Text testID="push-channel-status" style={styles.monoLine}>
            channel: {pushStatus.channel} · initialized:{' '}
            {String(pushStatus.initialized)} · bound:{' '}
            {pushStatus.boundUserId ?? 'anonymous'}
          </Text>
          <Text style={styles.captionLine}>
            cid: {pushStatus.cid ?? 'uninitialized'}
          </Text>
          <Pressable
            testID="simulate-getui-push-btn"
            style={styles.secondaryBtn}
            onPress={() => {
              const res = simulateGeTuiPushClick(
                'playletstore://playlet/pl-1001?episode=4',
              );
              if (res.routed && res.deepLinkUri) {
                onOpenDeepLink?.(res.deepLinkUri);
                showToast('个推推送直达：pl-1001 第 4 集');
              } else {
                showToast(`个推推送未触发：${res.reason ?? 'DISABLED'}`);
              }
            }}
          >
            <Text style={styles.secondaryBtnText}>
              模拟个推推送直达第 4 集
            </Text>
          </Pressable>
        </View>

        {/* i18n Locale & Currency */}
        <View style={styles.rowBetween}>
          <View style={styles.permInfo}>
            <Text testID="i18n-sample-title" style={styles.permTitle}>
              {t('commercial.sampleTitle')}
            </Text>
            <Text testID="i18n-formatted-price" style={styles.monoLine}>
              {locale} · {formatPrice(1990)}
            </Text>
          </View>
          <Pressable
            testID="toggle-locale-btn"
            style={styles.smallBtn}
            onPress={() => setLocale(locale === 'zh-CN' ? 'en-US' : 'zh-CN')}
          >
            <Text style={styles.smallBtnText}>
              {locale === 'zh-CN' ? '切换 en-US' : '切换 zh-CN'}
            </Text>
          </Pressable>
        </View>

        {/* A/B Experiment Bucket + Analytics & Ring Logger Counters */}
        <View style={styles.snapshotBox}>
          <Text testID="ab-experiment-variant" style={styles.monoLine}>
            vip_cta_style: {vipCtaVariant.variantKey} (bucket #
            {vipCtaVariant.bucket}, {vipCtaVariant.source})
          </Text>
          <View style={styles.rowBetween}>
            <Text style={styles.captionLine}>埋点事件数 (Analytics)</Text>
            <Text testID="analytics-event-count" style={styles.monoLine}>
              {analyticsTrackedCount}
            </Text>
          </View>
          <View style={styles.rowBetween}>
            <Text style={styles.captionLine}>环形加密日志 (RingLogger)</Text>
            <Text testID="ring-log-count" style={styles.monoLine}>
              {ringLogCount}
            </Text>
          </View>
        </View>
      </View>

      {/* 4c. Controlled WebView JSBridge */}
      {onOpenH5Activity ? (
        <View testID="settings-webview-card" style={styles.card}>
          <Text style={styles.cardTitle}>受控 WebView & JSBridge 实测</Text>
          <Text style={styles.captionLine}>
            域名白名单 + 独立鉴权围栏 + 双向 Promise 桥接（getAppInfo / getAuthHeader / openDeepLink / closeWebView）
          </Text>
          <View style={styles.btnRow}>
            <Pressable
              testID="open-h5-webview-btn"
              style={styles.primaryBtn}
              onPress={onOpenH5Activity}
            >
              <Text style={styles.primaryBtnText}>
                打开 H5 活动会场（JSBridge 实测）
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* 5. Performance Metrics Dashboard (OTLP Metrics) */}
      <View testID="settings-perf-dashboard" style={styles.card}>
        <Text style={styles.cardTitle}>性能指标看板（OTLP Metrics）</Text>
        <View style={styles.perfGrid}>
          <View style={styles.perfCell}>
            <Text style={styles.captionLine}>冷启动 TTI (ms)</Text>
            <Text testID="perf-metric-tti" style={styles.perfValue}>
              {perfSummary.ttiMs !== null ? `${perfSummary.ttiMs} ms` : '待采样'}
            </Text>
          </View>
          <View style={styles.perfCell}>
            <Text style={styles.captionLine}>视频 TTFF (ms)</Text>
            <Text testID="perf-metric-ttff" style={styles.perfValue}>
              {perfSummary.ttffMs !== null ? `${perfSummary.ttffMs} ms` : '待采样'}
            </Text>
          </View>
          <View style={styles.perfCell}>
            <Text style={styles.captionLine}>API P50 / P95 (ms)</Text>
            <Text testID="perf-metric-api-percentiles" style={styles.perfValue}>
              {perfSummary.apiP50Ms} / {perfSummary.apiP95Ms} ms
            </Text>
          </View>
          <View style={styles.perfCell}>
            <Text style={styles.captionLine}>采样次数</Text>
            <Text testID="perf-metric-samples" style={styles.perfValue}>
              {perfSummary.apiSampleCount}
            </Text>
          </View>
        </View>
        <View style={styles.btnRow}>
          <Pressable
            testID="report-otlp-metrics-btn"
            disabled={busyMetrics}
            style={styles.primaryBtn}
            onPress={handleReportMetrics}
          >
            <Text style={styles.primaryBtnText}>
              {busyMetrics ? '上报中…' : '上报 OTLP 性能指标'}
            </Text>
          </Pressable>
        </View>
        {lastMetricsReportId ? (
          <View testID="otlp-metrics-receipt" style={styles.receiptBox}>
            <Text style={styles.monoLine}>
              reportId: {lastMetricsReportId}
            </Text>
          </View>
        ) : null}
      </View>

      {/* 6. Observability & OTLP */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>
          可观测性诊断上报（待上报 {diagnosticLogs.length} 条）
        </Text>
        <View style={styles.btnRow}>
          <Pressable
            testID="settings-report-otlp-btn"
            disabled={busyOtlp}
            style={styles.primaryBtn}
            onPress={handleReportOtlp}
          >
            <Text style={styles.primaryBtnText}>
              {busyOtlp ? '上报中…' : '一键上报诊断日志 (OTLP)'}
            </Text>
          </Pressable>
          <Pressable
            testID="settings-trigger-error-btn"
            style={styles.secondaryBtn}
            onPress={handleTriggerTestError}
          >
            <Text style={styles.secondaryBtnText}>触发测试异常</Text>
          </Pressable>
        </View>
        {lastOtlpReport ? (
          <View testID="otlp-report-receipt" style={styles.receiptBox}>
            <Text style={styles.monoLine}>
              reportId: {lastOtlpReport.reportId}
            </Text>
            <Text style={styles.monoLine}>
              receivedCount: {lastOtlpReport.receivedCount}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Upgrade Modal (Optional vs Force) */}
      <Modal
        visible={showUpgradeModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!upgradePolicy?.forceUpgrade) {
            dismissUpgradeModal();
          }
        }}
      >
        <View testID="upgrade-policy-modal" style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {upgradePolicy?.forceUpgrade ? '强制版本升级' : '发现新版本'} v
              {upgradePolicy?.latestVersion}
            </Text>
            <Text style={styles.modalDesc}>{upgradePolicy?.releaseNotes}</Text>
            <View style={styles.btnRow}>
              {!upgradePolicy?.forceUpgrade ? (
                <Pressable
                  testID="upgrade-later-btn"
                  style={styles.secondaryBtn}
                  onPress={dismissUpgradeModal}
                >
                  <Text style={styles.secondaryBtnText}>稍后再说</Text>
                </Pressable>
              ) : null}
              <Pressable
                testID="upgrade-now-btn"
                style={styles.primaryBtn}
                onPress={() => {
                  setStoreFeedback(
                    `已触发应用商店跳转：${upgradePolicy?.storeUrl ?? ''}`,
                  );
                  if (!upgradePolicy?.forceUpgrade) {
                    dismissUpgradeModal();
                  }
                }}
              >
                <Text style={styles.primaryBtnText}>立即更新</Text>
              </Pressable>
            </View>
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
  content: {
    padding: playletTokens.spacing.lg,
    gap: playletTokens.spacing.md,
  },
  card: {
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.lg,
    padding: playletTokens.spacing.lg,
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
    gap: playletTokens.spacing.sm,
  },
  cardTitle: {
    ...playletTokens.typography.h2,
    color: playletTokens.color.textPrimary,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  permRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    gap: playletTokens.spacing.sm,
  },
  permInfo: {
    flex: 1,
  },
  permTitle: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textPrimary,
  },
  permSub: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
  },
  permStatus: {
    ...playletTokens.typography.mono,
  },
  statusGranted: {
    color: playletTokens.color.success,
  },
  statusDenied: {
    color: playletTokens.color.warning,
  },
  statusBlocked: {
    color: playletTokens.color.danger,
  },
  smallBtn: {
    paddingHorizontal: playletTokens.spacing.md,
    paddingVertical: 6,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgSubtle,
  },
  smallBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textPrimary,
  },
  monoLine: {
    ...playletTokens.typography.mono,
    color: playletTokens.color.textPrimary,
  },
  captionLine: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
  },
  btnRow: {
    flexDirection: 'row',
    gap: playletTokens.spacing.sm,
    marginTop: 4,
  },
  primaryBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: playletTokens.spacing.md,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.brandPrimary,
    alignItems: 'center',
  },
  primaryBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textInverse,
  },
  secondaryBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: playletTokens.spacing.md,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.bgSubtle,
    alignItems: 'center',
  },
  secondaryBtnText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textPrimary,
  },
  snapshotBox: {
    backgroundColor: playletTokens.color.bgSubtle,
    borderRadius: playletTokens.radius.md,
    padding: playletTokens.spacing.md,
    gap: 4,
  },
  perfGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: playletTokens.spacing.sm,
  },
  perfCell: {
    width: '48%',
    backgroundColor: playletTokens.color.bgSubtle,
    borderRadius: playletTokens.radius.md,
    padding: playletTokens.spacing.md,
    gap: 4,
  },
  perfValue: {
    ...playletTokens.typography.mono,
    fontWeight: '700',
    color: playletTokens.color.textPrimary,
  },
  privacyNotice: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.success,
    marginTop: 4,
  },
  receiptBox: {
    backgroundColor: playletTokens.color.successSoft,
    borderRadius: playletTokens.radius.md,
    padding: playletTokens.spacing.md,
    marginTop: 4,
  },
  successText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.success,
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
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.xl,
    padding: playletTokens.spacing.xl,
    gap: playletTokens.spacing.md,
  },
  modalTitle: {
    ...playletTokens.typography.h1,
    color: playletTokens.color.textPrimary,
  },
  modalDesc: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textSecondary,
  },
});
