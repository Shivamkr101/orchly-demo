/**
 * The Vercel API calls the AI-traffic middleware setup makes, with the customer's own API token.
 * It reads the project and sets one environment variable; it never deploys. The customer commits
 * the middleware to their repository, so their own build and deploy stay in charge of their site.
 */
import { errorMessage } from '@/lib/errors'

export interface VercelProject {
  id: string
  name: string
  link?: { production?: string }
}

export interface VercelEnvVar {
  id: string
  key: string
}

export class VercelClient {
  private apiToken: string
  private baseUrl = 'https://api.vercel.com'

  constructor(apiToken: string) {
    this.apiToken = apiToken
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.baseUrl}${endpoint}`, {
      ...options,
      headers: {
        'Authorization': `Bearer ${this.apiToken}`,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    })

    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Vercel API Error: ${response.status} - ${error}`)
    }

    return (await response.json()) as T
  }

  private withTeam(endpoint: string, teamId?: string): string {
    if (!teamId) return endpoint
    return `${endpoint}${endpoint.includes('?') ? '&' : '?'}teamId=${teamId}`
  }

  async validateToken(): Promise<{ valid: boolean; error?: string }> {
    try {
      await this.request('/v2/user')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: errorMessage(error) }
    }
  }

  getProject(projectId: string, teamId?: string): Promise<VercelProject> {
    return this.request(this.withTeam(`/v9/projects/${projectId}`, teamId))
  }

  setEnvironmentVariable(
    projectId: string,
    key: string,
    value: string,
    teamId?: string,
    target: string[] = ['production', 'preview', 'development'],
  ): Promise<unknown> {
    return this.request(this.withTeam(`/v10/projects/${projectId}/env`, teamId), {
      method: 'POST',
      body: JSON.stringify({ key, value, type: 'encrypted', target }),
    })
  }

  getEnvironmentVariables(projectId: string, teamId?: string): Promise<{ envs?: VercelEnvVar[] }> {
    return this.request(this.withTeam(`/v9/projects/${projectId}/env`, teamId))
  }

  deleteEnvironmentVariable(projectId: string, envId: string, teamId?: string): Promise<unknown> {
    return this.request(this.withTeam(`/v9/projects/${projectId}/env/${envId}`, teamId), { method: 'DELETE' })
  }
}
