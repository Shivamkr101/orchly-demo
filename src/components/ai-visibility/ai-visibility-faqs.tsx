'use client'
import { MagnifyingGlassIcon, ClockIcon, ChartBarIcon, UsersIcon, ArrowUpIcon, FaceSmileIcon } from '@heroicons/react/24/solid'

import { FAQItem } from '@/components/ui/help-drawer'

export const aiVisibilityFAQs: FAQItem[] = [
  {
    question: 'How do we track prompt responses?',
    icon: MagnifyingGlassIcon,
    answer: `We scrape responses directly from the user interface, just like a normal user would see them. This is more reliable than API-based methods because:

• We see exactly what users see
• We capture complete rendered responses with formatting
• We're not limited by API restrictions
• We track consistently across all AI platforms

This ensures our visibility metrics reflect the real user experience.`,
  },
  {
    question: 'How often do we run prompts?',
    icon: ClockIcon,
    answer: `We run prompts daily. Each prompt executes at different times based on when it was configured and when it last ran, ensuring all prompts get fresh data every 24 hours.`,
  },
  {
    question: 'How is visibility score calculated?',
    icon: ChartBarIcon,
    answer: `Visibility score = (Executions with Brand Mention / Total Executions) × 100

For example: If we run 100 executions and your brand appears in 85, your visibility score is 85%.

The score is calculated across all platforms and aggregated by date, topic, and model.`,
  },
  {
    question: 'How is share of voice calculated?',
    icon: UsersIcon,
    answer: `Share of voice = (Your Brand Mentions / Total Brand Mentions) × 100

Total mentions include your brand and all competitors across all platforms. For example: 60 mentions out of 200 total = 30% share of voice.`,
  },
  {
    question: 'How is position calculated?',
    icon: ArrowUpIcon,
    answer: `Position indicates where your brand appears in the response (1 = first mention, 2 = second, etc.). Lower positions are more valuable since users read top to bottom.

We track average position, distribution (top 3, top 5), and trends over time.`,
  },
  {
    question: 'How is sentiment calculated?',
    icon: FaceSmileIcon,
    answer: `Every time an AI answer mentions your brand, we read that mention as one of three things:
• Positive: the answer recommends or praises the brand
• Negative: it criticises the brand, warns against it, or lists drawbacks
• Neutral: anything else, such as a plain mention in a list

Each mention then counts as positive 100, neutral 50 or negative 0, and the score is the average.
That works out to 50 + (% positive - % negative) / 2.

So 50 means answers mention you without taking a side, above 50 means more praise than criticism, and below 50 means the opposite. Competitors are scored the same way, so their scores compare directly with yours.`,
  },
]

