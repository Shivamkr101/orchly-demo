'use client'

import * as React from 'react'

import { PageBody } from '@/components/ui/page'
import { sampleSeries, sampleShares } from '@/components/ui/empty-state'

import { AITrafficChart } from './AITrafficChart'
import { BotTypePieChart } from './BotTypePieChart'
import { HumanVsAIChart } from './HumanVsAIChart'
import { StatusCodesCard, type StatusCodeRow } from './StatusCodesCard'
import { RankedBarList } from './RankedBarList'
import { platformLogo } from '@/lib/platforms'

/*
 * What sits behind the lock on the AI Traffic page.
 *
 * It is the Analytics tab's own components in the Analytics tab's own order, fed sample numbers:
 * the trend chart with its platform cards, the two ranked lists, the two donuts, and the status
 * codes card when sample answers supply its rows. Rebuilding the shape as grey boxes would have
 * been less code and a worse argument, because the point of the preview is that the reader
 * recognises the page they are being sold.
 *
 * Nothing here is interactive. FeatureLock renders it inert, so the no-op handlers can never fire.
 */

const PLATFORMS = [
  { platform: 'chatgpt', platformName: 'ChatGPT' },
  { platform: 'perplexity', platformName: 'Perplexity' },
  { platform: 'gemini', platformName: 'Gemini' },
  { platform: 'claude', platformName: 'Claude' },
]

const COUNTRIES = ['United States', 'United Kingdom', 'Germany', 'India', 'Canada', 'Australia']

const noop = () => {}

export function AITrafficPreview({ statusCodes }: { statusCodes?: StatusCodeRow[] }) {
  const data = React.useMemo(
    // Both lines climb: the preview sells a site AI is finding more often, bots and people alike.
    () => sampleSeries('ai-traffic-trend', 30, { aiBotVisits: { base: 340, growth: 1.1, noise: 0.14 }, humanVisits: { base: 110, growth: 1.8, noise: 0.12 } }),
    [],
  )

  const platformBot = React.useMemo(() => sampleShares('ai-traffic-platforms-bot', PLATFORMS.length, 12400), [])
  const platformHuman = React.useMemo(() => sampleShares('ai-traffic-platforms-human', PLATFORMS.length, 2600), [])
  const countryShares = React.useMemo(() => sampleShares('ai-traffic-countries', COUNTRIES.length, 12400), [])

  const platforms = PLATFORMS.map((p, i) => ({
    ...p,
    icon: platformLogo(p.platform),
    aiBotVisits: platformBot[i],
    humanVisits: platformHuman[i],
    aiBotChange: [18, 9, -4, 12][i],
    humanChange: [24, 6, 3, -2][i],
  }))

  const botTypes = React.useMemo(() => {
    const counts = sampleShares('ai-traffic-bot-types', 5, 12400)
    const total = counts.reduce((a, b) => a + b, 0)
    return ['AI Training', 'Search Indexing', 'AI Citation', 'AI Indexing', 'AI Agent'].map((botType, i) => ({
      botType,
      count: counts[i],
      percentage: (counts[i] / total) * 100,
    }))
  }, [])

  const totals = platforms.reduce(
    (acc, p) => ({ botVisits: acc.botVisits + p.aiBotVisits, humanVisits: acc.humanVisits + p.humanVisits }),
    { botVisits: 0, humanVisits: 0 },
  )

  return (
    <PageBody>
      <AITrafficChart
        data={data}
        platforms={platforms}
        selectedPlatform={null}
        showBot
        showHuman
        onPlatformSelect={noop}
        onToggleBot={noop}
        onToggleHuman={noop}
        dateRange="30d"
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <RankedBarList
          title="Platforms"
          valueLabel="Bot visits"
          rows={platforms.map((p) => ({ key: p.platform, label: p.platformName, value: p.aiBotVisits }))}
          empty={{ title: 'No bot visits yet' }}
        />
        <RankedBarList
          title="Countries"
          valueLabel="Bot visits"
          rows={COUNTRIES.map((label, i) => ({ key: label, label, value: countryShares[i] }))}
          empty={{ title: 'No bot visits yet' }}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <BotTypePieChart data={botTypes} />
        <HumanVsAIChart data={totals} />
      </div>
      {statusCodes && <StatusCodesCard data={statusCodes} />}
    </PageBody>
  )
}
