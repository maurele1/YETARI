import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Header, Text, colors, errorText, radius, spacing, useAccount } from '@yetari/ui/native';
import { ApiError } from '@yetari/api-client';
import { catalogue } from '../src/catalogue';

// not-a-rule: product barcode formats the scanner reads (retail EAN/UPC plus Code 128 and QR shop labels)
const BARCODE_TYPES = ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'] as const;

/**
 * Barcode scanning (§16.15): read a code, find the variant in this store,
 * then open the quick list filtered on that code to change its stock or price.
 */
export default function ScanScreen() {
  const { storeId, name } = useLocalSearchParams<{ storeId: string; name?: string }>();
  const { t } = useAccount();
  const [permission, requestPermission] = useCameraPermissions();
  const [message, setMessage] = useState<string | null>(null);
  const busy = useRef(false);

  const onScanned = async ({ data }: BarcodeScanningResult) => {
    if (busy.current || message) return;
    busy.current = true;
    const code = data.trim();
    try {
      await catalogue.lookup(storeId, code);
      router.replace({ pathname: '/store/[id]', params: { id: storeId, name: name ?? '', q: code } });
    } catch (e) {
      setMessage(e instanceof ApiError && e.status === 404 ? t('partner.app.notFound', { code }) : errorText(t, e));
    } finally {
      busy.current = false;
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Header title={t('partner.app.scanTitle')}>
        <Button variant="text" label={t('common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={styles.light} />
      </Header>
      <View style={styles.body}>
        {!permission ? null : !permission.granted ? (
          <View style={styles.center}>
            <Text>{t('partner.app.cameraNeeded')}</Text>
            <Button label={t('partner.app.allowCamera')} onPress={() => void requestPermission()} />
          </View>
        ) : (
          <>
            <CameraView style={styles.camera} facing="back" barcodeScannerSettings={{ barcodeTypes: [...BARCODE_TYPES] }} onBarcodeScanned={message ? undefined : onScanned} />
            <Text tone="secondary">{t('partner.app.scanHelp')}</Text>
            {message ? (
              <View style={styles.center}>
                <Text tone="error" accessibilityRole="alert">
                  {message}
                </Text>
                <Button variant="secondary" label={t('partner.app.scanAgain')} onPress={() => setMessage(null)} />
              </View>
            ) : null}
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.brand.navy },
  light: { backgroundColor: colors.surface.card, marginTop: spacing[2] },
  body: { flex: 1, padding: spacing[4], gap: spacing[3], backgroundColor: colors.surface.background },
  camera: { flex: 1, borderRadius: radius.md, overflow: 'hidden' },
  center: { gap: spacing[3] },
});
