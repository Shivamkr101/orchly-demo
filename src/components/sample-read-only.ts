import { toast } from '@/components/ui/toast'

/** Writes are off while sample answers are shown. One toast id, so a colour picker drag cannot stack them. */
export function sampleReadOnly(what: string): void {
  toast('Sample data', { id: 'sample-read-only', description: `${what} is read-only while sample data is shown.` })
}
