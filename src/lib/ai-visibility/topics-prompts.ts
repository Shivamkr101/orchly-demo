/**
 * The instructions and user prompt for each topic-generator mode. The wording is what the model
 * answers to; change it only with the output it produces in view.
 */
import type { SelectedTopic, TopicsMode } from './topics-generator';
import { extractRelevantContent } from './topics-content';

const SYSTEM_CONTEXT = `# CONTEXT: What Our Tool Does

Our platform is an **AI Visibility Tracking & Analytics Tool** that helps companies:
- Monitor their presence in AI-powered search results (ChatGPT, Gemini, Perplexity, Claude, Google AI Overview)
- Track how often their brand appears when users ask AI assistants specific questions
- Measure visibility scores, rankings, and citation metrics over time
- Analyze competitor presence in AI search results
- Optimize their content and SEO strategy for AI search engines

**What the User Wants to Achieve:**
The user wants to understand:
1. Which questions/prompts should they track to measure their AI visibility?
2. What are their potential customers actually asking AI assistants about their industry/product?
3. How visible is their brand vs competitors when these questions are asked?
4. Which topics/search queries should they optimize their content for?

**Critical Focus: TRANSACTIONAL Intent**
The prompts you generate should primarily focus on **high commercial intent** where users are:
- Looking to BUY or subscribe to a product/service
- Seeking specific TOOLS or SOLUTIONS to solve their problem
- Making COMPARISON decisions between products
- Looking for RECOMMENDATIONS on what to use
- Researching HOW TO implement or use something specific
- Seeking ALTERNATIVES to their current solution

These are NOT academic research queries. These are business-critical searches where a customer is actively looking for solutions.`;

export function buildSystemPrompt(country: string, language: string): string {
  return `You are an AI Visibility Strategy Expert specializing in high commercial intent, transactional search queries.

Your expertise:
- Understanding what real customers ask AI assistants when looking to BUY or USE products
- Generating natural, human-like questions (not SEO keywords)
- Focusing on prompts with high commercial intent (recommendation, comparison, alternatives)
- Creating actionable, specific queries with contextual details
- Understanding regional markets and generating content in the appropriate language

Target Market Context:
- Primary Market: ${country}
- Primary Language: ${language}

Critical rules:
- Respond with valid JSON only, following the exact structure specified
- Prioritize TRANSACTIONAL prompts (buying intent) over informational ones
- Use natural, conversational language that real humans would use in ${language} for the ${country} market
- Include specific context: industry, company size, use case, pain points relevant to ${country}
- Generate all topics, prompts, and content in ${language} for the ${country} market
- Generate prompts that would actually help a company improve their AI search visibility`;
}

export interface PromptContext {
  mode: TopicsMode;
  companyName: string | null | undefined;
  formattedUrl: string;
  domain: string;
  scrapedContent: string;
  topicName: string | null | undefined;
  topicDescription: string | null | undefined;
  selectedTopics: SelectedTopic[];
}

function buildTaskSection(c: PromptContext): string {
  const { mode, selectedTopics } = c;
  if (mode === 'prompts-batch') {
    const topicsList = selectedTopics
      .map((t, idx) => `  ${idx + 1}. **${t.name}**: ${t.description || 'No description'}`)
      .join('\n');
    return `# YOUR TASK: Generate Prompts for EXISTING Topics (BATCH MODE)

Important: the user has already selected these topics. Do not create new topics or change topic names.

You will receive:
- A company's website URL and scraped content
- ${selectedTopics.length} PRE-SELECTED topics (names are FINAL and cannot be changed):

${topicsList}

Your only task is to generate **5-10 high-quality prompts per topic** that users would ask AI assistants.

Requirements:
1. Generate prompts for all ${selectedTopics.length} topics in a single response
2. Each topic must have 5-10 prompts
3. Do not skip any topics
4. Do not change, modify or rewrite topic names: use them exactly as provided above
5. Your JSON response must include all ${selectedTopics.length} topics with their exact names

Your output must:
- Be in **valid JSON format**
- Include prompts for every topic provided (${selectedTopics.length} topics total)
- Use the exact topic names (copy them from the list above)
- Focus on prompts potential customers would actually ask
- Emphasize high commercial intent
- Use natural, conversational language`;
  }
  if (mode === 'prompts-only') {
    return `# YOUR TASK: Generate Prompts for a Specific Topic

You will receive:
- A company's website URL and scraped content
- A specific topic name: **${c.topicName}**
- Topic description: ${c.topicDescription || 'Not provided'}

Your task is to generate **5-10 high-quality prompts** that users would ask AI assistants related to this specific topic.

Your output must:
- Be in **valid JSON format**
- Focus on prompts potential customers would actually ask
- Emphasize high commercial intent
- Use natural, conversational language`;
  }
  if (mode === 'topics-only') {
    return `# YOUR TASK: Generate Strategic Topics & Competitors ONLY

You will receive:
- A company's website URL
- Scraped homepage content

Your task is to analyze the content and generate strategic AI visibility topics and competitors. Your output must:
- Be in **valid JSON format**
- Focus on topics where this company should appear in AI search results
- Identify key competitors for each topic
- Cover both branded and non-branded search scenarios
- Be practical and actionable
- Return 4-5 high-impact topics
- Include 2-4 competitor brands per topic
- **Do not generate prompts** (prompts will be generated later for selected topics)`;
  }
  return `# YOUR TASK: Generate Strategic Topics & Prompts

You will receive:
- A company's website URL
- Scraped homepage content

Your task is to analyze the content and generate strategic AI visibility topics and prompts. Your output must:
- Be in **valid JSON format**
- Focus on topics where this company should appear in AI search results
- Include prompts that potential customers would ask AI assistants
- Cover both branded and non-branded search scenarios
- Be practical and actionable
- Return exactly 3 high-impact topics (top 3 most relevant)
- Include exactly 5 prompts per topic`;
}

function buildJsonStructure(c: PromptContext): string {
  const { mode, selectedTopics } = c;
  if (mode === 'prompts-batch') {
    return `Return prompts for ALL ${selectedTopics.length} topics in this EXACT structure:

\`\`\`json
{
  "topics": [
${selectedTopics.map((t, idx) => `    {
      "name": "${t.name}",
      "prompts": [
        {
          "text": "What's the best [category] tool for [specific use case]?",
          "type": "recommendation|comparison|competitor|non-branded|branded|informational",
          "priority": "high|medium|low",
          "expectedVisibility": "high|medium|low"
        }
        // ... 4-9 more prompts for this topic
      ]
    }${idx < selectedTopics.length - 1 ? ',' : ''}`).join('\n')}
  ]
}
\`\`\`

**Validation:**
- Your JSON response must contain exactly ${selectedTopics.length} topic objects
- Topic names must be exactly: ${selectedTopics.map((t) => `"${t.name}"`).join(', ')}
- Each topic must have 5-10 prompts
- Do not skip any topics from the list provided
- Do not modify topic names in any way: copy them exactly as shown above`;
  }
  if (mode === 'prompts-only') {
    return `Return ONLY prompts in this structure:

\`\`\`json
{
  "prompts": [
    {
      "text": "What's the best [category] tool for [specific use case]?",
      "type": "recommendation|comparison|competitor|non-branded|branded|informational",
      "priority": "high|medium|low",
      "expectedVisibility": "high|medium|low"
    }
  ]
}
\`\`\``;
  }
  if (mode === 'topics-only') {
    return `Return topics with competitors but NO prompts in this structure:

\`\`\`json
{
  "topics": [
    {
      "name": "Topic Name (concise, 3-6 words)",
      "description": "Brief description of what this topic covers and why it matters for AI visibility (1-2 sentences)",
      "competitorBrands": [
        {"name": "Competitor Name", "domain": "competitor.com"}
      ]
    }
  ]
}
\`\`\`

**Important:** do not include a "prompts" field. Topics-only mode generates no prompts.`;
  }
  return `Return topics with prompts in this structure:

\`\`\`json
{
  "topics": [
    {
      "name": "Topic Name (concise, 3-6 words)",
      "description": "Brief description of what this topic covers and why it matters for AI visibility (1-2 sentences)",
      "competitorBrands": [
        {"name": "Competitor Name", "domain": "competitor.com"}
      ],
      "prompts": [
        {
          "text": "What's the best [category] tool for [specific use case]?",
          "type": "recommendation|comparison|competitor|non-branded|branded|informational",
          "priority": "high|medium|low",
          "expectedVisibility": "high|medium|low"
        }
      ]
    }
  ]
}
\`\`\``;
}

function buildClosing(c: PromptContext): string {
  const { mode, selectedTopics } = c;
  if (mode === 'prompts-batch') {
    return `Please analyze the above content and generate **5-10 high-quality, transactional prompts for EACH topic** in the exact JSON format specified.

**Topic names (required):**
1. Use the exact topic names as provided: ${selectedTopics.map((t) => `"${t.name}"`).join(', ')}
2. Do not create new topic names
3. Do not modify, rephrase or change the topic names in any way
4. Copy the topic names character by character from the list above
5. Generate prompts for all ${selectedTopics.length} topics, with no exceptions

**Focus on:**
- Generate prompts for all ${selectedTopics.length} topics provided
- Each topic should have 5-10 prompts
- Prompts potential customers would actually ask AI assistants
- High commercial intent (buying, comparing, seeking solutions)
- Natural, conversational language
- Specific use cases and contexts
- Mix of prompt types (recommendation, comparison, alternatives, etc.)

**Final check before responding:**
- Did I include exactly ${selectedTopics.length} topic objects?
- Did I use the exact topic names without any changes?
- Does each topic have 5-10 prompts?`;
  }
  if (mode === 'prompts-only') {
    return `Please analyze the above content and generate **5-10 high-quality, transactional prompts** for the topic "${c.topicName}" in the exact JSON format specified.

**Focus on:**
- Prompts potential customers would actually ask AI assistants
- High commercial intent (buying, comparing, seeking solutions)
- Natural, conversational language
- Specific use cases and contexts
- Mix of prompt types (recommendation, comparison, alternatives, etc.)`;
  }
  return `Please analyze the above content and generate **top 3 strategic AI visibility topics with 5 prompts each** in the exact JSON format specified.

**Focus on:**
- Topics highly relevant to this company's core business
- Prompts potential customers would actually ask AI assistants
- High commercial intent (buying, comparing, seeking solutions)
- Natural, conversational language
- Include at least one comparison/competitor topic
- Mix of branded and non-branded prompts`;
}

export function buildUserPrompt(c: PromptContext): string {
  return `${SYSTEM_CONTEXT}

---

${buildTaskSection(c)}

---

### JSON Output Structure
${buildJsonStructure(c)}

### Example Prompts (transactional, human-like)

**Good examples:**
- "What's the best CRM for small e-commerce businesses with limited budget?"
- "I need a project management tool that integrates with Slack and has time tracking - any recommendations?"
- "Compare Asana vs Monday.com for marketing teams of 10-15 people"
- "Looking for alternatives to HubSpot that are more affordable for startups"
- "How do I set up automated email campaigns for SaaS onboarding?"
- "Which SEO tool should I use if I'm already using Ahrefs but need better content optimization?"

**Bad examples (do not write prompts like these):**
- "What is CRM?" (too generic, no buying intent)
- "History of project management tools" (academic, no intent)
- "CRM software" (not a question, not natural)
- "Explain customer relationship management" (educational only)
- "Marketing automation tools list" (not conversational)

## Topic Generation Guidelines

**Topic Selection Criteria:**
- Focus on the company's core products/services
- Include industry-specific use cases
- Cover comparison scenarios with competitors
- Address common pain points the company solves
- Include implementation/how-to topics

**Topic Structure:**
Each topic should represent a distinct category where the company should appear in AI search results.

**Topic Name Examples:**
- "Project Management Solutions"
- "E-commerce Analytics Tools"
- "Customer Support Automation"
- "SEO Content Optimization"

**Competitor Identification:**
- List 3-5 direct competitors for each topic
- Use actual company domains (e.g., "hubspot.com", "salesforce.com")
- Focus on well-known brands that would appear in AI responses

---

## Prompt Generation Guidelines

**Focus on transactional prompts with high commercial intent.**

Prioritize prompts where users are actively looking to:
- **PURCHASE** a product or subscribe to a service
- **FIND TOOLS** to solve their immediate problem
- **COMPARE OPTIONS** to make a buying decision
- **GET RECOMMENDATIONS** for what to use/buy
- **LEARN HOW TO USE/IMPLEMENT** something specific for their business
- **DISCOVER ALTERNATIVES** to their current solution

Avoid:
- purely informational or educational queries with no commercial intent
- academic research questions
- vague "what is X" questions unless they have high buying intent

**Prompt Types (Ordered by Priority):**

1. **Recommendation (highest priority)** - Seeking suggestions
   - "What's the best tool for [specific use case] for [industry/company size]?"
   - "Recommend a solution for [specific problem] that integrates with [tool]"
   - "What should I use to [achieve specific outcome]?"

2. **Comparison (high priority)** - Making buying decisions
   - "Compare [Competitor A] vs [Competitor B] for [use case]"
   - "[Competitor] vs [Company Name]: which is better for [scenario]?"
   - "Best [category] tools for [industry]: comparison"

3. **Competitor/Alternatives (high priority)** - Actively shopping
   - "Best alternatives to [Competitor] for [use case]"
   - "[Competitor] alternatives for small businesses"
   - "Tools similar to [Competitor] but with [feature]"

4. **Non-branded (medium-high priority)** - High intent searches
   - "Best [category] tools for [specific use case]"
   - "How to [achieve goal] for [industry] using [solution type]"
   - "Top [number] [category] solutions for [company size]"

5. **Branded (medium priority)** - Mentions company name
   - "Is [Company Name] worth it for [use case]?"
   - "[Company Name] vs [Competitor]: which should I choose?"
   - "How does [Company Name] compare to competitors?"

6. **Informational (low priority, use sparingly)** - Educational, but with intent
   - "How to solve [specific problem] for [industry]" (with implied tool need)
   - "What features to look for in [category] tools"

**Prompt Writing Tips:**
- Write prompts as **natural, conversational questions** users would actually ask AI
- Use **human language**, not SEO keyword stuffing
- Include **specific context**: industry, company size, use case, pain point
- Make prompts **actionable** and **specific** (not vague or generic)
- Add **situational details**: "for remote teams", "with limited budget", "for e-commerce", etc.
- Vary prompt length and complexity (short + direct vs detailed + specific)

**Priority Assignment:**
- **High**: Core product/service prompts, high commercial intent
- **Medium**: Related use cases, educational content
- **Low**: Peripheral topics, awareness-stage queries

**Expected Visibility:**
- **High**: Branded queries, unique features
- **Medium**: Competitive queries, common use cases
- **Low**: Generic topics, highly competitive terms

---

### Distribution Guidelines

**Per Topic:**
- Exactly 5 prompts per topic
- At least 1 branded prompt per topic
- Mix of prompt types (not all the same type)
- Balance of priorities (not all high or all low)

**Overall:**
- Exactly 3 topics total (top 3 most relevant)
- Focus on company's strongest areas
- Include at least one comparison/competitor topic
- Cover the full customer journey (awareness → consideration → decision)

---

### Input for Generation

**Company Name:** ${c.companyName || 'Unknown'}

**Website URL:**
${c.formattedUrl}

**Domain:**
${c.domain}

**Scraped Content:**
${extractRelevantContent(c.scrapedContent, c.mode)}

**Generate topics only about this specific company and its website content.**
**Do not generate generic AI visibility topics unless they are directly relevant to this company's business.**
**Focus on topics that relate to ${c.companyName || 'the company'} and the products and services shown on ${c.formattedUrl}.**

---

${buildClosing(c)}`;
}
