'use client'

import Image from 'next/image'
import { platformLogo, platformName } from '@/lib/platforms'
import { getBrandFavicon, getFaviconUrl } from '@/lib/favicon'
import { Slide } from './Slide'
import type { Branding } from '../types'

// Slide 1: Title Slide
export function Slide1({ branding, brandName, brandDomain, includedSections }: {
  branding: Branding | null
  brandName: string
  brandDomain: string
  includedSections: string[]
}) {
  const sections = includedSections || ['ai_search']
  const isMultiSection = sections.length > 1
  const titleSuffix = isMultiSection ? 'Performance Report' : 'AI Visibility Snapshot'
  // Platform logos with ChatGPT in center (2 on left, ChatGPT, 2 on right)
  const platforms = ['claude', 'gemini', 'chatgpt', 'perplexity', 'google-ai-mode', 'google-ai-overview']
    .map((model) => ({ name: platformName(model), logo: platformLogo(model), model }))

  const chatGPTIndex = 2 // ChatGPT is now in the center
  const leftPlatforms = platforms.slice(0, chatGPTIndex) // Claude, Gemini
  const rightPlatforms = platforms.slice(chatGPTIndex + 1) // Perplexity, Google AI Mode, Google AI Overview
  
  // Calculate opacity for gradual fading (closer to center = higher opacity)
  const getOpacity = (index: number, total: number, side: 'left' | 'right') => {
    // Start from 0.4 and fade to 0.1
    const fadeSteps = total
    const opacityStep = (0.4 - 0.1) / fadeSteps
    return side === 'left' 
      ? 0.4 - (index * opacityStep)
      : 0.4 - ((total - index - 1) * opacityStep)
  }

  const brandFavicon = brandDomain 
    ? getFaviconUrl(brandDomain, 128) // Higher quality favicon
    : getBrandFavicon(brandName, brandDomain, 128)

  return (
    <Slide>
      <div className="relative h-full flex flex-col items-center justify-center font-sans">
          {/* Main Content - Centered */}
          <div className="flex flex-col items-center justify-center text-center space-y-2 sm:space-y-3 md:space-y-4 max-w-4xl mx-auto px-4 sm:px-6 md:px-8">
            {/* Presented By - Just before heading */}
            {branding?.organization_name && (
              <div className="flex items-center gap-1.5 sm:gap-2 mb-1 shrink-0">
                <span className="text-xs sm:text-sm text-muted-foreground font-medium">Presented by</span>
                {branding?.logo_url && (
                  <img src={branding.logo_url} alt="" className="size-4 sm:size-5 shrink-0 object-contain" />
                )}
                <span className="text-xs sm:text-sm text-foreground-secondary font-semibold">{branding.organization_name}</span>
              </div>
            )}

            {/* Heading with Brand Favicon + Brand Name + AI Visibility Snapshot */}
            <h1 className="text-xl sm:text-2xl md:text-3xl lg:text-4xl font-semibold text-foreground flex items-center justify-center gap-2 sm:gap-3 flex-wrap shrink-0">
              <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                <img
                  src={brandFavicon}
                  alt={brandName}
                  width={32}
                  height={32}
                  className="rounded-lg shrink-0 sm:w-10 sm:h-10 md:w-12 md:h-12"
                  style={{ objectFit: 'contain' }}
                  onError={(e) => {
                    e.currentTarget.src = '/default-favicon.svg'
                  }}
                />
                <span className="whitespace-nowrap">{brandName}</span>
              </div>
              <span className="whitespace-nowrap">{titleSuffix}</span>
            </h1>

            <p className="text-xs sm:text-sm text-foreground-secondary font-normal mx-auto px-2 sm:px-0 shrink-0" style={{ maxWidth: '650px' }}>
              {isMultiSection
                ? `A comprehensive performance report covering ${sections.map((s: string) => s.replace('_', ' ')).join(', ')} data.`
                : `A comprehensive overview of ${brandName}'s AI visibility, citations, and performance across AI-driven search platforms.`
              }
            </p>

          {/* AI Platform Logos - ChatGPT in center, others fading gradually */}
          <div className="flex items-center justify-center gap-1.5 sm:gap-2 md:gap-3 mt-2 sm:mt-3 md:mt-4 shrink-0">
            {/* Left side logos - gradual fading */}
            {leftPlatforms.map((platform, idx) => {
              const opacity = getOpacity(idx, leftPlatforms.length, 'left')
              return (
                <div 
                  key={idx} 
                  className="flex flex-col items-center gap-1 sm:gap-2 transition-opacity duration-300"
                  style={{ opacity }}
                >
                  <div className="w-8 h-8 sm:w-10 sm:h-10 md:w-12 md:h-12 rounded-full bg-background border border-border shadow-xs flex items-center justify-center p-1 sm:p-1.5 md:p-2">
                    <Image 
                      src={platform.logo} 
                      alt={platform.name} 
                      width={16}
                      height={16}
                      className="object-contain sm:w-5 sm:h-5 md:w-7 md:h-7" 
                    />
                  </div>
                </div>
              )
            })}
            
            {/* ChatGPT - Center, highlighted with pink */}
            <div className="flex flex-col items-center gap-1 sm:gap-2">
              <div 
                className="w-10 h-10 sm:w-12 sm:h-12 md:w-14 md:h-14 bg-background shadow-lg flex items-center justify-center p-1 sm:p-1.5 md:p-2 transition-all relative"
                style={{ 
                  borderRadius: 'var(--radius-xl)',
                  border: '2px solid var(--tone-pink-solid)',
                  boxShadow: '0 0 0 3px var(--tone-pink-ring)'
                }}
              >
                <Image 
                  src={platforms[chatGPTIndex].logo} 
                  alt="ChatGPT" 
                  width={24}
                  height={24}
                  className="object-contain sm:w-8 sm:h-8 md:w-9 md:h-9" 
                />
              </div>
            </div>

            {/* Right side logos - gradual fading */}
            {rightPlatforms.map((platform, idx) => {
              const opacity = getOpacity(idx, rightPlatforms.length, 'right')
              return (
                <div 
                  key={idx} 
                  className="flex flex-col items-center gap-1 sm:gap-2 transition-opacity duration-300"
                  style={{ opacity }}
                >
                  <div 
                    className="w-8 h-8 sm:w-10 sm:h-10 md:w-12 md:h-12 bg-background border border-border shadow-xs flex items-center justify-center p-1 sm:p-1.5 md:p-2"
                    style={{ borderRadius: 'var(--radius-xl)' }}
                  >
                    <Image 
                      src={platform.logo} 
                      alt={platform.name} 
                      width={16}
                      height={16}
                      className="object-contain sm:w-5 sm:h-5 md:w-7 md:h-7" 
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Created using Orchly.ai - Bottom Right */}
        <div className="absolute bottom-2 right-2 sm:bottom-3 sm:right-3 md:bottom-4 md:right-4 flex items-center gap-1 sm:gap-2 text-xs text-muted-foreground font-normal">
          <span className="hidden sm:inline">Created using</span>
          <a 
            href="https://orchly.ai" 
            target="_blank" 
            rel="noopener noreferrer"
            className="hover:opacity-80 transition-opacity"
          >
            <Image 
              src="/orchly-logo.svg" 
              alt="Orchly.ai" 
              width={60}
              height={15}
              className="h-3 w-auto sm:h-4 md:h-5 object-contain" 
            />
          </a>
        </div>
      </div>
    </Slide>
  )
}
