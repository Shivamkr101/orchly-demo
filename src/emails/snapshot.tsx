import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from '@react-email/components';
import { render } from '@react-email/components';
import * as React from 'react';
import { EMAIL_PALETTE } from '@/lib/theme/palette';
import { appUrl } from '@/lib/app-url';

// Types

export interface SnapshotEmailProps {
  // Recipient
  firstName: string;
  brandName: string;
  /** e.g. "February 2025" (weekly) or "January 15, 2025" (daily) */
  periodLabel: string;
  periodType: 'daily' | 'weekly';

  // Overview
  visibilityScore: number;
  visibilityChange: number | null;
  sentiment: number;
  sentimentChange: number | null;
  shareOfVoice: number;
  shareOfVoiceChange: number | null;

  // Per-platform breakdown (primary brand)
  platforms: Array<{ name: string; score: number; change: number | null }>;

  // Top competitors
  competitors: Array<{
    name: string;
    visibility: number;
    shareOfVoice: number;
    sentiment: number;
  }>;

  // Top cited sources
  citations: Array<{ domain: string; citationRate: number }>;

  // Agent / Content summary
  agentRunsCompleted: number;
  
  // Unsubscribe token (optional, for unsubscribe links)
  unsubscribeToken?: string | null;
}

// Helpers

function fmt(n: number): string {
  return Math.round(n).toString();
}

function fmtChange(n: number | null, suffix = '%'): string {
  if (n === null || n === undefined) return '—';
  const abs = Math.abs(Math.round(n));
  return n >= 0 ? `+${abs}${suffix}` : `-${abs}${suffix}`;
}

function changeColor(n: number | null): string {
  if (n === null || n === undefined) return '#6b7280';
  return n >= 0 ? '#16a34a' : '#dc2626';
}

// Sub-components

function OverviewCard({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: number | null;
}) {
  return (
    <td style={{ width: '33.33%', verticalAlign: 'top', paddingRight: 12 }}>
      <div style={{ fontSize: 12, color: '#6b7280', fontWeight: 500, marginBottom: 6 }}>
        {label}
      </div>
      <div style={{ fontSize: 28, fontWeight: 700, color: '#111827', lineHeight: 1, marginBottom: 4 }}>
        {value}
      </div>
      <div style={{ fontSize: 16, fontWeight: 500, color: changeColor(change) }}>
        {fmtChange(change)}
      </div>
    </td>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 15, fontWeight: 700, color: '#111827', margin: '32px 0 14px' }}>
      {children}
    </div>
  );
}

function SectionHeadingWithLink({
  children,
  href,
  linkLabel,
}: {
  children: React.ReactNode;
  href: string;
  linkLabel: string;
}) {
  return (
    <table width="100%" cellPadding={0} cellSpacing={0} style={{ margin: '32px 0 14px' }}>
      <tr>
        <td style={{ fontSize: 15, fontWeight: 700, color: '#111827', verticalAlign: 'baseline' }}>
          {children}
        </td>
        <td style={{ textAlign: 'right', verticalAlign: 'baseline' }}>
          <Link href={href} style={{ fontSize: 16, color: '#4f46e5', textDecoration: 'none' }}>
            {linkLabel}
          </Link>
        </td>
      </tr>
    </table>
  );
}

// Main email component

function SnapshotEmail(props: SnapshotEmailProps) {
  const app = appUrl();
  const {
    firstName,
    brandName,
    periodLabel,
    periodType,
    visibilityScore,
    visibilityChange,
    sentiment,
    sentimentChange,
    shareOfVoice,
    shareOfVoiceChange,
    platforms,
    competitors,
    citations,
    agentRunsCompleted,
    unsubscribeToken,
  } = props;

  const previewText =
    periodType === 'weekly'
      ? `Your ${periodLabel} AI & SEO Performance Report — ${brandName}`
      : `Here's how ${brandName} performed yesterday across AI platforms`;

  const wrap: React.CSSProperties = {
    maxWidth: 600,
    margin: '0 auto',
    padding: '40px 32px',
    backgroundColor: '#ffffff',
    fontFamily: 'Arial, sans-serif',
    color: '#111827',
  };

  const thStyle: React.CSSProperties = {
    textAlign: 'left',
    fontSize: 12,
    fontWeight: 600,
    color: '#6b7280',
    paddingBottom: 10,
    borderBottom: '1px solid #f3f4f6',
  };

  const thRight: React.CSSProperties = { ...thStyle, textAlign: 'right' };

  const tdStyle: React.CSSProperties = {
    padding: '10px 0',
    borderBottom: '1px solid #f9fafb',
    color: '#374151',
    fontSize: 16,
    verticalAlign: 'middle',
  };

  const tdRight: React.CSSProperties = { ...tdStyle, textAlign: 'right' };
  const tdBold: React.CSSProperties = { ...tdRight, fontWeight: 600, color: '#111827' };

  return (
    <Html lang="en">
      <Head />
      <Preview>{previewText}</Preview>
      <Body style={{ background: '#ffffff', margin: 0, padding: 0 }}>
        <Container style={wrap}>

          {/* Logo */}
          <Section style={{ marginBottom: 32 }}>
            <Img
              src="https://orchly.ai/logos/Orchly%20logo.svg"
              alt="Orchly.ai"
              width={120}
              height={28}
              style={{ display: 'block', height: 28, width: 'auto' }}
            />
          </Section>

          {/* Greeting */}
          <Section>
            <Text style={{ fontSize: 16, color: '#374151', lineHeight: 1.7, margin: '0 0 8px' }}>
              Hi {firstName || 'there'},
            </Text>
            {periodType === 'weekly' ? (
              <Text style={{ fontSize: 16, color: '#374151', lineHeight: 1.7, margin: 0 }}>
                Here is your weekly AI and SEO snapshot for <strong>{periodLabel}</strong>. Below you will find how {brandName} performed across AI platforms, search, and against competitors over the past week.
              </Text>
            ) : (
              <>
                <Text style={{ fontSize: 16, color: '#374151', lineHeight: 1.7, margin: '0 0 8px' }}>
                  Here is a snapshot of how <strong>{brandName}</strong> performed yesterday ({periodLabel}) across AI platforms and search.
                </Text>
                <Text style={{ fontSize: 16, color: '#374151', lineHeight: 1.7, margin: 0 }}>
                  You are currently on the free plan. Start your trial to unlock full tracking, competitor monitoring, and daily insights.
                </Text>
              </>
            )}
          </Section>

          {/* Overview */}
          <SectionHeading>Overview</SectionHeading>
          <table width="100%" cellPadding={0} cellSpacing={0}>
            <tbody>
              <tr>
                <OverviewCard label="Visibility Score" value={`${fmt(visibilityScore)}%`} change={visibilityChange} />
                <OverviewCard label="Sentiment" value={fmt(sentiment)} change={sentimentChange} />
                <OverviewCard label="Share of Voice" value={`${fmt(shareOfVoice)}%`} change={shareOfVoiceChange} />
              </tr>
            </tbody>
          </table>

          <Hr style={{ border: 'none', borderTop: '1px solid #f3f4f6', margin: '28px 0' }} />

          {/* Platform Visibility */}
          {platforms.length > 0 && (
            <>
              <SectionHeading>Platform Visibility</SectionHeading>
              <table width="100%" cellPadding={0} cellSpacing={0} style={{ fontSize: 16, borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={thStyle}>Platform</th>
                    <th style={thRight}>Score</th>
                    <th style={thRight}>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {platforms.map((p) => (
                    <tr key={p.name}>
                      <td style={tdStyle}>{p.name}</td>
                      <td style={tdBold}>{fmt(p.score)}%</td>
                      <td style={{ ...tdRight, color: changeColor(p.change) }}>
                        {fmtChange(p.change)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Hr style={{ border: 'none', borderTop: '1px solid #f3f4f6', margin: '28px 0' }} />
            </>
          )}

          {/* Competitor Snapshot */}
          {competitors.length > 0 && (
            <>
              <SectionHeadingWithLink
                href={app}
                linkLabel="View all competitors"
              >
                Competitor Snapshot
              </SectionHeadingWithLink>
              <table width="100%" cellPadding={0} cellSpacing={0} style={{ fontSize: 16, borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={thStyle}>Competitor</th>
                    <th style={thRight}>Visibility</th>
                    <th style={thRight}>Share of Voice</th>
                    <th style={thRight}>Sentiment</th>
                  </tr>
                </thead>
                <tbody>
                  {competitors.map((c) => (
                    <tr key={c.name}>
                      <td style={tdStyle}>{c.name}</td>
                      <td style={tdBold}>{fmt(c.visibility)}%</td>
                      <td style={tdRight}>{fmt(c.shareOfVoice)}%</td>
                      <td style={{
                        ...tdRight,
                        color: c.sentiment >= 70 ? '#16a34a' : c.sentiment < 50 ? '#dc2626' : '#374151',
                      }}>
                        {fmt(c.sentiment)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Hr style={{ border: 'none', borderTop: '1px solid #f3f4f6', margin: '28px 0' }} />
            </>
          )}

          {/* Top Cited Sources */}
          {citations.length > 0 && (
            <>
              <SectionHeadingWithLink
                href={app}
                linkLabel="View all citations"
              >
                Top Cited Sources
              </SectionHeadingWithLink>
              <table width="100%" cellPadding={0} cellSpacing={0} style={{ fontSize: 16, borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={thStyle}>Source</th>
                    <th style={thRight}>Citation Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {citations.map((c) => (
                    <tr key={c.domain}>
                      <td style={tdStyle}>{c.domain}</td>
                      <td style={tdBold}>{fmt(c.citationRate)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Hr style={{ border: 'none', borderTop: '1px solid #f3f4f6', margin: '28px 0' }} />
            </>
          )}

          {/* Content Agent Summary */}
          <SectionHeading>Content Agent Summary</SectionHeading>
          <table width="100%" cellPadding={0} cellSpacing={0}>
            <tbody>
              <tr>
                <td style={{ verticalAlign: 'top' }}>
                  <div style={{ fontSize: 28, fontWeight: 700, color: '#111827', lineHeight: 1, marginBottom: 4 }}>
                    {agentRunsCompleted}
                  </div>
                  <div style={{ fontSize: 16, color: '#6b7280' }}>
                    Agent runs completed{periodType === 'weekly' ? ' this week' : ' yesterday'}
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          {/* CTA */}
          <Section style={{ marginTop: 36, textAlign: 'center' }}>
            <Link
              href={app}
              style={{
                display: 'inline-block',
                background: EMAIL_PALETTE.brandVivid,
                color: '#ffffff',
                fontSize: 14,
                fontWeight: 600,
                textDecoration: 'none',
                padding: '12px 32px',
                borderRadius: 8,
              }}
            >
              {periodType === 'weekly' ? 'View Full Dashboard' : 'Start Free Trial'}
            </Link>
          </Section>

          {/* Footer */}
          <Hr style={{ border: 'none', borderTop: '1px solid #f3f4f6', margin: '40px 0 20px' }} />
          <table width="100%" cellPadding={0} cellSpacing={0}>
            <tbody>
              <tr>
                <td style={{ fontSize: 12, color: '#9ca3af' }}>Orchly.ai</td>
                <td style={{ fontSize: 12, color: '#9ca3af', textAlign: 'right' }}>
                  <Link 
                    href={unsubscribeToken 
                      ? `${app}/api/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`
                      : `${app}/unsubscribe`
                    } 
                    style={{ color: '#4f46e5', textDecoration: 'none' }}
                  >
                    Unsubscribe
                  </Link>
                </td>
              </tr>
            </tbody>
          </table>

        </Container>
      </Body>
    </Html>
  );
}

// Render helper — returns the full html string ready to send via Resend
export async function renderSnapshotEmail(props: SnapshotEmailProps): Promise<string> {
  return render(<SnapshotEmail {...props} />);
}
