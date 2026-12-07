import type { Metadata } from 'next'
import { Inter, JetBrains_Mono } from 'next/font/google'
import './globals.css'
import { Providers } from './providers'
import { PageTracker } from '@/components/analytics/PageTracker'
import { OnboardingGuard } from '@/components/onboarding/OnboardingGuard'
import { PublicEnvScript } from '@/components/layout/PublicEnvScript'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })
const jetbrainsMono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains-mono', display: 'swap' })

export const metadata: Metadata = {
  title: 'Orchly AI',
  description: 'Automate Content Workflows to Win Google and AI Search',
  icons: {
    icon: '/Orchly-icon.svg',
    shortcut: '/Orchly-icon.svg',
    apple: '/Orchly-icon.svg',
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <head>
        {/* First in <head>, so it is parsed before any app script runs (instrumentation-client.ts). */}
        <PublicEnvScript />
      </head>
      <body>
        <Providers>
          <PageTracker />
          <OnboardingGuard>
            {children}
          </OnboardingGuard>
        </Providers>
      </body>
    </html>
  )
} 