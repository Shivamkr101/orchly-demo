'use client'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle, DialogBody,
} from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Combobox } from '@/components/ui/combobox'
import { AVAILABLE_MODELS, POPULAR_COUNTRIES, type PromptForm, type SettingsTopic } from './prompt-options'

export function PromptDialog({
  open,
  onOpenChange,
  editing,
  sampleMode,
  topics,
  form,
  onFormChange,
  allowedModels,
  workspaceSlug,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: boolean
  sampleMode: boolean
  topics: SettingsTopic[]
  form: PromptForm
  onFormChange: (form: PromptForm) => void
  allowedModels: string[]
  workspaceSlug: string | undefined
  onSave: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit Prompt' : 'Add Prompt'}</DialogTitle>
          <DialogDescription>
            Track how AI models respond to specific queries
          </DialogDescription>
        </DialogHeader>
        <DialogBody>{sampleMode && (
          <Alert tone="info" className="mb-4">
            <AlertDescription><strong>Sample data:</strong> Prompt management is off while sample data is shown.</AlertDescription>
          </Alert>
        )}
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="prompt-topic">Topic</Label>
            <Select
              value={form.topic_id}
              onValueChange={(value) => onFormChange({ ...form, topic_id: value })}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select a topic" />
              </SelectTrigger>
              <SelectContent>
                {topics.map((topic) => (
                  <SelectItem key={topic.id} value={topic.id}>
                    {topic.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="prompt-text">Prompt Text</Label>
            <Textarea
              id="prompt-text"
              rows={4}
              placeholder="Enter the question or query you want to track"
              value={form.prompt_text}
              onChange={(e) => onFormChange({ ...form, prompt_text: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="prompt-country">Country/Region</Label>
            <Select
              value={form.country}
              onValueChange={(value) => onFormChange({ ...form, country: value })}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select country" />
              </SelectTrigger>
              <SelectContent>
                {POPULAR_COUNTRIES.map((country) => (
                  <SelectItem key={country.code} value={country.code}>
                    <span className="flex items-center gap-2">
                      <span>{country.flag}</span>
                      <span>{country.name}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Same prompt with different countries will be tracked separately
            </p>
          </div>
          <div className="space-y-2">
            <Label>AI Models to Track</Label>
            <Combobox multiple
              /* Locked, not hidden (as in the prompt composer). The picker shows what the product can
                 do; the lock says which part of it this plan includes. */
              options={AVAILABLE_MODELS.map(model => ({
                value: model.id,
                label: model.name,
                icon: model.icon,
                locked: !allowedModels.includes(model.id),
                lockedReason: `${model.name} is an add-on. Add it from Billing and your prompts start running against it too.`,
              }))}
              value={form.target_models}
              onValueChange={(selected) => onFormChange({ ...form, target_models: selected })}
              onLockedClick={() => {
                if (workspaceSlug) window.location.href = `/${workspaceSlug}/settings?tab=billing`
              }}
              placeholder="Select AI models..."
            />
            <p className="text-xs text-muted-foreground">
              Select which AI models to track this prompt on. You&apos;ll be charged per model execution.
            </p>
          </div>
        </div></DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={onSave}>
            {editing ? 'Save Changes' : 'Add Prompt'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
