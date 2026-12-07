'use client';

import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { ChoiceTile } from '@/components/ui/choice';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import type { Wizard } from '../actions';

/** The competitors step: the competitors to track, suggested or added by hand. */
export function CompetitorsStep({ w }: { w: Wizard }) {
  const {
    allCompetitors, customCompetitorName, customCompetitorUrl, isLoading, selectedCompetitors, setAllCompetitors, setCustomCompetitorName, setCustomCompetitorUrl, setSelectedCompetitors,
  } = w;

  const addCompetitor = () => {
    if (!customCompetitorName.trim() || !customCompetitorUrl.trim()) return;
    const url = customCompetitorUrl.trim();
    const name = customCompetitorName.trim();
    // Extract domain from URL
    let domain = url;
    try {
      const urlObj = new URL(url.startsWith('http') ? url : `https://${url}`);
      domain = urlObj.hostname.replace('www.', '');
    } catch {
      // If URL parsing fails, just clean it up
      domain = url.replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/.*$/, '');
    }

    // Add to competitors list if not already present
    const exists = allCompetitors.some(c => c.domain && c.domain.toLowerCase() === domain.toLowerCase());

    if (!exists) {
      const newIndex = allCompetitors.length;
      setAllCompetitors([...allCompetitors, { name: name, domain: domain, url: url }]);
      // Auto-select newly added competitor
      setSelectedCompetitors(new Set([...selectedCompetitors, newIndex]));
    }
    setCustomCompetitorName('');
    setCustomCompetitorUrl('');
  };

  const toggleCompetitor = (index: number) => {
    const newSelected = new Set(selectedCompetitors);
    if (newSelected.has(index)) {
      newSelected.delete(index);
    } else {
      newSelected.add(index);
    }
    setSelectedCompetitors(newSelected);
  };

  return (
    <div className="space-y-6">
      {/* Manual competitor input */}
      {/* min-w-0 on both inputs: a flex item will not shrink below its content, and the two
          placeholders together were wider than the column, which pushed Add off the edge. */}
      <div className="flex gap-3">
        <Input
          size="lg"
          className="min-w-0 flex-1"
          placeholder="Competitor name"
          value={customCompetitorName}
          onChange={(e) => setCustomCompetitorName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') addCompetitor(); }}
        />
        <Input
          size="lg"
          className="min-w-0 flex-1"
          placeholder="Competitor URL"
          value={customCompetitorUrl}
          onChange={(e) => setCustomCompetitorUrl(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') addCompetitor(); }}
        />
        <Button size="lg" onClick={addCompetitor} disabled={!customCompetitorName.trim() || !customCompetitorUrl.trim()}>
          Add
        </Button>
      </div>

      {allCompetitors.length === 0 && isLoading ? (
        /* The same request that finds the topics finds these, so an empty list while it runs
           is a list in flight. */
        <div className="space-y-2">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-14 rounded-xl" />)}
        </div>
      ) : allCompetitors.length === 0 ? (
        <EmptyState variant="section" title="No competitors yet" />
      ) : (
        <div className="space-y-4">
          <h3 className="heading-section">
            Competitors <span className="font-normal text-muted-foreground">({selectedCompetitors.size} selected)</span>
          </h3>
          <div className="space-y-2">
            {allCompetitors.map((competitor, index) => {
              const isSelected = selectedCompetitors.has(index);
              const competitorName = competitor.name || competitor.domain || '';
              const competitorDomain = competitor.domain || '';

              return (
                <ChoiceTile
                  key={index}
                  selected={isSelected}
                  onSelectedChange={() => toggleCompetitor(index)}
                  media={
                    <Avatar
                      size="lg"
                      shape="square"
                      src={`https://www.google.com/s2/favicons?domain=${competitorDomain}&sz=128`}
                      fallback={competitorName}
                    />
                  }
                  title={competitorName}
                  description={<span className="block truncate">{competitorDomain}</span>}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
