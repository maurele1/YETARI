import { router } from 'expo-router';
import { House, Package, ReceiptText, Settings } from 'lucide-react-native';
import { BottomNav, useAccount } from '@yetari/ui/native';

const routes = { home: '/', orders: '/orders', parcel: '/parcel', settings: '/settings' } as const;

/** Labelled main navigation (§2B.3). */
export function Tabs({ active }: { active: keyof typeof routes }) {
  const { t } = useAccount();
  return (
    <BottomNav
      activeKey={active}
      onSelect={(k) => k !== active && router.replace(routes[k as keyof typeof routes])}
      items={[
        { key: 'home', label: t('common.home'), Icon: House },
        { key: 'orders', label: t('common.orders'), Icon: ReceiptText },
        { key: 'parcel', label: t('customer.nav.parcel'), Icon: Package },
        { key: 'settings', label: t('common.settings'), Icon: Settings },
      ]}
    />
  );
}
