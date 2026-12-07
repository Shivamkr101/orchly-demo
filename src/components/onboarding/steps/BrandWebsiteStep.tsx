'use client';

import { CheckCircleIcon } from '@heroicons/react/24/outline';
import { MagnifyingGlassIcon } from '@heroicons/react/24/solid';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { GoogleSearchConsoleLogo } from '@/components/ui/provider-logos';
import { gscSiteToWebsite } from '../actions/gsc';
import type { Wizard } from '../actions';

/** The brand_website step: brand name and website. The website comes from a connected Google Search Console property or is typed in by hand; either way it lands in data.companyUrl. */
export function BrandWebsiteStep({ w }: { w: Wizard }) {
  const {
    agencyName, agencyWebsite, connectGsc, data, gscConnected, gscConnecting, gscLoadingSites, gscSavingSite, gscSelectedSite, gscSites, selectGscSite, setAgencyName, setAgencyWebsite, setData, setGscSelectedSite, setShowManualUrl, setUserType, showManualUrl, userType,
  } = w;

  return (
    <div className="space-y-6">
      <RadioGroup
        value={userType}
        onValueChange={(v) => setUserType(v as 'brand' | 'agency')}
        className="flex gap-6"
      >
        {([['brand', 'I am a Brand *'], ['agency', 'I am an Agency *']] as const).map(([value, label]) => (
          <label key={value} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
            <RadioGroupItem value={value} />
            {label}
          </label>
        ))}
      </RadioGroup>

      {/* Agency Name & Website (shown only when Agency is selected) */}
      {userType === 'agency' && (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <Field label="Agency name *" htmlFor="agencyName">
            <Input
              id="agencyName"
              size="lg"
              value={agencyName}
              onChange={(e) => setAgencyName(e.target.value)}
              placeholder="Enter your agency name"
            />
          </Field>
          <Field label="Agency Website *" htmlFor="agencyWebsite">
            <Input
              id="agencyWebsite"
              size="lg"
              addon="https://"
              value={agencyWebsite.replace(/^https?:\/\//, '')}
              onChange={(e) => setAgencyWebsite(e.target.value.replace(/^https?:\/\//, ''))}
              placeholder="example.com"
            />
          </Field>
        </div>
      )}

      <Field
        label={userType === 'agency' ? 'Client brand name *' : 'Brand name *'}
        htmlFor="companyName"
        hint={userType === 'agency' ? 'This will be your first workspace (client)' : undefined}
      >
        <Input
          id="companyName"
          size="lg"
          value={data.companyName}
          onChange={(e) => setData({ ...data, companyName: e.target.value })}
          placeholder={userType === 'agency' ? 'Enter your first client brand name' : 'Enter your brand name'}
          autoFocus
        />
      </Field>

      {/* Website: connect Google Search Console (recommended) or enter manually. The GSC path
          gives us a verified site + immediate organic data (see selectGscSite). Either path
          fills data.companyUrl, which drives scraping / brand_url. */}
      <Field label={userType === 'agency' ? 'Client Brand Website *' : 'Brand Website *'}>
        {gscSelectedSite ? (
          <Alert tone="success">
            <CheckCircleIcon />
            <AlertTitle className="truncate">{data.companyUrl || gscSiteToWebsite(gscSelectedSite)}</AlertTitle>
            <AlertDescription className="flex items-center justify-between gap-3">
              Connected via Google Search Console{gscSavingSite ? ' • saving…' : ''}
              {gscSites.length > 1 && (
                <Button variant="link" size="xs" onClick={() => setGscSelectedSite(null)}>
                  Change
                </Button>
              )}
            </AlertDescription>
          </Alert>
        ) : gscConnected ? (
          gscLoadingSites ? (
            <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
              <Spinner /> Loading your verified sites…
            </div>
          ) : gscSites.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">Select the site you want to track</p>
              <div className="max-h-56 space-y-2 overflow-y-auto">
                {gscSites.map((site) => (
                  <Button
                    key={site}
                    variant="secondary"
                    size="lg"
                    className="w-full justify-start"
                    onClick={() => selectGscSite(site)}
                  >
                    <MagnifyingGlassIcon />
                    <span className="truncate">{site}</span>
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            <p className="py-2 text-sm text-foreground-secondary">
              No verified sites found on this Google account.{' '}
              <Button variant="link" onClick={() => setShowManualUrl(true)}>
                Enter your website manually
              </Button>
            </p>
          )
        ) : (
          /* Not connected: offer connect (recommended) or manual entry */
          <div className="space-y-3">
            <Button variant="secondary" size="lg" className="w-full" onClick={connectGsc} loading={gscConnecting}>
              {!gscConnecting && <GoogleSearchConsoleLogo />}
              Connect Google Search Console
              <Badge tone="blue">Recommended</Badge>
            </Button>
            <p className="text-xs text-muted-foreground">
              Connect once and we auto-detect your site, pull your organic search data, and skip manual entry.
            </p>

            {showManualUrl ? (
              <Field
                hint={userType === 'agency'
                  ? "We'll analyze your client's website to generate relevant topics & prompts to monitor"
                  : "We'll analyze your website to generate relevant topics & prompts to monitor"}
              >
                <Input
                  id="companyUrl"
                  size="lg"
                  addon="https://"
                  value={data.companyUrl.replace(/^https?:\/\//, '')}
                  onChange={(e) => setData({ ...data, companyUrl: e.target.value.replace(/^https?:\/\//, '') })}
                  placeholder="example.com"
                />
              </Field>
            ) : (
              <>
                <div className="flex items-center gap-3">
                  <Separator className="flex-1" />
                  <span className="text-xs text-muted-foreground">or</span>
                  <Separator className="flex-1" />
                </div>
                <Button variant="ghost" className="w-full" onClick={() => setShowManualUrl(true)}>
                  Enter your website manually instead
                </Button>
              </>
            )}
          </div>
        )}
      </Field>
    </div>
  );
}
