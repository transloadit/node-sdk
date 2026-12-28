import type { TransloaditMcpServerOptions } from '../../src/server.ts'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ApiError, InconsistentResponseError, Transloadit } from '@transloadit/node'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createTransloaditMcpServer } from '../../src/server.ts'
import { buildServerCard } from '../../src/server-card.ts'
import { portalToolNames, toolMetadata } from '../../src/tool-metadata.ts'
import { parseToolPayload } from '../e2e/mcp-client.ts'

const portalId = `${'P'.repeat(21)}A`
const linkId = `${'L'.repeat(21)}A`

const portal = {
  id: portalId,
  title: 'Spring campaign',
  description: '',
  state: 'draft' as const,
  live: true,
  allow_downloads: false,
  expires_at: null,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
  revision: `${'R'.repeat(21)}A`,
  url: 'https://example.invalid/portals/spring',
  has_password: false,
  brand_name: null,
  accent: null,
  folders: [{ id: `${'D'.repeat(21)}A`, path: 'campaigns/spring', name: null, available: true }],
  files: [],
  more_files: false,
}

const link = {
  id: linkId,
  portal_id: portalId,
  permissions: { download: false, add: false, modify: false },
  role: 'consumer' as const,
  expires_at: null,
  created_at: '2026-12-01T10:05:00.000Z',
}

let client: Client | undefined

const connect = async (options: TransloaditMcpServerOptions): Promise<Client> => {
  const server = createTransloaditMcpServer(options)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'portal-tools', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return client
}

const selfHosted = { authKey: 'key', authSecret: 'secret', endpoint: 'http://127.0.0.1:9' }

afterEach(async () => {
  await client?.close()
  client = undefined
  vi.restoreAllMocks()
})

describe('File Library Portal tools', () => {
  it('are listed with descriptions that flag public links and the passwordless guard', async () => {
    const connected = await connect(selfHosted)
    const { tools } = await connected.listTools()
    const names = tools.map((tool) => tool.name)
    for (const name of portalToolNames) expect(names).toContain(name)

    for (const name of portalToolNames) {
      expect(toolMetadata[name].description, name).not.toMatch(/alpha|experimental|may change/i)
    }
    expect(toolMetadata.transloadit_update_portal.description).toContain('allow_passwordless')
    expect(toolMetadata.transloadit_create_portal_link.description).toMatch(/secret/)
    expect(toolMetadata.transloadit_create_portal_link.description).toContain('published Portal')
    expect(toolMetadata.transloadit_delete_portal.annotations.destructiveHint).toBe(true)
    expect(toolMetadata.transloadit_list_portals.annotations.readOnlyHint).toBe(true)
  })

  it('are not offered by the hosted server, whose tokens cannot carry the Portal scopes', async () => {
    const connected = await connect({
      resourceMetadataUrl: 'https://api2.transloadit.com/.well-known/oauth-protected-resource/mcp',
      upstreamSecret: 'test-upstream-secret',
    })
    const { tools } = await connected.listTools()
    expect(tools.map((tool) => tool.name)).not.toContain('transloadit_create_portal')

    const hostedCard = buildServerCard('/mcp', {
      resourceMetadataUrl: 'https://api2.transloadit.com/.well-known/oauth-protected-resource/mcp',
    })
    expect(hostedCard.tools.map((tool) => tool.name)).not.toContain('transloadit_create_portal')
    const selfHostedCard = buildServerCard('/mcp', selfHosted)
    expect(selfHostedCard.tools.map((tool) => tool.name)).toContain('transloadit_create_portal')
  })

  it('creates a Portal and points to publishing and sharing it', async () => {
    const create = vi.spyOn(Transloadit.prototype, 'createPortal').mockResolvedValue(portal)
    const connected = await connect(selfHosted)

    const result = await connected.callTool({
      name: 'transloadit_create_portal',
      arguments: { title: 'Spring campaign', folders: ['campaigns/spring'] },
    })

    expect(result.isError).toBeFalsy()
    expect(create).toHaveBeenCalledWith({ title: 'Spring campaign', folders: ['campaigns/spring'] })
    expect(parseToolPayload(result)).toMatchObject({
      status: 'ok',
      portal: { id: portalId, url: portal.url },
      next_steps: ['transloadit_update_portal', 'transloadit_create_portal_link'],
    })
  })

  it('passes the passwordless opt-in through only when the caller sets it', async () => {
    const update = vi
      .spyOn(Transloadit.prototype, 'updatePortal')
      .mockResolvedValue({ ...portal, state: 'published' })
    const connected = await connect(selfHosted)

    await connected.callTool({
      name: 'transloadit_update_portal',
      arguments: { portal_id: portalId, state: 'published', allow_passwordless: true },
    })
    expect(update).toHaveBeenCalledWith(portalId, {
      state: 'published',
      allow_passwordless: true,
    })

    const refused = await connected.callTool({
      name: 'transloadit_update_portal',
      arguments: { portal_id: portalId, state: 'published', allow_passwordless: false },
    })
    expect(refused.isError).toBe(true)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('reports API refusals with their code and a recovery hint', async () => {
    vi.spyOn(Transloadit.prototype, 'updatePortal').mockRejectedValue(
      new ApiError({
        body: {
          error: 'DAM_PORTAL_REVISION_CONFLICT',
          message: 'The Portal changed since you read it.',
        },
      }),
    )
    const connected = await connect(selfHosted)

    const result = await connected.callTool({
      name: 'transloadit_update_portal',
      arguments: { portal_id: portalId, title: 'New title', revision: portal.revision },
    })

    expect(result.isError).toBe(true)
    expect(parseToolPayload(result)).toMatchObject({
      status: 'error',
      errors: [
        {
          code: 'DAM_PORTAL_REVISION_CONFLICT',
          hint: 'Read the Portal again and retry with its current revision.',
        },
      ],
    })
  })

  it('says a write may have been applied when its response cannot be read', async () => {
    vi.spyOn(Transloadit.prototype, 'createPortalLink').mockRejectedValue(
      new InconsistentResponseError('The API returned an unexpected Portal response'),
    )
    const connected = await connect(selfHosted)

    const result = await connected.callTool({
      name: 'transloadit_create_portal_link',
      arguments: { portal_id: portalId },
    })

    expect(result.isError).toBe(true)
    const payload = parseToolPayload(result) as { errors: { code: string; hint: string }[] }
    expect(payload.errors[0]?.code).toBe('mcp_portal_unexpected_response')
    expect(payload.errors[0]?.hint).toMatch(/may have been applied/)

    vi.spyOn(Transloadit.prototype, 'listPortals').mockRejectedValue(
      new InconsistentResponseError('The API returned an unexpected Portal response'),
    )
    const listed = await connected.callTool({ name: 'transloadit_list_portals', arguments: {} })
    const listPayload = parseToolPayload(listed) as { errors: { code: string; hint: string }[] }
    expect(listPayload.errors[0]?.code).toBe('mcp_portal_unexpected_response')
    expect(listPayload.errors[0]?.hint).not.toMatch(/may have been applied/)
  })

  it('maps a missing Portal scope to the configured-key scope error', async () => {
    const rejection = new ApiError({
      body: { error: 'INSUFFICIENT_AUTH_SCOPE', message: 'Missing scope dam_portals:read.' },
    })
    Object.assign(rejection, { cause: { response: { statusCode: 403 } } })
    vi.spyOn(Transloadit.prototype, 'listPortals').mockRejectedValue(rejection)
    const connected = await connect(selfHosted)

    const result = await connected.callTool({ name: 'transloadit_list_portals', arguments: {} })

    expect(result.isError).toBe(true)
    expect(parseToolPayload(result)).toMatchObject({
      errors: [{ code: 'mcp_insufficient_scope' }],
    })
  })

  it('warns that a new guest link url is a secret', async () => {
    const create = vi
      .spyOn(Transloadit.prototype, 'createPortalLink')
      .mockResolvedValue({ link, url: 'https://example.invalid/portals/spring?link=secret' })
    const connected = await connect(selfHosted)

    const result = await connected.callTool({
      name: 'transloadit_create_portal_link',
      arguments: { portal_id: portalId, download: true },
    })

    expect(create).toHaveBeenCalledWith(portalId, { download: true })
    expect(parseToolPayload(result)).toMatchObject({
      status: 'ok',
      link: { id: linkId },
      url: 'https://example.invalid/portals/spring?link=secret',
      warnings: [{ code: 'mcp_portal_link_secret' }],
      next_steps: ['transloadit_revoke_portal_link'],
    })
  })

  it('lists, reads, adds files to, revokes links of and deletes Portals', async () => {
    vi.spyOn(Transloadit.prototype, 'listPortals').mockResolvedValue({
      portals: [portal],
      next_cursor: null,
    })
    vi.spyOn(Transloadit.prototype, 'getPortal').mockResolvedValue(portal)
    const addFiles = vi
      .spyOn(Transloadit.prototype, 'addPortalFiles')
      .mockResolvedValue({ added: 1, duplicates: 0, portal })
    vi.spyOn(Transloadit.prototype, 'listPortalLinks').mockResolvedValue([link])
    vi.spyOn(Transloadit.prototype, 'revokePortalLink').mockResolvedValue({ link_id: linkId })
    const remove = vi
      .spyOn(Transloadit.prototype, 'deletePortal')
      .mockResolvedValue({ portal_id: portalId })
    const connected = await connect(selfHosted)

    const call = async (name: string, args: Record<string, unknown>) =>
      parseToolPayload(await connected.callTool({ name, arguments: args }))

    expect(await call('transloadit_list_portals', {})).toMatchObject({
      portals: [{ id: portalId }],
      next_cursor: null,
    })
    expect(await call('transloadit_get_portal', { portal_id: portalId })).toMatchObject({
      portal: { id: portalId },
    })
    expect(
      await call('transloadit_add_portal_files', { portal_id: portalId, files: ['a.pdf'] }),
    ).toMatchObject({ added: 1, duplicates: 0 })
    expect(addFiles).toHaveBeenCalledWith(portalId, { files: ['a.pdf'] })
    expect(await call('transloadit_list_portal_links', { portal_id: portalId })).toMatchObject({
      links: [{ id: linkId }],
    })
    expect(
      await call('transloadit_revoke_portal_link', { portal_id: portalId, link_id: linkId }),
    ).toMatchObject({ status: 'ok', link_id: linkId })
    expect(await call('transloadit_delete_portal', { portal_id: portalId })).toMatchObject({
      status: 'ok',
      portal_id: portalId,
    })
    expect(remove).toHaveBeenCalledWith(portalId, { revision: undefined })
  })

  it('rejects malformed Portal IDs before calling the API', async () => {
    const get = vi.spyOn(Transloadit.prototype, 'getPortal')
    const connected = await connect(selfHosted)

    const result = await connected.callTool({
      name: 'transloadit_get_portal',
      arguments: { portal_id: '../templates' },
    })

    expect(result.isError).toBe(true)
    expect(get).not.toHaveBeenCalled()
  })
})
