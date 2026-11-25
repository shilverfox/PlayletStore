export const playletTokens = {
  color: {
    bgCanvas: '#F7F8FA',
    bgSurface: '#FFFFFF',
    bgSubtle: '#EEF0F4',
    bgCinema: '#121318',
    bgCinemaElevated: '#1E2028',
    textPrimary: '#111318',
    textSecondary: '#525866',
    textTertiary: '#8C93A3',
    textInverse: '#FFFFFF',
    brandPrimary: '#FF3B5C',
    brandPrimaryPressed: '#E02849',
    brandPrimarySoft: '#FFF0F3',
    vipGold: '#D99B26',
    vipGoldBright: '#F5C451',
    vipSurface: '#FFF8E6',
    vipDarkBg: '#1B1712',
    success: '#12B76A',
    successSoft: '#ECFDF3',
    warning: '#F79009',
    warningSoft: '#FFFAEB',
    danger: '#F04438',
    dangerSoft: '#FEF3F2',
    info: '#2E90FA',
    infoSoft: '#EFF8FF',
    borderHairline: '#E6E8EE',
    overlayScrim: 'rgba(17, 19, 24, 0.56)',
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    xxl: 24,
  },
  radius: {
    sm: 6,
    md: 10,
    lg: 14,
    xl: 18,
    pill: 9999,
  },
  typography: {
    display: { fontSize: 24, lineHeight: 32, fontWeight: '700' as const },
    h1: { fontSize: 20, lineHeight: 28, fontWeight: '700' as const },
    h2: { fontSize: 17, lineHeight: 24, fontWeight: '600' as const },
    h3: { fontSize: 15, lineHeight: 22, fontWeight: '600' as const },
    body: { fontSize: 14, lineHeight: 20, fontWeight: '400' as const },
    caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' as const },
    micro: { fontSize: 10, lineHeight: 14, fontWeight: '600' as const },
    mono: {
      fontSize: 12,
      lineHeight: 18,
      fontWeight: '500' as const,
      fontFamily: 'Menlo',
    },
  },
  touchTargetMin: 44,
  tabBarHeight: 58,
  playerAspectRatio: 16 / 9,
} as const;

export type PlayletTokens = typeof playletTokens;

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatHotScore(score: number): string {
  if (score >= 10000) {
    return `${(score / 10000).toFixed(1)}万`;
  }
  return String(score);
}
