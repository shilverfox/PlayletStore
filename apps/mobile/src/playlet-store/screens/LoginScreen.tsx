import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { usePlayletStore } from '../state/playletStore';
import { playletTokens } from '../theme/tokens';

export type LoginScreenProps = {
  onClose: () => void;
  onLoginSuccess: () => void;
};

export function LoginScreen({ onClose, onLoginSuccess }: LoginScreenProps) {
  const { login, pendingIntent } = usePlayletStore();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const performLogin = async (userVal: string, passVal: string) => {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      await login(userVal.trim(), passVal);
      onLoginSuccess();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : '登录失败，请检查账号密码',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View testID="login-screen" style={styles.container}>
      <View style={styles.topBar}>
        <Pressable
          testID="login-close-btn"
          style={styles.closeBtn}
          onPress={onClose}
        >
          <Text style={styles.closeBtnText}>← 返回</Text>
        </Pressable>
        <Text style={styles.topTitle}>账号登录</Text>
        <View style={styles.closeBtn} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {pendingIntent ? (
          <View testID="login-pending-intent-banner" style={styles.intentBanner}>
            <Text style={styles.intentBannerText}>
              登录后自动为您
              {pendingIntent.action === 'favorite' ? '追剧' : '解锁 VIP 剧集'}
              {pendingIntent.playletTitle
                ? `《${pendingIntent.playletTitle}》`
                : ''}
            </Text>
          </View>
        ) : null}

        <View style={styles.brandHeader}>
          <Text style={styles.displayTitle}>欢迎来到 PlayletStore</Text>
          <Text style={styles.subtitle}>
            登录后同步追剧列表、观看进度与 VIP 专属权益
          </Text>
        </View>

        <View style={styles.formCard}>
          <Text style={styles.label}>用户名</Text>
          <TextInput
            testID="login-username-input"
            value={username}
            onChangeText={setUsername}
            placeholder="请输入 alice 或 bob"
            placeholderTextColor={playletTokens.color.textTertiary}
            autoCapitalize="none"
            style={styles.input}
          />

          <Text style={styles.label}>密码</Text>
          <View style={styles.passwordRow}>
            <TextInput
              testID="login-password-input"
              value={password}
              onChangeText={setPassword}
              placeholder="请输入密码（默认 playlet123）"
              placeholderTextColor={playletTokens.color.textTertiary}
              secureTextEntry={!showPassword}
              style={styles.passwordInput}
            />
            <Pressable
              testID="login-toggle-password"
              style={styles.togglePassBtn}
              onPress={() => setShowPassword((v) => !v)}
            >
              <Text style={styles.togglePassText}>
                {showPassword ? '隐藏' : '显示'}
              </Text>
            </Pressable>
          </View>

          {errorMessage ? (
            <View testID="login-error-box" style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <Pressable
            testID="login-submit-btn"
            disabled={submitting}
            style={styles.submitBtn}
            onPress={() => performLogin(username, password)}
          >
            <Text style={styles.submitBtnText}>
              {submitting ? '登录中…' : '登录'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.quickBox}>
          <Text style={styles.quickTitle}>
            测试账号一键登录（密码 playlet123）
          </Text>
          <Pressable
            testID="quick-login-alice"
            disabled={submitting}
            style={styles.quickAliceBtn}
            onPress={() => performLogin('alice', 'playlet123')}
          >
            <Text style={styles.quickAliceText}>
              👑 快捷登录 Alice (VIP 会员)
            </Text>
          </Pressable>
          <Pressable
            testID="quick-login-bob"
            disabled={submitting}
            style={styles.quickBobBtn}
            onPress={() => performLogin('bob', 'playlet123')}
          >
            <Text style={styles.quickBobText}>快捷登录 Bob (普通会员)</Text>
          </Pressable>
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 52,
    paddingHorizontal: playletTokens.spacing.md,
    backgroundColor: playletTokens.color.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: playletTokens.color.borderHairline,
  },
  closeBtn: {
    minWidth: 64,
    minHeight: playletTokens.touchTargetMin,
    justifyContent: 'center',
  },
  closeBtnText: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textPrimary,
  },
  topTitle: {
    ...playletTokens.typography.h2,
    color: playletTokens.color.textPrimary,
  },
  content: {
    padding: playletTokens.spacing.lg,
  },
  intentBanner: {
    backgroundColor: playletTokens.color.warningSoft,
    borderRadius: playletTokens.radius.md,
    padding: playletTokens.spacing.md,
    marginBottom: playletTokens.spacing.lg,
    borderWidth: 1,
    borderColor: playletTokens.color.warning,
  },
  intentBannerText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textPrimary,
  },
  brandHeader: {
    marginBottom: playletTokens.spacing.xl,
  },
  displayTitle: {
    ...playletTokens.typography.display,
    color: playletTokens.color.textPrimary,
  },
  subtitle: {
    ...playletTokens.typography.body,
    color: playletTokens.color.textSecondary,
    marginTop: 6,
  },
  formCard: {
    backgroundColor: playletTokens.color.bgSurface,
    borderRadius: playletTokens.radius.lg,
    padding: playletTokens.spacing.lg,
    borderWidth: 1,
    borderColor: playletTokens.color.borderHairline,
  },
  label: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
    marginBottom: 6,
    marginTop: playletTokens.spacing.sm,
  },
  input: {
    height: 48,
    borderRadius: playletTokens.radius.md,
    backgroundColor: playletTokens.color.bgSubtle,
    paddingHorizontal: playletTokens.spacing.md,
    ...playletTokens.typography.body,
    color: playletTokens.color.textPrimary,
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    borderRadius: playletTokens.radius.md,
    backgroundColor: playletTokens.color.bgSubtle,
    paddingHorizontal: playletTokens.spacing.md,
  },
  passwordInput: {
    flex: 1,
    ...playletTokens.typography.body,
    color: playletTokens.color.textPrimary,
  },
  togglePassBtn: {
    paddingHorizontal: playletTokens.spacing.sm,
    paddingVertical: 6,
  },
  togglePassText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.info,
  },
  errorBox: {
    backgroundColor: playletTokens.color.dangerSoft,
    borderRadius: playletTokens.radius.sm,
    padding: playletTokens.spacing.sm,
    marginTop: playletTokens.spacing.md,
  },
  errorText: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.danger,
  },
  submitBtn: {
    height: 48,
    borderRadius: playletTokens.radius.pill,
    backgroundColor: playletTokens.color.brandPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: playletTokens.spacing.lg,
  },
  submitBtnText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textInverse,
  },
  quickBox: {
    marginTop: playletTokens.spacing.xl,
    padding: playletTokens.spacing.lg,
    borderRadius: playletTokens.radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: playletTokens.color.borderHairline,
    backgroundColor: playletTokens.color.bgSurface,
    gap: playletTokens.spacing.sm,
  },
  quickTitle: {
    ...playletTokens.typography.caption,
    color: playletTokens.color.textSecondary,
    marginBottom: 4,
  },
  quickAliceBtn: {
    height: 46,
    borderRadius: playletTokens.radius.md,
    backgroundColor: playletTokens.color.vipDarkBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickAliceText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.vipGoldBright,
  },
  quickBobBtn: {
    height: 46,
    borderRadius: playletTokens.radius.md,
    backgroundColor: playletTokens.color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickBobText: {
    ...playletTokens.typography.h3,
    color: playletTokens.color.textPrimary,
  },
});
