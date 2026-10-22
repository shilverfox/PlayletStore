import type {
  UIDirection,
  UIMessages,
} from '../../../../packages/foundation-ui/src/theme';
import type { UIShowcase } from '../../../../packages/foundation-ui/src/UIShowcase';

import { useTranslation } from 'react-i18next';

export type FoundationUIStrings = {
  direction: UIDirection;
  labels: NonNullable<Parameters<typeof UIShowcase>[0]['labels']>;
  locale: string;
  messages: UIMessages;
  screen: Record<
    | 'appSnapshot'
    | 'back'
    | 'blocked'
    | 'dateLabel'
    | 'direction'
    | 'formatUnsupported'
    | 'numberLabel'
    | 'open'
    | 'rtlRestart'
    | 'theme'
    | 'titleCaption',
    string
  >;
};

/** Controlled bridge to the existing i18next owner. No new instance, language
 * persistence, time-zone guess or global native RTL mutation. */
export function useFoundationUIStrings(): FoundationUIStrings {
  const { i18n, t } = useTranslation('foundation_ui');
  const locale = i18n.resolvedLanguage ?? i18n.language;
  return {
    direction: i18n.dir(locale),
    labels: {
      dialogBody: t('labels.dialogBody'),
      dialogTitle: t('labels.dialogTitle'),
      fontPending: t('labels.fontPending'),
      items: t('labels.items'),
      name: t('labels.name'),
      openDialog: t('labels.openDialog'),
      required: t('labels.required'),
      submit: t('labels.submit'),
      submitted: t('labels.submitted'),
      title: t('labels.title'),
    },
    locale,
    messages: {
      actionFailed: t('messages.actionFailed'),
      close: t('messages.close'),
      empty: t('messages.empty'),
      endOfList: t('messages.endOfList'),
      loading: t('messages.loading'),
      loadMore: t('messages.loadMore'),
      refresh: t('messages.refresh'),
      retry: t('messages.retry'),
    },
    screen: {
      appSnapshot: t('screen.appSnapshot'),
      back: t('screen.back'),
      blocked: t('screen.blocked'),
      dateLabel: t('screen.dateLabel'),
      direction: t('screen.direction'),
      formatUnsupported: t('screen.formatUnsupported'),
      numberLabel: t('screen.numberLabel'),
      open: t('screen.open'),
      rtlRestart: t('screen.rtlRestart'),
      theme: t('screen.theme'),
      titleCaption: t('screen.titleCaption'),
    },
  };
}
