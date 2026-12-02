import { fileURLToPath } from 'node:url'

import nock from 'nock'
import ts from 'typescript'
import { afterEach, expect, test, vi } from 'vitest'
import { ZodError } from 'zod'

import { Transloadit } from '../../src/Transloadit.ts'

const origin = 'http://127.0.0.1:9'
const client = new Transloadit({ authKey: 'key', authSecret: 'secret', endpoint: origin })
const asset = {
  workspace: 'my-app',
  asset_id: 'A'.repeat(22),
  version_id: 'B'.repeat(21) + 'A',
  path: 'photos/renamed.jpg',
  size: 100,
  mime: 'image/jpeg',
  width: 800,
  height: 616,
}

afterEach(() => nock.cleanAll())

test.each([
  undefined,
  { version_id: asset.version_id },
])('retains placeholder metadata on native lookup (%j)', async (options) => {
  const enriched = { ...asset, thumbhash: 'WnU1pyAI9wiIh4hwj3CI+AiIcH/494cP', has_alpha: false }
  const request = nock(origin)
    .get(`/dam/assets/${asset.asset_id}`)
    .query(true)
    .reply(200, { ok: 'DAM_ASSET_FOUND', message: 'Found', asset: enriched })
  await expect(client.getStoredAsset(asset.asset_id, options)).resolves.toEqual(enriched)
  expect(request.isDone()).toBe(true)
})

test('native pages retain placeholders without losing an explicit opaque flag', async () => {
  const enriched = { ...asset, thumbhash: 'WnU1pyAI9wiIh4hwj3CI+AiIcH/494cP', has_alpha: false }
  nock(origin)
    .get('/dam/assets')
    .query(true)
    .reply(200, {
      ok: 'DAM_ASSETS_LISTED',
      message: 'Listed',
      workspace: asset.workspace,
      assets: [enriched],
      next_cursor: null,
    })
  await expect(client.listStoredAssets()).resolves.toMatchObject({ assets: [enriched] })
})

test('reads a pinned version without treating the saved path as its identity', async () => {
  const request = nock(origin)
    .get(`/dam/assets/${asset.asset_id}`)
    .query((query) => {
      const params = JSON.parse(String(query.params))
      return (
        params.auth.key === 'key' &&
        params.version_id === asset.version_id &&
        typeof query.signature === 'string'
      )
    })
    .reply(200, { ok: 'DAM_ASSET_FOUND', message: 'Found', asset })
  await expect(
    client.getStoredAsset(asset.asset_id, { version_id: asset.version_id }),
  ).resolves.toEqual(asset)
  expect(request.isDone()).toBe(true)
})

test('lists a bounded native metadata page, including Workspace context for an empty page', async () => {
  const request = nock(origin)
    .get('/dam/assets')
    .query((query) => {
      const params = JSON.parse(String(query.params))
      return params.prefix === 'photos/' && params.limit === 2 && params.cursor === 'photos/a.jpg'
    })
    .reply(200, {
      ok: 'DAM_ASSETS_LISTED',
      message: 'Listed',
      workspace: 'my-app',
      assets: [],
      next_cursor: null,
    })
  await expect(
    client.listStoredAssets({ prefix: 'photos/', limit: 2, cursor: 'photos/a.jpg' }),
  ).resolves.toMatchObject({ workspace: 'my-app', assets: [], next_cursor: null })
  expect(request.isDone()).toBe(true)
})

test.each([
  { search: '', sent: undefined },
  { search: null, sent: undefined },
  { search: 'cat', sent: 'cat' },
])('sends a filename search only when it has text ($search)', async ({ search, sent }) => {
  let params: Record<string, unknown> = {}
  const request = nock(origin)
    .get('/dam/assets')
    .query((query) => {
      params = JSON.parse(String(query.params))
      return true
    })
    .reply(200, {
      ok: 'DAM_ASSETS_LISTED',
      message: 'Listed',
      workspace: 'my-app',
      assets: [],
      next_cursor: null,
    })
  await expect(client.listStoredAssets({ prefix: 'photos/', search })).resolves.toMatchObject({
    assets: [],
  })
  expect(request.isDone()).toBe(true)
  expect(params).toMatchObject({ prefix: 'photos/', limit: 100 })
  expect(params.search).toBe(sent)
})

test('reads only the declared list options, including inherited ones', async () => {
  let params: Record<string, unknown> = {}
  const request = nock(origin)
    .get('/dam/assets')
    .query((query) => {
      params = JSON.parse(String(query.params))
      return true
    })
    .reply(200, {
      ok: 'DAM_ASSETS_LISTED',
      message: 'Listed',
      workspace: 'my-app',
      assets: [],
      next_cursor: null,
    })
  const read: string[] = []
  class PageOptions {
    search = ''
    get prefix(): string {
      read.push('prefix')
      return 'photos/'
    }
    get limit(): number {
      read.push('limit')
      return 7
    }
  }
  const options = Object.defineProperty(new PageOptions(), 'unrelated', {
    enumerable: true,
    get() {
      read.push('unrelated')
      return true
    },
  })

  await client.listStoredAssets(options)

  expect(request.isDone()).toBe(true)
  expect(params).toMatchObject({ prefix: 'photos/', limit: 7 })
  expect(params).not.toHaveProperty('search')
  expect(read).toEqual(['prefix', 'limit'])
})

test('lists with default options when none are given', async () => {
  let params: Record<string, unknown> = {}
  const request = nock(origin)
    .get('/dam/assets')
    .query((query) => {
      params = JSON.parse(String(query.params))
      return true
    })
    .reply(200, {
      ok: 'DAM_ASSETS_LISTED',
      message: 'Listed',
      workspace: 'my-app',
      assets: [],
      next_cursor: null,
    })

  await client.listStoredAssets(undefined)

  expect(request.isDone()).toBe(true)
  expect(params).toMatchObject({ prefix: '', limit: 100 })
})

test.each([
  [[]],
  [null],
])('rejects non-object list options before sending (%j)', async (options) => {
  // @ts-expect-error Exercise invalid options arriving from JavaScript callers.
  await expect(client.listStoredAssets(options)).rejects.toBeInstanceOf(ZodError)
})

test('accepts a null filename search in the public types', () => {
  const program = ts.createProgram(
    [
      fileURLToPath(new URL('../type-consumers/list-stored-assets.ts', import.meta.url)),
      fileURLToPath(new URL('../../src/alphalib/typings/json-to-ast.d.ts', import.meta.url)),
    ],
    {
      allowImportingTsExtensions: true,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ES2022,
      types: ['node'],
    },
  )
  const diagnostics = ts.getPreEmitDiagnostics(program)
  expect(
    ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: (fileName) => fileName,
      getCurrentDirectory: () => process.cwd(),
      getNewLine: () => '\n',
    }),
  ).toBe('')
})

test('rejects a filename search longer than 255 code points before sending', async () => {
  await expect(client.listStoredAssets({ search: 'x'.repeat(256) })).rejects.toThrow()
})

test('rejects malformed identifiers and unbounded page sizes before sending', async () => {
  await expect(client.getStoredAsset('../escape')).rejects.toThrow()
  await expect(client.getStoredAsset(asset.asset_id, { version_id: 'wrong' })).rejects.toThrow()
  await expect(client.listStoredAssets({ limit: 501 })).rejects.toThrow()
})

test('never silently substitutes the current version for a pinned lookup', async () => {
  nock(origin)
    .get(`/dam/assets/${asset.asset_id}`)
    .query(true)
    .reply(200, {
      ok: 'DAM_ASSET_FOUND',
      message: 'Found',
      asset: { ...asset, version_id: 'C'.repeat(21) + 'A' },
    })
  await expect(
    client.getStoredAsset(asset.asset_id, { version_id: asset.version_id }),
  ).rejects.toThrow(/requested Storage reference/)
})

test('refuses mixed-Workspace metadata from a catalog page', async () => {
  nock(origin)
    .get('/dam/assets')
    .query(true)
    .reply(200, {
      ok: 'DAM_ASSETS_LISTED',
      message: 'Listed',
      workspace: 'another-workspace',
      assets: [asset],
      next_cursor: null,
    })
  await expect(client.listStoredAssets()).rejects.toThrow(/Workspace/)
})

test('preserves the exact signed Storage URL and signature at a fixed time', () => {
  using clock = vi.spyOn(Date, 'now')
  clock.mockReturnValue(1_900_000_000_000)
  expect(client.getStoredAssetUrl(asset)).toBe(
    `https://my-app.tlcdn.com/builtin%2Fstorage-serve%400.0.3/${asset.asset_id}?auth_key=key&exp=1900000260000&v=${asset.version_id}&sig=sha256%3A3fc80e1cd33ccf28795210a38e4545776a160b75471ba2be53510d14456e1d0e`,
  )
})

test('signs original media and attachment delivery for an exact version without geometry', () => {
  const video = {
    ...asset,
    mime: 'video/mp4',
    path: 'album/été.mp4',
    width: undefined,
    height: undefined,
  }
  const inline = new URL(client.getStoredAssetUrl(video))
  expect(decodeURIComponent(inline.pathname)).toContain(
    `builtin/storage-serve@0.0.3/${video.asset_id}`,
  )
  expect(inline.searchParams.get('v')).toBe(video.version_id)
  expect(inline.searchParams.has('download')).toBe(false)
  const download = new URL(client.getStoredAssetUrl(video, { download: true }))
  expect(download.searchParams.get('download')).toBe('été.mp4')
  expect(download.searchParams.get('sig')).toBeTruthy()
  expect(() => client.getStoredAssetUrl(video, { download: 'bad\r\nHeader: yes' })).toThrow()
  expect(() => client.getStoredAssetUrl(video, { lifetimeMs: 0 })).toThrow()
  expect(() => client.getStoredAssetUrl(video, { lifetimeMs: 48 * 3600_000 + 1 })).toThrow()
})

test('moves by identity and returns the canonical moved record without a second read', async () => {
  const request = nock(origin)
    .patch(`/dam/assets/${asset.asset_id}`, (body) => {
      const encoded = String(body)
      const params = /name="params"\r\n\r\n([^\r\n]+)/.exec(encoded)?.[1]
      if (params === undefined) return false
      const parsed = JSON.parse(params)
      return (
        parsed.filename === 'renamed.jpg' &&
        parsed.destination_folder_id === null &&
        encoded.includes('name="signature"')
      )
    })
    .reply(200, { ok: 'DAM_ASSET_MOVED', message: 'Moved', asset })
  await expect(
    client.moveStoredAsset(asset.asset_id, {
      filename: 'renamed.jpg',
      destination_folder_id: null,
    }),
  ).resolves.toEqual(asset)
  expect(request.isDone()).toBe(true)
})

test('soft-deletes by identity and returns the deletion receipt', async () => {
  nock(origin).delete(`/dam/assets/${asset.asset_id}`).reply(200, {
    ok: 'DAM_ASSET_DELETED',
    message: 'Deleted',
    asset_id: asset.asset_id,
    deleted_at: '2026-09-17T12:00:00.000Z',
  })
  await expect(client.deleteStoredAsset(asset.asset_id)).resolves.toEqual({
    asset_id: asset.asset_id,
    deleted_at: '2026-09-17T12:00:00.000Z',
  })
})

/** The signed `auth` of a multipart Storage mutation. */
function formAuth(body: unknown): unknown {
  const params = /name="params"\r\n\r\n([^\r\n]+)/.exec(String(body))?.[1]
  return params === undefined ? undefined : JSON.parse(params).auth
}

test('signs every Storage request for its own method and path', async () => {
  const signedFor: unknown[] = []
  const queryAuth = (query: Record<string, unknown>) => {
    signedFor.push(JSON.parse(String(query.params)).auth)
    return true
  }
  const found = { ok: 'DAM_ASSET_FOUND', message: 'Found', asset }
  nock(origin).get(`/dam/assets/${asset.asset_id}`).query(queryAuth).reply(200, found)
  nock(origin).get('/dam/assets').query(queryAuth).reply(200, {
    ok: 'DAM_ASSETS_LISTED',
    message: 'Listed',
    workspace: asset.workspace,
    assets: [],
    next_cursor: null,
  })
  nock(origin)
    .patch(`/dam/assets/${asset.asset_id}`, (body) => signedFor.push(formAuth(body)) > 0)
    .reply(200, { ok: 'DAM_ASSET_MOVED', message: 'Moved', asset })
  nock(origin)
    .delete(`/dam/assets/${asset.asset_id}`, (body) => signedFor.push(formAuth(body)) > 0)
    .reply(200, {
      ok: 'DAM_ASSET_DELETED',
      message: 'Deleted',
      asset_id: asset.asset_id,
      deleted_at: '2026-09-17T12:00:00.000Z',
    })

  await client.getStoredAsset(asset.asset_id)
  await client.listStoredAssets({ prefix: 'photos/' })
  await client.moveStoredAsset(asset.asset_id, { filename: 'renamed.jpg' })
  await client.deleteStoredAsset(asset.asset_id)

  const assetPath = `/dam/assets/${asset.asset_id}`
  expect(signedFor).toEqual([
    expect.objectContaining({ key: 'key', method: 'GET', path: assetPath }),
    expect.objectContaining({ key: 'key', method: 'GET', path: '/dam/assets' }),
    expect.objectContaining({ key: 'key', method: 'PATCH', path: assetPath }),
    expect.objectContaining({ key: 'key', method: 'DELETE', path: assetPath }),
  ])
})

test('signs the path the API receives when the endpoint has a base path', async () => {
  const proxied = new Transloadit({
    authKey: 'key',
    authSecret: 'secret',
    endpoint: `${origin}/transloadit`,
  })
  const request = nock(origin)
    .get('/transloadit/dam/assets')
    .query((query) => JSON.parse(String(query.params)).auth.path === '/transloadit/dam/assets')
    .reply(200, {
      ok: 'DAM_ASSETS_LISTED',
      message: 'Listed',
      workspace: asset.workspace,
      assets: [],
      next_cursor: null,
    })
  await proxied.listStoredAssets()
  expect(request.isDone()).toBe(true)
})

test('leaves the method and path out of other signed requests', async () => {
  const request = nock(origin)
    .get('/bill/2026-11')
    .query((query) => {
      const { auth } = JSON.parse(String(query.params))
      return auth.key === 'key' && !('method' in auth) && !('path' in auth)
    })
    .reply(200, { ok: 'BILL_FOUND' })
  await client.getBill('2026-11')
  expect(request.isDone()).toBe(true)
})

test('rejects an empty move and identifiers before sending a mutation', async () => {
  await expect(client.moveStoredAsset(asset.asset_id, {})).rejects.toThrow()
  await expect(client.moveStoredAsset('../escape', { filename: 'photo.jpg' })).rejects.toThrow()
  await expect(client.moveStoredAsset(asset.asset_id, { filename: '../escape' })).rejects.toThrow()
  await expect(client.deleteStoredAsset('../escape')).rejects.toThrow()
})

test('refuses a mutation response for another asset', async () => {
  nock(origin)
    .patch(`/dam/assets/${asset.asset_id}`)
    .reply(200, {
      ok: 'DAM_ASSET_MOVED',
      message: 'Moved',
      asset: { ...asset, asset_id: 'C'.repeat(21) + 'A' },
    })
  await expect(client.moveStoredAsset(asset.asset_id, { filename: 'photo.jpg' })).rejects.toThrow(
    /requested Storage reference/,
  )
})
