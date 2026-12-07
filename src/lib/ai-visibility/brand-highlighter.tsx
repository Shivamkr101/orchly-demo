import React from 'react'
import type { Components, ExtraProps } from 'react-markdown'

const BRAND_COLORS = [
  { bg: '#EFF6FF', border: '#BFDBFE', text: '#1E40AF' }, // Blue
  { bg: '#F0FDF4', border: '#BBF7D0', text: '#15803D' }, // Green
  { bg: '#FEF3C7', border: '#FDE68A', text: '#92400E' }, // Amber
  { bg: '#F3E8FF', border: '#E9D5FF', text: '#6B21A8' }, // Purple
  { bg: '#FCE7F3', border: '#FBCFE8', text: '#9F1239' }, // Pink
  { bg: '#E0F2FE', border: '#BAE6FD', text: '#075985' }, // Sky
  { bg: '#FEE2E2', border: '#FECACA', text: '#991B1B' }, // Red
  { bg: '#ECFDF5', border: '#A7F3D0', text: '#065F46' }, // Emerald
]

type BrandColor = typeof BRAND_COLORS[0]

/** Brand rows come in several shapes; `nameKey` names the field that holds the display name. */
function nameOf(brand: object, nameKey: string): string {
  const v = (brand as Record<string, unknown>)[nameKey]
  return typeof v === 'string' ? v : ''
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function buildBrandColorMap(brands: readonly object[], nameKey = 'brand_name'): Map<string, BrandColor> {
  const colorMap = new Map<string, BrandColor>()
  const uniqueNames = [...new Set(brands.map(b => nameOf(b, nameKey).toLowerCase()).filter(Boolean))]
  uniqueNames.forEach((name, i) => {
    colorMap.set(name, BRAND_COLORS[i % BRAND_COLORS.length])
  })
  return colorMap
}

function processTextWithBrands(
  text: string,
  brands: readonly object[],
  colorMap: Map<string, BrandColor>,
  nameKey = 'brand_name'
): React.ReactNode {
  // Longest names first, so "Acme Cloud" wins over "Acme" where both match.
  const sortedNames = brands.map(b => nameOf(b, nameKey)).sort((a, b) => b.length - a.length)

  const replacements: { start: number; end: number; name: string }[] = []

  sortedNames.forEach(name => {
    if (!name) return

    const regex = new RegExp(`\\b${escapeRegex(name)}\\b`, 'gi')
    let match
    while ((match = regex.exec(text)) !== null) {
      const start = match.index
      const end = start + match[0].length
      const overlaps = replacements.some(r =>
        (start >= r.start && start < r.end) || (end > r.start && end <= r.end)
      )
      if (!overlaps) {
        replacements.push({ start, end, name })
      }
    }
  })

  replacements.sort((a, b) => a.start - b.start)

  if (replacements.length === 0) return text

  const result: React.ReactNode[] = []
  let lastIndex = 0

  replacements.forEach((replacement, idx) => {
    if (replacement.start > lastIndex) {
      result.push(text.substring(lastIndex, replacement.start))
    }

    const brandName = replacement.name.toLowerCase()
    const color = colorMap.get(brandName) || BRAND_COLORS[0]

    result.push(
      <span
        key={`brand-${idx}-${replacement.start}`}
        className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium mx-0.5"
        style={{
          backgroundColor: color.bg,
          borderColor: color.border,
          color: color.text,
          border: '1px solid',
        }}
      >
        {text.substring(replacement.start, replacement.end)}
      </span>
    )

    lastIndex = replacement.end
  })

  if (lastIndex < text.length) {
    result.push(text.substring(lastIndex))
  }

  return result
}

function highlightBrandsInChildren(
  children: React.ReactNode,
  brands: readonly object[],
  colorMap: Map<string, BrandColor>,
  nameKey = 'brand_name'
): React.ReactNode {
  if (!brands || brands.length === 0 || !children) return children

  if (typeof children === 'string') {
    return processTextWithBrands(children, brands, colorMap, nameKey)
  }

  if (Array.isArray(children)) {
    return children.map((child, idx) => {
      if (typeof child === 'string') {
        return <React.Fragment key={idx}>{processTextWithBrands(child, brands, colorMap, nameKey)}</React.Fragment>
      }
      return child
    })
  }

  return children
}

type LinkProps = React.ComponentPropsWithoutRef<'a'> & ExtraProps

export function createMarkdownBrandComponents(
  brands: readonly object[],
  colorMap: Map<string, BrandColor>,
  nameKey = 'brand_name',
  existingAComponent?: React.ComponentType<{ href?: string; children?: React.ReactNode }>
): Components {
  const highlight = (children: React.ReactNode) => highlightBrandsInChildren(children, brands, colorMap, nameKey)

  return {
    p: ({ node: _node, children, ...props }) => <p {...props}>{highlight(children)}</p>,
    li: ({ node: _node, children, ...props }) => <li {...props}>{highlight(children)}</li>,
    strong: ({ node: _node, children, ...props }) => <strong {...props}>{highlight(children)}</strong>,
    em: ({ node: _node, children, ...props }) => <em {...props}>{highlight(children)}</em>,
    a: ({ node: _node, children, href, ...props }: LinkProps) => {
      const highlighted = highlight(children)
      if (existingAComponent) {
        const Existing = existingAComponent
        return <Existing href={href}>{highlighted}</Existing>
      }
      return <a href={href} {...props} target="_blank" rel="noopener noreferrer" className="text-foreground hover:text-interactive hover:underline">{highlighted}</a>
    },
  }
}
