import type { ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft } from 'lucide-react-native';
import { colors, spacing, touchTarget } from '../../tokens';
import { Text } from '../Text';

export interface ScreenProps {
  title: string;
  subtitle?: string;
  /** Labelled back action (§2B.3: icons always show their names). */
  back?: { label: string; onPress: () => void };
  /** Extra header content (e.g. the settings button or a search field). */
  header?: ReactNode;
  /** Pinned under the content (the screen's one gold primary action, §2B.2). */
  footer?: ReactNode;
  /** Main navigation, under the footer. */
  nav?: ReactNode;
  /** Pull to refresh. */
  refreshing?: boolean;
  onRefresh?: () => void;
  /** false when the content is itself a list (FlatList). */
  scroll?: boolean;
  children: ReactNode;
}

/** Navy header, light content area and an optional pinned action (§2B.3). */
export function Screen({ title, subtitle, back, header, footer, nav, refreshing, onRefresh, scroll = true, children }: ScreenProps) {
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        {back ? (
          <Pressable accessibilityRole="button" accessibilityLabel={back.label} onPress={back.onPress} style={styles.back} hitSlop={8}>
            <ArrowLeft size={20} color={colors.text.onNavy} />
            <Text variant="bodySmall" tone="onNavy" weight="semibold">
              {back.label}
            </Text>
          </Pressable>
        ) : null}
        <Text variant="heading" tone="onNavy" accessibilityRole="header" numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="bodySmall" tone="onNavy">
            {subtitle}
          </Text>
        ) : null}
        {header}
      </View>
      <View style={styles.body}>
        {scroll ? (
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}
          >
            {children}
          </ScrollView>
        ) : (
          children
        )}
      </View>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
      {nav ? <SafeAreaView edges={['bottom']} style={styles.nav}>{nav}</SafeAreaView> : footer ? <SafeAreaView edges={['bottom']} style={styles.footerEdge} /> : null}
    </SafeAreaView>
  );
}

export const screenStyles = StyleSheet.create({
  content: { flexGrow: 1, padding: spacing[4], gap: spacing[4] },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing[3] },
  divider: { borderTopWidth: 1, borderTopColor: colors.border.subtle, paddingTop: spacing[3] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.brand.navy },
  header: { backgroundColor: colors.brand.navy, paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[4], gap: spacing[1] },
  back: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: touchTarget.min, alignSelf: 'flex-start' },
  body: { flex: 1, backgroundColor: colors.surface.background },
  content: screenStyles.content,
  nav: { backgroundColor: colors.brand.navy },
  footerEdge: { backgroundColor: colors.surface.card },
  footer: { backgroundColor: colors.surface.card, padding: spacing[4], borderTopWidth: 1, borderTopColor: colors.border.subtle, gap: spacing[2] },
});
