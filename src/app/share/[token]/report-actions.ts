'use client'

/**
 * The report's actions: share it to a network or by email, and download it as one PDF rendered on
 * the server.
 */
import { useState } from 'react'
import { toast } from '@/components/ui/toast'
import { errorMessage } from '@/lib/errors'
import type { ReportData, ShareTarget } from './types'

const POPUP_FEATURES = 'toolbar=0,menubar=0,location=0,status=0,scrollbars=1,resizable=1'

function openCentered(url: string, name: string, width: number, height: number) {
  const left = (window.screen.width - width) / 2
  const top = (window.screen.height - height) / 2
  window.open(url, name, `width=${width},height=${height},left=${left},top=${top},${POPUP_FEATURES}`)
}

export function shareReport(type: ShareTarget, reportData: ReportData | null) {
  const reportUrl = window.location.href
  const brandName = reportData?.workspace?.primary_brand_name || 'AI Visibility'
  const shareText = `Discover ${brandName}'s AI Visibility Report`
  const shareTextWithUrl = `${shareText} ${reportUrl}`

  if (type === 'copy') {
    navigator.clipboard.writeText(shareTextWithUrl)
    toast("Link copied", { description: "Report link copied to clipboard", duration: 3000 })
  } else if (type === 'linkedin') {
    // LinkedIn takes only the URL; it does not pre-fill text.
    openCentered(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(reportUrl)}&mini=true`, 'LinkedIn Share', 600, 500)
  } else if (type === 'twitter') {
    openCentered(`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareTextWithUrl)}`, 'Twitter Share', 600, 400)
  } else if (type === 'email') {
    const subject = encodeURIComponent(`${brandName} AI Visibility Report`)
    const body = encodeURIComponent(`${shareText}:\n\n${reportUrl}`)
    window.location.href = `mailto:?subject=${subject}&body=${body}`
  }
}

/** The download name from Content-Disposition, always ending in .pdf. */
function pdfFilename(contentDisposition: string | null): string {
  let filename = 'Orchly-AI-Visibility-Report.pdf'
  const match = contentDisposition?.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/i)
  if (match?.[1]) filename = match[1].replace(/^["']|["']$/g, '')
  filename = filename.trim()
  if (!filename.toLowerCase().endsWith('.pdf')) filename = filename.replace(/\.pdf_?$/i, '') + '.pdf'
  return filename
}

/** The error the PDF route answered with: its JSON message, else the start of its text. */
async function pdfError(response: Response): Promise<string> {
  const text = await response.text().catch(() => '')
  try {
    const data: { message?: string; error?: string } = JSON.parse(text)
    return data.message || data.error || 'Failed to generate PDF'
  } catch {
    return text ? text.substring(0, 200) : 'Failed to generate PDF'
  }
}

/** Download the whole report as a PDF, with a progress estimate while the server renders it. */
export function useReportPdf(token: string, reportData: ReportData | null) {
  const [downloadingPDF, setDownloadingPDF] = useState(false)
  const [pdfProgress, setPdfProgress] = useState(0)

  const handleDownloadPDF = async () => {
    if (!reportData) return
    setDownloadingPDF(true)
    setPdfProgress(0)
    // The server sends no progress, so the bar estimates from elapsed time against about two
    // minutes, held at 85% until the file arrives.
    const startTime = Date.now()
    const estimatedTotalTime = 120000
    const progressInterval = setInterval(() => {
      const elapsed = Date.now() - startTime
      setPdfProgress(Math.floor(Math.min((elapsed / estimatedTotalTime) * 85, 85)))
    }, 500)

    try {
      const response = await fetch(`${window.location.origin}/api/shared-reports/${token}/pdf`)
      if (!response.ok) {
        clearInterval(progressInterval)
        setPdfProgress(0)
        throw new Error(await pdfError(response))
      }
      const contentType = response.headers.get('content-type')
      if (!contentType || !contentType.includes('application/pdf')) {
        throw new Error('Server returned non-PDF response. Please check server logs.')
      }

      clearInterval(progressInterval)
      setPdfProgress(90)
      const blob = await response.blob()
      if (blob.size === 0) {
        setPdfProgress(0)
        throw new Error('Generated PDF is empty. Please try again.')
      }
      setPdfProgress(100)

      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = pdfFilename(response.headers.get('Content-Disposition'))
      a.type = 'application/pdf'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      window.URL.revokeObjectURL(url)

      toast("PDF Downloaded", { description: "Your report has been downloaded successfully.", duration: 5000 })
      // The bar stays full for a moment so the finish is visible.
      setTimeout(() => setPdfProgress(0), 2000)
    } catch (error) {
      clearInterval(progressInterval)
      setPdfProgress(0)
      toast.error("PDF Generation Failed", { description: errorMessage(error, "An error occurred while generating the PDF. Please try again."), duration: 10000 })
    } finally {
      setDownloadingPDF(false)
    }
  }

  return { downloadingPDF, pdfProgress, handleDownloadPDF }
}
