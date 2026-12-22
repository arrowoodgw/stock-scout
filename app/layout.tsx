import './globals.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AppNav } from '@/components/AppNav';

export const metadata: Metadata = {
  title: 'Stock Scout',
  description: 'Stock analysis app with Top 50 market-cap universe, on-demand history, SEC fundamentals, and portfolio tracking'
};

const isSampleData = process.env.NEXT_PUBLIC_DATA_MODE !== 'real';

type RootLayoutProps = {
  children: ReactNode;
};

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="en">
      <body>
        <AppNav />
        {children}
        <footer className="siteFooter">
          {isSampleData ? <p><strong>Sample data:</strong> prices and financials here are made up.</p> : null}
          <p>For demonstration and education only. Not investment advice. No real trades are placed.</p>
        </footer>
      </body>
    </html>
  );
}
