import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getTranslator } from './i18n';
import './globals.css';

export const metadata: Metadata = { title: 'YETARI Admin' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { locale } = await getTranslator();
  return (
    <html lang={locale}>
      <body>{children}</body>
    </html>
  );
}
