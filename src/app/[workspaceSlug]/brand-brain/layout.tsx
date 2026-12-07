import { BrandBrainShell } from '@/components/brand-brain/shell'

/* The section nav and the Brand Brain data stay mounted while the section segment changes. */
export default function BrandBrainLayout({ children }: { children: React.ReactNode }) {
  return <BrandBrainShell>{children}</BrandBrainShell>
}
