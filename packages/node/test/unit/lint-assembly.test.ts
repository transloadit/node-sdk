import { describe, expect, it, vi } from 'vitest'

import { assemblyInstructionsSchema } from '../../src/alphalib/types/template.ts'
import { lintAssemblyInstructions } from '../../src/lintAssemblyInstructions.ts'

describe('lintAssemblyInstructions', () => {
  it.each([
    undefined,
    14,
  ])('shares the schema pass for storage and diagnostics (%s)', async (notifyUrl) => {
    const validate = vi.spyOn(assemblyInstructionsSchema, 'safeParse')
    const { result, schemaPasses } = await lintAssemblyInstructions({
      assemblyInstructions: JSON.stringify({
        notify_url: notifyUrl,
        steps: {
          ':original': { robot: '/upload/handle' },
          stored: { robot: '/transloadit/store', use: ':original' },
        },
      }),
      fatal: 'warning',
    })
      .then((result) => ({ result, schemaPasses: validate.mock.calls.length }))
      .finally(() => validate.mockRestore())
    expect(schemaPasses).toBe(1)
    expect(result.success).toBe(notifyUrl === undefined)
    if (notifyUrl !== undefined) {
      expect(result.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'schema-violation' })]),
      )
    }
  })

  it('recognizes a storage Step whose name is a JSON property', async () => {
    const result = await lintAssemblyInstructions({
      assemblyInstructions: JSON.stringify({
        steps: {
          ':original': { robot: '/upload/handle' },
          ['__proto__']: { robot: '/transloadit/store', use: ':original' },
        },
      }),
      fatal: 'warning',
    })
    expect(result.success).toBe(true)
    expect(result.issues).toEqual([])
  })

  it('stops auto-fixes when the normalized document exceeds its work limit', async () => {
    const assemblyInstructions = `{"steps":{
":original":{"robot":"/upload/handle"},
"resize":{"robot":"/image/resize","width":10},
"stored":{"robot":"/transloadit/store","use":":original","use":":original"}
}}`
    const maxLintBytes = Buffer.byteLength(assemblyInstructions)
    const parse = vi.spyOn(JSON, 'parse')
    const stringify = vi.spyOn(JSON, 'stringify')
    const { result, oversizedParses, oversizedSerializations } = await lintAssemblyInstructions({
      assemblyInstructions,
      maxLintBytes,
      fix: true,
    })
      .then((result) => ({
        result,
        oversizedParses: parse.mock.calls.filter(
          ([source]) => source.includes('"resize"') && Buffer.byteLength(source) > maxLintBytes,
        ).length,
        oversizedSerializations: stringify.mock.results.filter(
          ({ value }) =>
            typeof value === 'string' &&
            value.includes('"resize"') &&
            Buffer.byteLength(value) > maxLintBytes,
        ).length,
      }))
      .finally(() => {
        parse.mockRestore()
        stringify.mockRestore()
      })
    expect(oversizedParses).toBe(0)
    expect(oversizedSerializations).toBe(0)
    expect(result).toMatchObject({ success: false, workLimitExceeded: true })
    expect(result.fixedInstructions).toBeUndefined()
  })

  it('counts formatted fix bytes including Unicode and escaped JSON strings', async () => {
    const assemblyInstructions = JSON.stringify({
      fields: { 'greeting"': ['你好', 'a\tb', null, true, { emoji: '👋' }] },
      steps: {
        ':original': { robot: '/upload/handle' },
        resize: { robot: '/image/resize', width: 100 },
        stored: { robot: '/transloadit/store', use: ':original' },
      },
    })
    const options = { assemblyInstructions, fix: true }
    const unbounded = await lintAssemblyInstructions(options)
    if (!unbounded.fixedInstructions) throw new Error('Expected fixed Instructions')
    const maxLintBytes = Buffer.byteLength(unbounded.fixedInstructions)
    expect(await lintAssemblyInstructions({ ...options, maxLintBytes })).toEqual(unbounded)
    expect(
      await lintAssemblyInstructions({ ...options, maxLintBytes: maxLintBytes - 1 }),
    ).toMatchObject({
      workLimitExceeded: true,
      success: false,
    })
  })

  it('accepts document extraction without errors or warnings', async () => {
    const result = await lintAssemblyInstructions({
      assemblyInstructions: {
        steps: {
          imported: { robot: '/http/import', url: 'https://example.com/document.pdf' },
          extracted: { robot: '/document/extract', use: 'imported' },
          stored: { robot: '/s3/store', use: 'extracted', credentials: 's3-credentials' },
        },
      },
      fatal: 'warning',
    })

    expect(result.success).toBe(true)
    expect(result.issues).toEqual([])
  })

  it.each([
    'resize',
    ['resize'],
    [{ name: 'resize' }],
    { steps: 'resize' },
    { steps: ['resize'] },
    { steps: [{ name: 'resize' }] },
  ])('does not create a cycle when fixing input before a dependent metadata request %j', async (use) => {
    const result = await lintAssemblyInstructions({
      assemblyInstructions: JSON.stringify({
        steps: {
          resize: { robot: '/image/resize' },
          request: {
            robot: '/http/request',
            url: 'https://example.com/hook',
            payload: 'metadata',
            use,
          },
          imported: { robot: '/http/import', url: 'https://example.com/image.png' },
          stored: { robot: '/transloadit/store', use: 'request' },
        },
      }),
      fix: true,
    })
    expect(result.fixedInstructions).toBeDefined()
    expect(JSON.parse(result.fixedInstructions ?? '{}')).toMatchObject({
      steps: { resize: { use: 'imported' }, request: { use } },
    })
    expect(result.issues.filter((issue) => issue.type === 'error')).toEqual([])
  })

  describe.each([undefined, 'none', 'metadata'])('/http/request payload %s', (payload) => {
    it.each([undefined, [], { steps: [] }])('accepts an empty input %j', async (use) => {
      const result = await lintAssemblyInstructions({
        assemblyInstructions: {
          steps: {
            request: {
              robot: '/http/request',
              url: 'https://example.com/hook',
              ...(payload === undefined ? {} : { payload }),
              ...(use === undefined ? {} : { use }),
            },
            stored: { robot: '/transloadit/store', use: 'request' },
          },
        },
        fatal: 'warning',
      })
      expect(result.issues).toEqual([])
      expect(result.success).toBe(true)
    })
  })

  describe.each(['file', 'files', '${fields.payload}'])('/http/request payload %s', (payload) => {
    it.each([
      { use: undefined, code: 'missing-use' },
      { use: [], code: 'empty-use-array' },
      { use: { steps: [] }, code: 'empty-use-array' },
    ])('requires input for $code', async ({ use, code }) => {
      const result = await lintAssemblyInstructions({
        assemblyInstructions: {
          steps: {
            request: {
              robot: '/http/request',
              url: 'https://example.com/hook',
              payload,
              ...(use === undefined ? {} : { use }),
            },
            stored: { robot: '/transloadit/store', use: 'request' },
          },
        },
      })
      expect(result.success).toBe(false)
      expect(result.issues.map((issue) => issue.code).sort()).toEqual(
        [code, 'missing-input'].sort(),
      )
    })

    it('accepts referenced files', async () => {
      const result = await lintAssemblyInstructions({
        assemblyInstructions: {
          steps: {
            imported: { robot: '/http/import', url: 'https://example.com/input.jpg' },
            request: {
              robot: '/http/request',
              url: 'https://example.com/hook',
              payload,
              use: 'imported',
            },
            stored: { robot: '/transloadit/store', use: 'request' },
          },
        },
        fatal: 'warning',
      })
      expect(result.issues).toEqual([])
      expect(result.success).toBe(true)
    })
  })

  it('accepts recursive Storage folder imports from the canonical Robot schema', async () => {
    const result = await lintAssemblyInstructions({
      assemblyInstructions: {
        steps: {
          imported: { robot: '/transloadit/import', path: 'photos/', recursive: true },
          stored: { robot: '/transloadit/store', use: 'imported', path: 'copies/${file.url_name}' },
        },
      },
    })
    expect(result.success, JSON.stringify(result.issues)).toBe(true)
    expect(result.issues.filter((issue) => issue.type === 'error')).toEqual([])
  })

  it('wraps steps-only input and respects fatal level', async () => {
    const result = await lintAssemblyInstructions({
      assemblyInstructions: {},
    })

    const codes = result.issues.map((issue) => issue.code)
    expect(codes).toContain('empty-steps')
    expect(codes).not.toContain('missing-steps')
    expect(result.success).toBe(true)

    const fatalResult = await lintAssemblyInstructions({
      assemblyInstructions: {},
      fatal: 'warning',
    })
    expect(fatalResult.success).toBe(false)
  })

  it('throws when template forbids steps override', async () => {
    await expect(
      lintAssemblyInstructions({
        assemblyInstructions: {
          resize: {
            robot: '/image/resize',
            use: ':original',
          },
        },
        template: {
          allow_steps_override: false,
          steps: {
            store: {
              robot: '/s3/store',
              use: ':original',
            },
          },
        },
      }),
    ).rejects.toThrow('TEMPLATE_DENIES_STEPS_OVERRIDE')
  })

  it('keeps top-level fields when fixing invalid steps type', async () => {
    const result = await lintAssemblyInstructions({
      assemblyInstructions: {
        steps: [],
        fields: {
          user_id: '123',
        },
      },
      fix: true,
    })

    const fixed = JSON.parse(result.fixedInstructions ?? '{}') as {
      fields?: { user_id?: string }
      steps?: unknown
    }

    expect(fixed.fields?.user_id).toBe('123')
    expect(fixed.steps).toEqual({})
  })

  it('warns when no storage robot is used', async () => {
    const result = await lintAssemblyInstructions({
      assemblyInstructions: {
        ':original': { robot: '/upload/handle' },
        resize: { robot: '/image/resize', use: ':original', width: 100, height: 100 },
      },
    })

    const codes = result.issues.map((issue) => issue.code)
    expect(codes).toContain('no-storage')
  })

  it('flags undefined steps in use object string form', async () => {
    const result = await lintAssemblyInstructions({
      assemblyInstructions: {
        ':original': { robot: '/upload/handle' },
        resize: {
          robot: '/image/resize',
          use: { steps: 'missing' },
          width: 100,
          height: 100,
        },
      },
    })

    const codes = result.issues.map((issue) => issue.code)
    expect(codes).toContain('undefined-step')
  })

  it('hydrates smart-cdn robot errors with the robot name', async () => {
    const result = await lintAssemblyInstructions({
      assemblyInstructions: {
        steps: {
          ':original': { robot: '/upload/handle' },
          serve: { robot: '/file/serve', use: ':original' },
          hash: { robot: '/file/hash', use: ':original' },
        },
      },
    })

    const issues = result.issues.filter((item) => item.code === 'smart-cdn-robot-not-allowed')
    expect(issues.length).toBeGreaterThan(0)
    for (const issue of issues) {
      if (issue.robot) {
        expect(issue.desc).toContain(issue.robot)
      }
    }
  })
})
