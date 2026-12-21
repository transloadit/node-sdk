import type { AssemblyResultEntryLike } from '../../../src/cli/resultFiles.ts'

import { EventEmitter, once } from 'node:events'
import fs from 'node:fs'
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Cli } from 'clipanion'
import nock from 'nock'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { tryCatch } from '../../../src/alphalib/tryCatch.ts'
import { AssembliesCreateCommand } from '../../../src/cli/commands/assemblies.ts'
import { intentCommands } from '../../../src/cli/intentCommands.ts'
import OutputCtl from '../../../src/cli/OutputCtl.ts'
import { Transloadit } from '../../../src/Transloadit.ts'

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]),
}))

const tempDirs: string[] = []

function mappedOutputPath(outputDir: string, inputPath: string): string {
  return path.join(outputDir, path.relative(process.cwd(), inputPath).replace(/^(\.\.\/)+/, ''))
}

async function fixture(results: Record<string, AssemblyResultEntryLike[]>): Promise<{
  inputPath: string
  outputDir: string
  run: (args?: string[], output?: string) => Promise<number>
  tempDir: string
}> {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'transloadit-download-layout-'))
  tempDirs.push(tempDir)
  const stepsPath = path.join(tempDir, 'steps.json')
  const inputPath = path.join(tempDir, 'inputs', 'logo.png')
  const outputDir = path.join(tempDir, 'out')
  await mkdir(path.dirname(inputPath))
  await writeFile(inputPath, 'input bytes')
  await writeFile(stepsPath, JSON.stringify({ output: { robot: '/file/filter' } }))
  vi.spyOn(Transloadit.prototype, 'createAssembly').mockResolvedValue({
    assembly_id: 'download-layout',
  })
  vi.spyOn(Transloadit.prototype, 'awaitAssemblyCompletion').mockResolvedValue({
    ok: 'ASSEMBLY_COMPLETED',
    results,
  })

  return {
    inputPath,
    outputDir,
    tempDir,
    run: async (args = [], output = `${outputDir}/`) =>
      await Cli.from([AssembliesCreateCommand]).run([
        'assemblies',
        'create',
        '--steps',
        stepsPath,
        '-o',
        output,
        ...args,
      ]),
  }
}

beforeEach(async () => {
  vi.stubEnv('TRANSLOADIT_KEY', 'key')
  vi.stubEnv('TRANSLOADIT_SECRET', 'secret')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(fs, 'fstatSync').mockReturnValue(await stat('/dev/null'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.doUnmock('node-watch')
  nock.cleanAll()
  nock.abortPendingRequests()
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

it.each([
  false,
  true,
])('skips newer directory outputs before starting an Assembly (directory input: %s)', async (directoryInput) => {
  const { inputPath, outputDir, run } = await fixture({
    resized: [{ name: 'logo.png', url: 'https://downloads.test/result' }],
  })
  const inputTime = new Date(Date.now() - 60_000)
  await utimes(inputPath, inputTime, inputTime)
  const args = ['-i', directoryInput ? path.dirname(inputPath) : inputPath]
  nock('https://downloads.test').get('/result').twice().reply(200, 'existing result')
  expect(await run(args)).toBe(0)
  vi.mocked(Transloadit.prototype.createAssembly).mockClear()

  expect(await run(args)).toBe(0)
  expect(Transloadit.prototype.createAssembly).not.toHaveBeenCalled()
  expect(
    await readFile(
      directoryInput ? path.join(outputDir, 'logo.png') : mappedOutputPath(outputDir, inputPath),
      'utf8',
    ),
  ).toBe('existing result')
  expect(await run([...args, '--reprocess-stale'])).toBe(0)
  expect(Transloadit.prototype.createAssembly).toHaveBeenCalledTimes(1)
})

it.each([
  false,
  true,
])('refreshes mapped outputs and resumes skipping after an input change (directory input: %s)', async (directoryInput) => {
  const { inputPath, outputDir, run } = await fixture({
    resized: [{ name: 'logo.png', url: 'https://downloads.test/result' }],
  })
  const args = ['-i', directoryInput ? path.dirname(inputPath) : inputPath]
  const outputPath = directoryInput
    ? path.join(outputDir, 'logo.png')
    : mappedOutputPath(outputDir, inputPath)
  nock('https://downloads.test')
    .get('/result')
    .reply(200, 'original result')
    .get('/result')
    .twice()
    .reply(200, 'updated result')
  expect(await run(args)).toBe(0)
  const outputTime = new Date(Date.now() - 60_000)
  await utimes(outputPath, outputTime, outputTime)
  await writeFile(inputPath, 'changed input')
  const inputTime = new Date(Date.now() - 30_000)
  await utimes(inputPath, inputTime, inputTime)

  expect(await run(args)).toBe(0)
  expect(await run(args)).toBe(0)
  expect(Transloadit.prototype.createAssembly).toHaveBeenCalledTimes(2)
  expect(await readFile(outputPath, 'utf8')).toBe('updated result')
  expect(await run([...args, '--reprocess-stale'])).toBe(0)
  expect(Transloadit.prototype.createAssembly).toHaveBeenCalledTimes(3)
  expect(await readdir(path.dirname(outputPath))).toEqual(['logo.png'])
})

it.each([
  { name: 'frame.jpg', bytes: 'JPEG bytes' },
  { name: 'clip.json', bytes: '{"words":[]}' },
])('saves converted video results with their own extension ($name)', async ({ name, bytes }) => {
  const { outputDir, run, tempDir } = await fixture({
    converted: [{ name, url: 'https://downloads.test/result' }],
  })
  const inputPath = path.join(tempDir, 'inputs', 'clip.mp4')
  await writeFile(inputPath, 'video bytes')
  nock('https://downloads.test').get('/result').reply(200, bytes)

  expect(await run(['-i', inputPath])).toBe(0)
  const mappedInput = mappedOutputPath(outputDir, inputPath)
  expect(await readFile(path.join(path.dirname(mappedInput), name), 'utf8')).toBe(bytes)
  await expect(stat(mappedInput)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps input and Step folders for type-changing multi-result downloads', async () => {
  const { outputDir, run, tempDir } = await fixture({
    thumbs: [{ name: 'frame.jpg', url: 'https://downloads.test/thumb' }],
    transcript: [{ name: 'clip.json', url: 'https://downloads.test/json' }],
  })
  const inputPath = path.join(tempDir, 'inputs', 'clip.mp4')
  await writeFile(inputPath, 'video bytes')
  nock('https://downloads.test')
    .get('/thumb')
    .reply(200, 'JPEG bytes')
    .get('/json')
    .reply(200, '{"words":[]}')

  expect(await run(['-i', inputPath])).toBe(0)
  const inputOutput = mappedOutputPath(outputDir, inputPath)
  const baseDir = path.join(path.dirname(inputOutput), 'clip')
  expect(await readFile(path.join(baseDir, 'thumbs', 'frame.jpg'), 'utf8')).toBe('JPEG bytes')
  expect(await readFile(path.join(baseDir, 'transcript', 'clip.json'), 'utf8')).toBe('{"words":[]}')
})

it('keeps per-input folders for multiple video thumbs inputs', async () => {
  const { inputPath, outputDir } = await fixture({
    thumbs: [{ name: 'frame.jpg', url: 'https://downloads.test/frame' }],
  })
  const secondInput = path.join(path.dirname(inputPath), 'second.mp4')
  await writeFile(secondInput, 'second video')
  nock('https://downloads.test').get('/frame').twice().reply(200, 'JPEG bytes')

  expect(
    await Cli.from(intentCommands).run([
      'video',
      'thumbs',
      '-i',
      inputPath,
      '-i',
      secondInput,
      '-o',
      `${outputDir}/`,
    ]),
  ).toBe(0)
  expect(await readFile(path.join(outputDir, 'logo', 'frame.jpg'), 'utf8')).toBe('JPEG bytes')
  expect(await readFile(path.join(outputDir, 'second', 'frame.jpg'), 'utf8')).toBe('JPEG bytes')
})

it.each(['URL', 'base64'])('omits staging folders from %s intent downloads', async (kind) => {
  const { outputDir } = await fixture({
    preview: [{ name: 'preview.png', url: 'https://downloads.test/preview' }],
  })
  const args =
    kind === 'URL'
      ? ['-i', 'https://inputs.test/source.pdf']
      : ['--input-base64', Buffer.from('PDF bytes').toString('base64')]
  if (kind === 'URL') nock('https://inputs.test').get('/source.pdf').reply(200, 'PDF bytes')
  nock('https://downloads.test').get('/preview').reply(200, 'PNG bytes')

  expect(
    await Cli.from(intentCommands).run(['preview', 'generate', ...args, '-o', `${outputDir}/`]),
  ).toBe(0)
  expect(await readdir(outputDir)).toEqual(['preview.png'])
  expect(await readFile(path.join(outputDir, 'preview.png'), 'utf8')).toBe('PNG bytes')
})

it('processes a watch change when an older download finishes during its output check', async () => {
  const { inputPath, outputDir } = await fixture({
    resized: [{ name: 'logo.png', url: 'https://downloads.test/result' }],
  })
  class FakeWatcher extends EventEmitter {
    close(): void {
      this.emit('close')
    }
  }
  const watcher = new FakeWatcher()
  let resolveWatcherReady: (() => void) | undefined
  const watcherReady = new Promise<void>((resolve) => {
    resolveWatcherReady = resolve
  })
  vi.doMock('node-watch', () => ({
    default: () => {
      resolveWatcherReady?.()
      return watcher
    },
  }))
  vi.resetModules()
  const { create } = await import('../../../src/cli/commands/assemblies.ts')
  let finishDownload: (() => void) | undefined
  const downloadBody = new Promise<string>((resolve) => {
    finishDownload = () => resolve('older result')
  })
  let resolveDownloadStarted: (() => void) | undefined
  const downloadStarted = new Promise<void>((resolve) => {
    resolveDownloadStarted = resolve
  })
  nock('https://downloads.test')
    .get('/result')
    .reply(200, async () => {
      resolveDownloadStarted?.()
      return await downloadBody
    })
    .get('/result')
    .reply(200, 'newer result')
  let resolveFirstCompletion: (() => void) | undefined
  const firstCompletion = new Promise<void>((resolve) => {
    resolveFirstCompletion = resolve
  })
  const output = new OutputCtl()
  vi.spyOn(output, 'debug').mockImplementation((message) => {
    if (String(message).startsWith('COMPLETED')) resolveFirstCompletion?.()
  })
  const originalStat = fs.promises.stat
  let changed = false
  vi.spyOn(fs.promises, 'stat').mockImplementation(async (target, ...args) => {
    const checkingChangedOutput = changed && target === mappedOutputPath(outputDir, inputPath)
    if (checkingChangedOutput) {
      finishDownload?.()
      await firstCompletion
    }
    const stats = await originalStat(target, ...args)
    if (checkingChangedOutput) setImmediate(() => watcher.close())
    return stats
  })

  const processing = create(output, new Transloadit({ authKey: 'key', authSecret: 'secret' }), {
    inputs: [inputPath],
    output: `${outputDir}/`,
    watch: true,
    stepsData: { resized: { robot: '/image/resize', use: ':original', width: 16 } },
  })
  await Promise.all([watcherReady, downloadStarted])
  await writeFile(inputPath, 'changed input')
  const inputTime = new Date(Date.now() - 30_000)
  await utimes(inputPath, inputTime, inputTime)
  changed = true
  watcher.emit('change', 'update', inputPath)

  expect((await processing).hasFailures).toBe(false)
  expect(Transloadit.prototype.createAssembly).toHaveBeenCalledTimes(2)
  expect(await readFile(mappedOutputPath(outputDir, inputPath), 'utf8')).toBe('newer result')
})

it('keeps every HLS playlist reference reachable from its downloaded playlist', async () => {
  const master = '#EXTM3U\nvariant/stream.m3u8\n'
  const variant = '#EXTM3U\n#EXTINF:1,\nsegment.ts\n#EXT-X-ENDLIST\n'
  const { inputPath, outputDir, run } = await fixture({
    adaptive: [
      { name: 'master.m3u8', url: 'https://downloads.test/master', meta: { relative_path: '' } },
      {
        name: 'stream.m3u8',
        url: 'https://downloads.test/variant',
        meta: { relative_path: 'variant' },
      },
      {
        name: 'segment.ts',
        url: 'https://downloads.test/segment',
        meta: { relative_path: 'variant' },
      },
    ],
  })
  nock('https://downloads.test')
    .get('/master')
    .reply(200, master)
    .get('/variant')
    .reply(200, variant)
    .get('/segment')
    .reply(200, 'transport stream')

  expect(await run(['-i', inputPath])).toBe(0)
  expect(await readFile(path.join(outputDir, 'master.m3u8'), 'utf8')).toBe(master)
  const variantPath = path.join(outputDir, master.split('\n')[1])
  expect(await readFile(variantPath, 'utf8')).toBe(variant)
  expect(await readFile(path.join(path.dirname(variantPath), variant.split('\n')[2]), 'utf8')).toBe(
    'transport stream',
  )
})

it.each([
  { firstName: 'first.mp4', secondName: 'second.mp4', firstDir: 'first', secondDir: 'second' },
  { firstName: 'clip.mp4', secondName: 'clip.mp4', firstDir: 'clip', secondDir: 'clip__1' },
  { firstName: '...', secondName: '...', firstDir: 'adaptive', secondDir: 'adaptive__1' },
])('separates independent HLS bundles (sources: $firstName, $secondName)', async ({
  firstName,
  secondName,
  firstDir,
  secondDir,
}) => {
  const firstMaster = {
    name: 'master.m3u8',
    url: 'https://downloads.test/first-master',
    original_id: 'first-source',
    original_name: firstName,
    meta: { relative_path: '' },
  }
  const firstSegment = {
    ...firstMaster,
    name: 'segment.ts',
    url: 'https://downloads.test/first-segment',
    meta: { relative_path: 'video' },
  }
  const secondMaster = {
    ...firstMaster,
    url: 'https://downloads.test/second-master',
    original_id: 'second-source',
    original_name: secondName,
  }
  const secondSegment = {
    ...secondMaster,
    name: 'segment.ts',
    url: 'https://downloads.test/second-segment',
    meta: { relative_path: 'video' },
  }
  const { inputPath, outputDir, run } = await fixture({
    adaptive: [firstMaster, secondMaster, firstSegment, secondSegment],
  })
  const secondInput = path.join(path.dirname(inputPath), 'second.mp4')
  await writeFile(secondInput, 'second input')
  nock('https://downloads.test')
    .get('/first-master')
    .reply(200, '#EXTM3U\nvideo/segment.ts\n')
    .get('/second-master')
    .reply(200, '#EXTM3U\nvideo/segment.ts\n')
    .get('/first-segment')
    .reply(200, 'first stream')
    .get('/second-segment')
    .reply(200, 'second stream')

  expect(await run(['--single-assembly', '-i', inputPath, '-i', secondInput])).toBe(0)
  expect(await readdir(outputDir)).toEqual([firstDir, secondDir])
  expect(await readFile(path.join(outputDir, firstDir, 'master.m3u8'), 'utf8')).toBe(
    '#EXTM3U\nvideo/segment.ts\n',
  )
  expect(await readFile(path.join(outputDir, firstDir, 'video', 'segment.ts'), 'utf8')).toBe(
    'first stream',
  )
  expect(await readFile(path.join(outputDir, secondDir, 'master.m3u8'), 'utf8')).toBe(
    '#EXTM3U\nvideo/segment.ts\n',
  )
  expect(await readFile(path.join(outputDir, secondDir, 'video', 'segment.ts'), 'utf8')).toBe(
    'second stream',
  )
})

it('fails promptly when a file blocks the parent of grouped HLS source folders', async () => {
  const first = {
    name: 'master.m3u8',
    url: 'https://downloads.test/master',
    original_id: 'first',
    original_name: 'first.mp4',
    meta: { relative_path: '' },
  }
  const second = { ...first, original_id: 'second', original_name: 'second.mp4' }
  const { outputDir, run } = await fixture({ adaptive: [first, second] })
  await mkdir(outputDir)
  await writeFile(path.join(outputDir, 'adaptive'), 'existing file')
  const lstat = fs.promises.lstat
  let probes = 0
  vi.spyOn(fs.promises, 'lstat').mockImplementation(async (...args) => {
    probes += 1
    if (probes > 40) throw new Error('Filesystem probe budget exceeded')
    return await lstat(...args)
  })

  expect(await run(['--single-assembly'])).toBe(1)
  expect(probes).toBeLessThan(20)
  expect(await readFile(path.join(outputDir, 'adaptive'), 'utf8')).toBe('existing file')
})

it.each([
  'photo.png',
  'Photo.png',
])('keeps URL uploads separate (second filename: %s)', async (secondName) => {
  const { run } = await fixture({})
  const uploadPaths: string[] = []
  const uploadBytes: string[] = []
  vi.mocked(Transloadit.prototype.createAssembly).mockImplementation(async ({ files }) => {
    const uploadedPath = Object.values(files ?? {})[0]
    if (uploadedPath == null) throw new Error('Missing upload path')
    uploadPaths.push(uploadedPath)
    uploadBytes.push(await readFile(uploadedPath, 'utf8'))
    return { assembly_id: 'url-upload' }
  })
  nock('https://source.invalid')
    .get('/Photo.png')
    .reply(200, 'first input')
    .get(`/${secondName}`)
    .reply(200, 'second input')

  expect(
    await run([
      '-i',
      'https://source.invalid/Photo.png',
      '-i',
      `https://source.invalid/${secondName}`,
    ]),
  ).toBe(0)
  expect(uploadPaths).toHaveLength(2)
  expect(new Set(uploadPaths.map((file) => file.normalize('NFC').toLowerCase())).size).toBe(2)
  expect(uploadBytes.sort()).toEqual(['first input', 'second input'])
  for (const uploadedPath of uploadPaths) {
    await expect(stat(uploadedPath)).rejects.toHaveProperty('code', 'ENOENT')
  }
})

it('rejects duplicate paths within a single HLS bundle', async () => {
  const segment = {
    name: 'segment.ts',
    url: 'https://downloads.test/segment',
    original_id: 'same-source',
    original_name: 'source.mp4',
    meta: { relative_path: 'video' },
  }
  const { inputPath, outputDir, run } = await fixture({ adaptive: [segment, segment] })

  expect(await run(['-i', inputPath])).toBe(1)
  expect(await readdir(outputDir)).toEqual([])
})

it('suffixes ordinary collisions within the same source as an HLS bundle', async () => {
  const source = { original_id: 'video', original_name: 'clip.mp4' }
  const { inputPath, outputDir, run } = await fixture({
    adaptive: [
      {
        ...source,
        name: 'master.m3u8',
        url: 'https://downloads.test/master',
        meta: { relative_path: '' },
      },
      { ...source, name: 'cover.jpg', url: 'https://downloads.test/first-cover' },
      { ...source, name: 'cover.jpg', url: 'https://downloads.test/second-cover' },
    ],
  })
  nock('https://downloads.test')
    .get('/master')
    .reply(200, '#EXTM3U\n')
    .get('/first-cover')
    .reply(200, 'first cover')
    .get('/second-cover')
    .reply(200, 'second cover')

  expect(await run(['-i', inputPath])).toBe(0)
  expect(await readdir(outputDir)).toEqual(['cover.jpg', 'cover__1.jpg', 'master.m3u8'])
  expect(await readFile(path.join(outputDir, 'cover.jpg'), 'utf8')).toBe('first cover')
  expect(await readFile(path.join(outputDir, 'cover__1.jpg'), 'utf8')).toBe('second cover')
})

it.each([
  false,
  true,
])('separates input directories from result files (file first: %s)', async (fileFirst) => {
  const { inputPath, outputDir, run } = await fixture({})
  const singleInput = path.join(path.dirname(inputPath), 'report.docx')
  const multiInput = path.join(path.dirname(inputPath), 'report.pdf.docx')
  await writeFile(singleInput, 'single-result input')
  await writeFile(multiInput, 'multi-result input')
  const resultDir = path.dirname(mappedOutputPath(outputDir, inputPath))
  const { stat: originalStat } = fs.promises
  vi.spyOn(fs.promises, 'stat').mockImplementation(async (target, ...args) => {
    // Input discovery can queue jobs in a different order from the CLI arguments.
    if (target === mappedOutputPath(outputDir, fileFirst ? singleInput : multiInput)) {
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    return await originalStat(target, ...args)
  })
  const single = { output: [{ name: 'report.pdf', url: 'https://downloads.test/pdf' }] }
  const multi = {
    output: [
      { name: 'page1.jpg', url: 'https://downloads.test/page1' },
      { name: 'page2.jpg', url: 'https://downloads.test/page2' },
    ],
  }
  vi.mocked(Transloadit.prototype.createAssembly).mockImplementation(({ files }) => {
    const input = Object.values(files ?? {})[0]
    expect([singleInput, multiInput]).toContain(input)
    return Promise.resolve({ assembly_id: input === singleInput ? 'single' : 'multi' })
  })
  vi.mocked(Transloadit.prototype.awaitAssemblyCompletion).mockImplementation(async (id) => ({
    ok: 'ASSEMBLY_COMPLETED',
    results: id === 'single' ? single : multi,
  }))
  nock('https://downloads.test')
    .get('/pdf')
    .reply(200, 'pdf bytes')
    .get('/page1')
    .reply(200, 'first page')
    .get('/page2')
    .reply(200, 'second page')

  expect(
    await run([
      '-i',
      fileFirst ? singleInput : multiInput,
      '-i',
      fileFirst ? multiInput : singleInput,
      '--concurrency',
      '1',
    ]),
  ).toBe(0)
  const fileWasFirst = (await stat(path.join(resultDir, 'report.pdf'))).isFile()
  expect(fileWasFirst).toBe(!fileFirst)
  expect(
    await readFile(path.join(resultDir, fileWasFirst ? 'report.pdf' : 'report__1.pdf'), 'utf8'),
  ).toBe('pdf bytes')
  const inputDir = path.join(resultDir, fileWasFirst ? 'report.pdf__1' : 'report.pdf', 'output')
  expect(await readFile(path.join(inputDir, 'page1.jpg'), 'utf8')).toBe('first page')
  expect(await readFile(path.join(inputDir, 'page2.jpg'), 'utf8')).toBe('second page')
})

it('retains ordinary results from different source groups in a Step containing HLS', async () => {
  const master = {
    name: 'master.m3u8',
    url: 'https://downloads.test/master',
    original_id: 'video',
    original_name: 'clip.mp4',
    meta: { relative_path: '' },
  }
  const segment = {
    ...master,
    name: 'segment.ts',
    url: 'https://downloads.test/segment',
    meta: { relative_path: 'video' },
  }
  const firstCover = {
    name: 'cover.jpg',
    url: 'https://downloads.test/first-cover',
    original_id: 'first-cover',
    original_name: 'same.png',
  }
  const secondCover = {
    ...firstCover,
    original_id: 'second-cover',
    url: 'https://downloads.test/second-cover',
  }
  const { inputPath, outputDir, run } = await fixture({
    adaptive: [master, segment, firstCover, secondCover],
  })
  nock('https://downloads.test')
    .get('/master')
    .reply(200, '#EXTM3U\nvideo/segment.ts\n')
    .get('/segment')
    .reply(200, 'stream bytes')
    .get('/first-cover')
    .reply(200, 'first cover')
    .get('/second-cover')
    .reply(200, 'second cover')

  expect(await run(['--single-assembly', '-i', inputPath])).toBe(0)
  expect(await readdir(path.join(outputDir, 'same'))).toEqual(['cover.jpg', 'cover__1.jpg'])
  expect(await readFile(path.join(outputDir, 'same', 'cover.jpg'), 'utf8')).toBe('first cover')
  expect(await readFile(path.join(outputDir, 'same', 'cover__1.jpg'), 'utf8')).toBe('second cover')
  expect(await readFile(path.join(outputDir, 'clip', 'video', 'segment.ts'), 'utf8')).toBe(
    'stream bytes',
  )
})

it('preserves every independent Assembly result when file and directory inputs overlap', async () => {
  const { inputPath, outputDir, run } = await fixture({})
  let count = 0
  vi.mocked(Transloadit.prototype.createAssembly).mockImplementation(async () => ({
    assembly_id: String(++count),
  }))
  vi.mocked(Transloadit.prototype.awaitAssemblyCompletion).mockImplementation(async (id) => ({
    ok: 'ASSEMBLY_COMPLETED',
    results: {
      images: [
        { name: 'a.png', url: `https://downloads.test/${id}/a` },
        { name: 'b.png', url: `https://downloads.test/${id}/b` },
      ],
    },
  }))
  nock('https://downloads.test')
    .get('/1/a')
    .reply(200, 'a1')
    .get('/1/b')
    .reply(200, 'b1')
    .get('/2/a')
    .reply(200, 'a2')
    .get('/2/b')
    .reply(200, 'b2')

  expect(await run(['-i', inputPath, '-i', path.dirname(inputPath)])).toBe(0)
  expect(count).toBe(2)
  const resultDir = path.join(
    path.dirname(mappedOutputPath(outputDir, inputPath)),
    'logo',
    'images',
  )
  const files = await readdir(resultDir)
  expect(files).toEqual(['a.png', 'a__1.png', 'b.png', 'b__1.png'])
  expect(
    (
      await Promise.all(
        files.map(async (file) => await readFile(path.join(resultDir, file), 'utf8')),
      )
    ).sort(),
  ).toEqual(['a1', 'a2', 'b1', 'b2'])
})

it('stages HLS files on their destination filesystem', async () => {
  const { inputPath, outputDir, run } = await fixture({
    adaptive: [
      { name: 'master.m3u8', url: 'https://downloads.test/master', meta: { relative_path: '' } },
      {
        name: 'segment.ts',
        url: 'https://downloads.test/segment',
        meta: { relative_path: 'video' },
      },
    ],
  })
  const rename = fs.promises.rename
  let crossDeviceAttempts = 0
  vi.spyOn(fs.promises, 'rename').mockImplementation(async (source, target) => {
    const onRenditionDevice = (file: fs.PathLike): boolean =>
      String(file).includes(`${path.sep}video${path.sep}`)
    if (onRenditionDevice(source) !== onRenditionDevice(target)) {
      crossDeviceAttempts += 1
      throw Object.assign(new Error('Cross-device rename'), { code: 'EXDEV' })
    }
    await rename(source, target)
  })
  nock('https://downloads.test')
    .get('/master')
    .reply(200, '#EXTM3U\nvideo/segment.ts\n')
    .get('/segment')
    .reply(200, 'stream bytes')

  expect(await run(['-i', inputPath])).toBe(0)
  expect(crossDeviceAttempts).toBe(0)
  expect(await readdir(outputDir)).toEqual(['master.m3u8', 'video'])
  expect(await readdir(path.join(outputDir, 'video'))).toEqual(['segment.ts'])
  expect(await readFile(path.join(outputDir, 'video', 'segment.ts'), 'utf8')).toBe('stream bytes')
})

function simulateFilenameRules(
  mount: string,
  mountKey: (name: string) => string,
  rootKey = (name: string) => name,
): void {
  async function resolveEquivalentPath(
    value: fs.PathLike,
    requireExisting = false,
  ): Promise<fs.PathLike> {
    if (typeof value !== 'string') return value
    const [error, siblings] = await tryCatch(readdir(path.dirname(value)))
    if (error) {
      if ('code' in error && error.code === 'ENOENT') return value
      throw error
    }
    const key = value.startsWith(mount + path.sep) ? mountKey : rootKey
    const match = siblings.find((name) => key(name) === key(path.basename(value)))
    if (match == null && requireExisting) {
      throw Object.assign(new Error('No equivalent filename'), { code: 'ENOENT' })
    }
    return match == null ? value : path.join(path.dirname(value), match)
  }
  const { lstat, rename } = fs.promises
  vi.spyOn(fs.promises, 'lstat').mockImplementation(
    async (target, ...args) => await lstat(await resolveEquivalentPath(target, true), ...args),
  )
  vi.spyOn(fs.promises, 'rename').mockImplementation(
    async (source, target) => await rename(source, await resolveEquivalentPath(target)),
  )
}

function blockDirectoryCreation(directory: string, code: string): void {
  const { mkdtemp } = fs.promises
  vi.spyOn(fs.promises, 'mkdtemp').mockImplementation(async (prefix, ...args) => {
    if (path.dirname(String(prefix)) === directory) {
      throw Object.assign(new Error(code), { code, syscall: 'mkdtemp' })
    }
    return await mkdtemp(prefix, ...args)
  })
}

function simulateQuotaLimit(media: string): void {
  const write = fs.promises.writeFile
  vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (file, ...args) => {
    if (path.dirname(path.dirname(String(file))) === media) {
      throw Object.assign(new Error('Quota exceeded'), { code: 'EDQUOT', syscall: 'open' })
    }
    return await write(file, ...args)
  })
}

const foldCase = (name: string): string => name.toLowerCase()
const normalize = (name: string): string => name.normalize('NFC')
const ignoreJoiners = (name: string): string => name.replaceAll('\u200d', '')

it.each([
  { firstName: 'Photo.jpg', secondName: 'photo.jpg', key: foldCase },
  {
    firstName: '\u0390.jpg',
    secondName: '\u03aa\u0301.jpg',
    key: (name: string) => normalize(foldCase(name)),
  },
  { firstName: '\u00e9.jpg', secondName: 'e\u0301.jpg', key: normalize },
  { firstName: 'Cover.jpg', secondName: 'cover.jpg', key: foldCase, fileOnly: true },
  {
    firstName: 'second.png',
    secondName: 'second.png',
    key: foldCase,
    fileOnly: true,
    concurrency: '1',
  },
])('keeps equivalent result names separate ($firstName, $secondName)', async ({
  firstName,
  secondName,
  key,
  fileOnly,
  concurrency = '2',
}) => {
  const { inputPath, outputDir, run } = await fixture({})
  const resultDir = path.dirname(mappedOutputPath(outputDir, inputPath))
  const secondInput = path.join(path.dirname(inputPath), 'second.png')
  await writeFile(secondInput, 'second input')
  vi.mocked(Transloadit.prototype.awaitAssemblyCompletion)
    .mockResolvedValueOnce({
      ok: 'ASSEMBLY_COMPLETED',
      results: { resized: [{ name: firstName, url: 'https://downloads.test/first' }] },
    })
    .mockResolvedValueOnce({
      ok: 'ASSEMBLY_COMPLETED',
      results: { resized: [{ name: secondName, url: 'https://downloads.test/second' }] },
    })
  simulateFilenameRules(resultDir, key)
  if (fileOnly) blockDirectoryCreation(resultDir, 'EACCES')
  nock('https://downloads.test')
    .get('/first')
    .delayBody(40)
    .reply(200, 'first result')
    .get('/second')
    .delayBody(40)
    .reply(200, 'second result')

  const inputs = ['-i', inputPath, '-i', secondInput]
  expect(await run([...inputs, '--concurrency', concurrency, '--reprocess-stale'])).toBe(0)
  const { name, ext } = path.parse(secondName)
  const secondOutput = `${name}__1${ext}`
  expect((await readdir(resultDir)).map((value) => value.normalize('NFC')).sort()).toEqual(
    [firstName, secondOutput].map((value) => value.normalize('NFC')).sort(),
  )
  expect(await readFile(path.join(resultDir, firstName), 'utf8')).toBe('first result')
  expect(await readFile(path.join(resultDir, secondOutput), 'utf8')).toBe('second result')
})

it('reserves duplicate files after creating their Step folder', async () => {
  const file = { name: 'Photo.jpg', url: 'https://downloads.test/result' }
  const copies = 32
  const { outputDir, run } = await fixture({ photos: Array(copies).fill(file) })
  const lookups = vi.spyOn(fs.promises, 'lstat')
  const photos = path.join(outputDir, 'photos')
  blockDirectoryCreation(photos, 'EACCES')
  nock('https://downloads.test').get('/result').times(copies).reply(200, 'photo')

  expect(await run(['--single-assembly'])).toBe(0)
  expect(await readdir(photos)).toHaveLength(copies)
  expect(await readFile(path.join(photos, 'Photo__31.jpg'), 'utf8')).toBe('photo')
  expect(lookups.mock.calls.length).toBeLessThan(copies * 10)
})

it('skips occupied symlinks when choosing a suffix', async () => {
  const { inputPath, outputDir, run } = await fixture({
    photos: [{ name: 'photo.jpg', url: 'https://downloads.test/result' }],
  })
  await mkdir(outputDir)
  await writeFile(path.join(outputDir, 'photo.jpg'), 'previous')
  await symlink(inputPath, path.join(outputDir, 'photo__1.jpg'))
  nock('https://downloads.test').get('/result').reply(200, 'photo')

  expect(await run(['--single-assembly', '-i', inputPath])).toBe(0)
  expect(await readFile(path.join(outputDir, 'photo__2.jpg'), 'utf8')).toBe('photo')
  expect(await readFile(inputPath, 'utf8')).toBe('input bytes')
})

function linkedFile(file: string, route: string) {
  const { dir, base } = path.posix.parse(file)
  return {
    name: base,
    url: `https://downloads.test/${route}`,
    meta: { relative_path: dir },
  } satisfies AssemblyResultEntryLike
}

it.for([
  { first: 'Segment.ts', second: 'segment.ts', mountKey: foldCase },
  { first: 'segment.ts', second: 'seg\u200dment.ts', mountKey: ignoreJoiners },
  { first: 'video', second: 'vi\u200ddeo/segment.ts', mountKey: ignoreJoiners },
  { first: 'straße.ts', second: 'strasse.ts', mountKey: foldCase, distinct: true },
  { first: 'σ.ts', second: 'ς.ts', mountKey: (name: string) => name.toUpperCase() },
  {
    first: '\u1fb3\u0301.ts',
    second: '\u1fb4.ts',
    mountKey: (name: string) => foldCase(normalize(name)),
  },
  {
    first: 'new/\u00e9.ts',
    second: 'new/e\u0301.ts',
    mountKey: normalize,
  },
  { first: 'High', second: 'high/segment.ts', mountKey: foldCase },
  { first: 'A.ts', second: 'a.ts', mountKey: (name: string) => name, rootKey: foldCase },
])('checks linked paths on the selected filesystem before publishing ($first, $second)', async ({
  first,
  second,
  mountKey,
  rootKey,
  distinct,
}, context) => {
  const { inputPath, outputDir, run } = await fixture({
    adaptive: [
      linkedFile('master.m3u8', 'master'),
      linkedFile(`video/${first}`, 'first'),
      linkedFile(`video/${second}`, 'second'),
    ],
  })
  const mount = path.join(outputDir, 'video')
  await mkdir(mount, { recursive: true })
  if (rootKey && fs.existsSync(path.join(path.dirname(inputPath), 'LOGO.PNG'))) {
    context.skip('The backing filesystem must support distinct case variants')
  }
  simulateFilenameRules(mount, mountKey, rootKey)
  const downloads = nock('https://downloads.test')
    .get('/master')
    .reply(200, '#EXTM3U\n')
    .get('/first')
    .reply(200, 'first segment')
    .get('/second')
    .reply(200, 'second segment')

  if (rootKey || distinct) {
    expect(await run(['-i', inputPath])).toBe(0)
    expect(await readFile(path.join(mount, first), 'utf8')).toBe('first segment')
    expect(await readFile(path.join(mount, second), 'utf8')).toBe('second segment')
    if (distinct) return
    // A repeat would move the bundle onto the insensitive root.
    expect(await run(['-i', inputPath])).toBe(1)
    expect(await readdir(outputDir)).toEqual(['master.m3u8', 'video'])
    return
  }
  expect(await run(['-i', inputPath])).toBe(1)
  expect(downloads.pendingMocks()).toHaveLength(3)
  expect(await readdir(outputDir)).toEqual(['video'])
  expect(await readdir(mount)).toEqual([])
})

it.each([
  'read-only',
  'full',
  'quota-limited',
])('can reach a writable destination through a %s directory', async (state) => {
  const { inputPath, outputDir, run } = await fixture({
    adaptive: [linkedFile('media/video/segment.ts', 'segment')],
  })
  const media = path.join(outputDir, 'media')
  await mkdir(path.join(media, 'video'), { recursive: true })
  if (state === 'read-only') await chmod(media, 0o555)
  if (state === 'full') blockDirectoryCreation(media, 'ENOSPC')
  if (state === 'quota-limited') simulateQuotaLimit(media)
  nock('https://downloads.test').get('/segment').reply(200, 'stream bytes')
  try {
    expect(await run(['-i', inputPath])).toBe(0)
    expect(await readFile(path.join(media, 'video', 'segment.ts'), 'utf8')).toBe('stream bytes')
  } finally {
    await chmod(media, 0o755)
  }
})

it('moves a whole playlist when two bundles reserve equivalent names below a mount', async () => {
  const { inputPath, outputDir, run } = await fixture({
    first: [linkedFile('one.m3u8', 'one'), linkedFile('video/new/Segment.ts', 'upper')],
    second: [linkedFile('two.m3u8', 'two'), linkedFile('video/new/segment.ts', 'lower')],
  })
  const mount = path.join(outputDir, 'video')
  await mkdir(mount, { recursive: true })
  simulateFilenameRules(mount, foldCase)
  nock('https://downloads.test')
    .get('/one')
    .reply(200, 'video/new/Segment.ts')
    .get('/upper')
    .reply(200, 'first segment')
    .get('/two')
    .reply(200, 'video/new/segment.ts')
    .get('/lower')
    .reply(200, 'second segment')

  expect(await run(['--single-assembly', '-i', inputPath])).toBe(0)
  const secondDir = path.join(outputDir, 'second')
  const first = await readFile(path.join(outputDir, 'one.m3u8'), 'utf8')
  expect(await readFile(path.join(outputDir, first), 'utf8')).toBe('first segment')
  const second = await readFile(path.join(secondDir, 'two.m3u8'), 'utf8')
  expect(await readFile(path.join(secondDir, second), 'utf8')).toBe('second segment')
})

it.each([
  false,
  true,
])('resolves file and bundle-directory conflicts (bundle first: %s)', async (bundleFirst) => {
  const linked = {
    adaptive: [
      {
        name: 'segment.ts',
        url: 'https://downloads.test/segment',
        meta: { relative_path: 'video' },
      },
    ],
  }
  const ordinary = { output: [{ name: 'video', url: 'https://downloads.test/file' }] }
  const { inputPath, outputDir, run } = await fixture(
    bundleFirst ? { ...linked, ...ordinary } : { ...ordinary, ...linked },
  )
  nock('https://downloads.test')
    .get('/file')
    .reply(200, 'ordinary file')
    .get('/segment')
    .reply(200, 'stream bytes')

  expect(await run(['--single-assembly', '-i', inputPath])).toBe(0)
  expect(await readFile(path.join(outputDir, bundleFirst ? 'video__1' : 'video'), 'utf8')).toBe(
    'ordinary file',
  )
  expect(
    await readFile(
      path.join(outputDir, ...(bundleFirst ? [] : ['adaptive']), 'video', 'segment.ts'),
      'utf8',
    ),
  ).toBe('stream bytes')
})

it('finishes publishing a linked watch bundle when a newer Assembly fails', async () => {
  const results = {
    adaptive: [
      { name: 'master.m3u8', url: 'https://downloads.test/master', meta: { relative_path: '' } },
      {
        name: 'segment.ts',
        url: 'https://downloads.test/segment',
        meta: { relative_path: 'video' },
      },
    ],
  }
  const { inputPath, outputDir } = await fixture(results)
  class FakeWatcher extends EventEmitter {
    close(): void {
      this.emit('close')
    }
  }
  const watcher = new FakeWatcher()
  vi.doMock('node-watch', () => ({ default: () => watcher }))
  vi.resetModules()
  const { create } = await import('../../../src/cli/commands/assemblies.ts')
  vi.mocked(Transloadit.prototype.awaitAssemblyCompletion)
    .mockResolvedValueOnce({ ok: 'ASSEMBLY_COMPLETED', results })
    .mockRejectedValueOnce(new Error('Newer Assembly failed'))
  const rename = fs.promises.rename
  vi.spyOn(fs.promises, 'rename').mockImplementation(async (source, target) => {
    await rename(source, target)
    if (target === path.join(outputDir, 'master.m3u8')) watcher.emit('change', 'update', inputPath)
  })
  const output = new OutputCtl()
  vi.spyOn(output, 'error').mockImplementation(() => watcher.close())
  nock('https://downloads.test')
    .get('/master')
    .reply(200, '#EXTM3U\nvideo/segment.ts\n')
    .get('/segment')
    .delayBody(40)
    .reply(200, 'complete stream')

  const result = await create(output, new Transloadit({ authKey: 'key', authSecret: 'secret' }), {
    inputs: [inputPath],
    output: `${outputDir}/`,
    watch: true,
    stepsData: { adaptive: { robot: '/video/adaptive', use: ':original' } },
  })

  expect(result.hasFailures).toBe(true)
  expect(Transloadit.prototype.createAssembly).toHaveBeenCalledTimes(2)
  expect(await readFile(path.join(outputDir, 'master.m3u8'), 'utf8')).toBe(
    '#EXTM3U\nvideo/segment.ts\n',
  )
  expect(await readFile(path.join(outputDir, 'video', 'segment.ts'), 'utf8')).toBe(
    'complete stream',
  )
})

function mockPlaylist(id: string, ...segments: string[]): nock.Scope {
  const origin = 'https://downloads.test'
  const master = `#EXTM3U\n${segments.map((name) => `video/${name}\n`).join('')}`
  const downloads = nock(origin).get(`/${id}/master`).reply(200, master)
  for (const name of segments) downloads.get(`/${id}/${name}`).reply(200, `${id} ${name}`)

  vi.mocked(Transloadit.prototype.createAssembly).mockResolvedValueOnce({
    assembly_id: id,
    ok: 'ASSEMBLY_EXECUTING',
  })
  vi.mocked(Transloadit.prototype.awaitAssemblyCompletion).mockResolvedValueOnce({
    assembly_id: id,
    ok: 'ASSEMBLY_COMPLETED',
    results: {
      adaptive: [
        { name: 'master.m3u8', url: `${origin}/${id}/master`, meta: { relative_path: '' } },
        ...segments.map((name) => ({
          name,
          url: `${origin}/${id}/${name}`,
          meta: { relative_path: 'video' },
        })),
      ],
    },
  })
  return downloads
}

async function watchedPlaylist() {
  const { inputPath, outputDir } = await fixture({})
  const watcher = new EventEmitter()
  const ready = once(watcher, 'ready')
  vi.doMock('node-watch', () => ({
    default: () => {
      watcher.emit('ready')
      return watcher
    },
  }))
  vi.resetModules()
  const { create } = await import('../../../src/cli/commands/assemblies.ts')
  const output = new OutputCtl()
  const close = () => watcher.emit('close')
  const errors = vi.spyOn(output, 'error').mockImplementation(close)
  const update = async () => {
    await ready
    watcher.emit('change', 'update', inputPath)
  }
  const run = async (onComplete: () => void = close) => {
    vi.spyOn(output, 'debug').mockImplementation((message) => {
      if (String(message).startsWith('COMPLETED ')) onComplete()
    })
    const result = await create(output, new Transloadit({ authKey: 'key', authSecret: 'secret' }), {
      inputs: [inputPath],
      output: `${outputDir}/`,
      watch: true,
      concurrency: 2,
      stepsData: { adaptive: { robot: '/video/adaptive', use: ':original' } },
    })
    expect(nock.pendingMocks()).toEqual([])
    return result
  }
  const master = path.join(outputDir, 'master.m3u8')
  const video = path.join(outputDir, 'video')
  return { close, errors, master, outputDir, run, update, video, watcher }
}

it.each([
  false,
  true,
])('rolls back failed segment publication (previous bundle: %s)', async (previous) => {
  const { close, errors, master, outputDir, run, update, video } = await watchedPlaylist()
  if (previous) mockPlaylist('old', 'shared.ts', 'last.ts')
  mockPlaylist('new', 'shared.ts', 'extra.ts', 'last.ts')

  const shared = path.join(video, 'shared.ts')
  const last = path.join(video, 'last.ts')
  const failure = Object.assign(new Error(`EIO: rename to ${last}`), { code: 'EIO' })
  const rename = fs.promises.rename
  let publishingNew = !previous
  const failures: { staged: string; shared: string }[] = []
  vi.spyOn(fs.promises, 'rename').mockImplementation(async (source, target) => {
    if (publishingNew && target === last && failures.length === 0) {
      failures.push({
        staged: await readFile(source, 'utf8'),
        shared: await readFile(shared, 'utf8'),
      })
      throw failure
    }
    await rename(source, target)
  })

  const result = await run(() => {
    if (publishingNew) return close()
    publishingNew = true
    void update()
  })
  expect(failures).toEqual([{ staged: 'new last.ts', shared: 'new shared.ts' }])
  expect(result.hasFailures).toBe(true)
  expect(result.results).toMatchObject(previous ? [{ assembly_id: 'old' }] : [])
  expect(new Set(errors.mock.calls.flat())).toEqual(new Set([failure.message]))
  expect.soft(await readdir(outputDir)).toEqual(previous ? ['master.m3u8', 'video'] : ['video'])
  expect.soft(await readdir(video)).toEqual(previous ? ['last.ts', 'shared.ts'] : [])
  if (previous) {
    expect.soft(await readFile(master, 'utf8')).toBe('#EXTM3U\nvideo/shared.ts\nvideo/last.ts\n')
    expect.soft(await readFile(shared, 'utf8')).toBe('old shared.ts')
    expect(await readFile(last, 'utf8')).toBe('old last.ts')
  }
})

it('publishes the latest playlist after overlapping watch updates', async () => {
  const { errors, master, outputDir, run, update, video, watcher } = await watchedPlaylist()
  mockPlaylist('old', 'old.ts')
  const newer = mockPlaylist('new', 'new.ts')
  const old = path.join(video, 'old.ts')
  const pending = new Set([master, old])
  const rename = fs.promises.rename
  vi.spyOn(fs.promises, 'rename').mockImplementation(async (source, target) => {
    await rename(source, target)
    if (!pending.delete(String(target)) || pending.size > 0) return
    // Hold the first commit open until the second job starts downloading or reports an error.
    const started = Promise.race([once(newer, 'request'), once(watcher, 'close')])
    await update()
    await started
  })

  const result = await run()
  expect(errors).not.toHaveBeenCalled()
  expect(result.hasFailures).toBe(false)
  expect(result.results).toMatchObject([{ assembly_id: 'old' }, { assembly_id: 'new' }])
  expect(await readdir(outputDir)).toEqual(['master.m3u8', 'video'])
  expect(await readdir(video)).toEqual(['new.ts', 'old.ts'])
  expect(await readFile(master, 'utf8')).toBe('#EXTM3U\nvideo/new.ts\n')
  expect(await readFile(old, 'utf8')).toBe('old old.ts')
  expect(await readFile(path.join(video, 'new.ts'), 'utf8')).toBe('new new.ts')
})

it.each([
  'steps',
  'output',
])('validates local %s configuration before downloading a URL', async (invalid) => {
  const { outputDir, run } = await fixture({})
  let downloads = 0
  nock('https://source.invalid')
    .get('/remote.png')
    .reply(200, () => {
      downloads += 1
      return 'remote input'
    })
  const args = ['-i', 'https://source.invalid/remote.png']
  if (invalid === 'steps') args.push('--steps', path.join(outputDir, 'missing.json'))
  else args.push('-i', 'https://source.invalid/second.png')

  expect(
    await run(args, invalid === 'output' ? path.join(outputDir, 'result.png') : `${outputDir}/`),
  ).toBe(1)
  expect(downloads).toBe(0)
  expect(Transloadit.prototype.createAssembly).not.toHaveBeenCalled()
})

it.each([false, true])('uses the bundle result name (single Assembly: %s)', async (single) => {
  const { inputPath, outputDir, run } = await fixture({
    bundled: [{ name: 'archive.zip', url: 'https://downloads.test/archive' }],
  })
  const resultDir = single ? outputDir : path.dirname(mappedOutputPath(outputDir, inputPath))
  nock('https://downloads.test').get('/archive').reply(200, 'archive bytes')

  expect(await run(['-i', inputPath, ...(single ? ['--single-assembly'] : [])])).toBe(0)
  expect(await readdir(resultDir)).toEqual(['archive.zip'])
  expect(await readFile(path.join(resultDir, 'archive.zip'), 'utf8')).toBe('archive bytes')
})

it('keeps existing parent and input folders for a multi-step download', async () => {
  const { inputPath, outputDir, run } = await fixture({
    image: [{ name: 'result.png', url: 'https://downloads.test/image' }],
    text: [{ name: 'result.txt', url: 'https://downloads.test/text' }],
  })
  nock('https://downloads.test')
    .get('/image')
    .reply(200, 'image bytes')
    .get('/text')
    .reply(200, 'text bytes')

  expect(await run(['-i', inputPath])).toBe(0)
  const resultDir = path.join(path.dirname(mappedOutputPath(outputDir, inputPath)), 'logo')
  expect(await readdir(resultDir)).toEqual(['image', 'text'])
  expect(await readFile(path.join(resultDir, 'image', 'result.png'), 'utf8')).toBe('image bytes')
  expect(await readFile(path.join(resultDir, 'text', 'result.txt'), 'utf8')).toBe('text bytes')
})

it.each([
  false,
  true,
])('uploads URL inputs and cleans them up (single Assembly: %s)', async (single) => {
  const { outputDir, run } = await fixture({
    processed: [{ name: 'remote.png', url: 'https://downloads.test/result' }],
  })
  let uploadedPath = ''
  vi.mocked(Transloadit.prototype.createAssembly).mockImplementation(async ({ files }) => {
    uploadedPath = Object.values(files ?? {})[0] ?? ''
    expect(path.basename(uploadedPath)).toBe('remote.png')
    expect(await readFile(uploadedPath, 'utf8')).toBe('remote input')
    return { assembly_id: 'url-upload' }
  })
  nock('https://source.invalid').get('/remote.png?signature=example').reply(200, 'remote input')
  nock('https://downloads.test').get('/result').reply(200, 'processed bytes')

  expect(
    await run([
      '-i',
      'https://source.invalid/remote.png?signature=example',
      ...(single ? ['--single-assembly'] : []),
    ]),
  ).toBe(0)
  expect(await readFile(path.join(outputDir, 'remote.png'), 'utf8')).toBe('processed bytes')
  await expect(stat(uploadedPath)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('rejects watch mode for URL inputs before making a download request', async () => {
  const { run } = await fixture({})
  const download = nock('https://example.com').get('/remote.png').reply(200, 'remote input')

  expect(await run(['-i', 'https://example.com/remote.png', '--watch'])).toBe(1)
  expect(download.isDone()).toBe(false)
  expect(Transloadit.prototype.createAssembly).not.toHaveBeenCalled()
})

it('times out a stalled URL input before creating an Assembly', async () => {
  await fixture({})
  const { create } = await import('../../../src/cli/commands/assemblies.ts')
  const download = nock('https://source.invalid')
    .get('/slow.png')
    .delay(200)
    .reply(200, 'delayed input')

  await expect(
    create(new OutputCtl(), new Transloadit({ authKey: 'key', authSecret: 'secret' }), {
      inputs: ['https://source.invalid/slow.png'],
      stepsData: { output: { robot: '/file/filter' } },
      urlDownloadTimeoutMs: 30,
    }),
  ).rejects.toMatchObject({ name: 'TimeoutError' })
  expect(download.isDone()).toBe(true)
  expect(Transloadit.prototype.createAssembly).not.toHaveBeenCalled()
})

it('honors the URL download timeout flag before uploading', async () => {
  const { run } = await fixture({})
  const download = nock('https://source.invalid')
    .get('/slow.png')
    .delay(200)
    .reply(200, 'delayed input')

  expect(await run(['-i', 'https://source.invalid/slow.png', '--url-download-timeout', '30'])).toBe(
    1,
  )
  expect(download.isDone()).toBe(true)
  expect(Transloadit.prototype.createAssembly).not.toHaveBeenCalled()
})

it('keeps a repeated linked download together instead of renaming playlist targets', async () => {
  const { inputPath, outputDir, run } = await fixture({
    adaptive: [
      { name: 'master.m3u8', url: 'https://downloads.test/master', meta: { relative_path: '' } },
      {
        name: 'segment.ts',
        url: 'https://downloads.test/segment',
        meta: { relative_path: 'variant' },
      },
    ],
  })
  const playlist = '#EXTM3U\nvariant/segment.ts\n'
  nock('https://downloads.test')
    .get('/master')
    .twice()
    .reply(200, playlist)
    .get('/segment')
    .twice()
    .reply(200, 'stream bytes')

  expect(await run(['-i', inputPath])).toBe(0)
  expect(await run(['-i', inputPath])).toBe(0)
  expect(await readFile(path.join(outputDir, 'adaptive', 'master.m3u8'), 'utf8')).toBe(playlist)
  expect(await readFile(path.join(outputDir, 'adaptive', 'variant', 'segment.ts'), 'utf8')).toBe(
    'stream bytes',
  )
})

it('rejects a relative result path through a symlink outside the output directory', async () => {
  const { inputPath, outputDir, run, tempDir } = await fixture({
    adaptive: [
      {
        name: 'result.txt',
        url: 'https://downloads.test/result',
        meta: { relative_path: 'nested' },
      },
    ],
  })
  const outside = path.join(tempDir, 'outside')
  await mkdir(outputDir)
  await mkdir(outside)
  await symlink(outside, path.join(outputDir, 'nested'))
  nock('https://downloads.test').get('/result').reply(200, 'escaped bytes')

  expect(await run(['-i', inputPath])).toBe(1)
  expect(await readdir(outside)).toEqual([])
})

it('keeps single-result downloads in their mapped parent for multiple standalone inputs', async () => {
  const { inputPath, outputDir, run } = await fixture({
    resized: [{ name: 'result.png', url: 'https://downloads.test/result' }],
  })
  const secondInput = path.join(path.dirname(inputPath), 'second.png')
  await writeFile(secondInput, 'second input')
  nock('https://downloads.test').get('/result').twice().reply(200, 'result bytes')

  expect(await run(['-i', inputPath, '-i', secondInput])).toBe(0)
  expect(await readdir(path.dirname(mappedOutputPath(outputDir, inputPath)))).toEqual([
    'result.png',
    'result__1.png',
  ])
})

it('accepts inputs with the same basename in different folders', async () => {
  const { inputPath, outputDir, run, tempDir } = await fixture({
    resized: [{ name: 'result.png', url: 'https://downloads.test/result' }],
  })
  const secondInput = path.join(tempDir, 'logo.png')
  await writeFile(secondInput, 'second input')
  nock('https://downloads.test').get('/result').twice().reply(200, 'result bytes')

  expect(await run(['-i', inputPath, '-i', secondInput])).toBe(0)
  expect(
    await readFile(
      path.join(path.dirname(mappedOutputPath(outputDir, inputPath)), 'result.png'),
      'utf8',
    ),
  ).toBe('result bytes')
  expect(
    await readFile(
      path.join(path.dirname(mappedOutputPath(outputDir, secondInput)), 'result.png'),
      'utf8',
    ),
  ).toBe('result bytes')
})

it('does not skip inputs for unrelated files outside their mapped output folder', async () => {
  const { inputPath, outputDir, run } = await fixture({
    bundled: [{ name: 'archive.zip', url: 'https://downloads.test/result' }],
  })
  await mkdir(outputDir)
  await writeFile(path.join(outputDir, 'logo.png'), 'unrelated file')
  await utimes(path.join(outputDir, 'logo.png'), new Date(), new Date(Date.now() + 10_000))
  nock('https://downloads.test').get('/result').reply(200, 'result bytes')

  expect(await run(['-i', inputPath])).toBe(0)
  expect(
    await readFile(
      path.join(path.dirname(mappedOutputPath(outputDir, inputPath)), 'archive.zip'),
      'utf8',
    ),
  ).toBe('result bytes')
})

it('allows an explicitly selected output root that is a symlink', async () => {
  const { inputPath, outputDir, run, tempDir } = await fixture({
    resized: [{ name: 'result.png', url: 'https://downloads.test/result' }],
  })
  const resultDir = path.dirname(mappedOutputPath(outputDir, inputPath))
  const destination = path.join(tempDir, 'destination')
  await mkdir(destination)
  await symlink(destination, outputDir)
  nock('https://downloads.test').get('/result').reply(200, 'result bytes')

  expect(await run(['-i', inputPath], outputDir)).toBe(0)
  expect(
    await readFile(
      path.join(destination, path.relative(outputDir, resultDir), 'result.png'),
      'utf8',
    ),
  ).toBe('result bytes')
})

it('reserves concurrent linked downloads together when input stems match', async () => {
  const { inputPath, outputDir, run } = await fixture({
    adaptive: [
      { name: 'master.m3u8', url: 'https://downloads.test/master', meta: { relative_path: '' } },
      {
        name: 'segment.ts',
        url: 'https://downloads.test/segment',
        meta: { relative_path: 'video' },
      },
    ],
  })
  await writeFile(path.join(path.dirname(inputPath), 'logo.jpg'), 'second input')
  nock('https://downloads.test')
    .get('/master')
    .twice()
    .reply(200, '#EXTM3U\nvideo/segment.ts\n')
    .get('/segment')
    .twice()
    .reply(200, 'stream bytes')

  expect(await run(['-i', path.dirname(inputPath), '--concurrency', '2'])).toBe(0)
  expect(await readFile(path.join(outputDir, 'logo', 'master.m3u8'), 'utf8')).toBe(
    '#EXTM3U\nvideo/segment.ts\n',
  )
  expect(await readFile(path.join(outputDir, 'logo', 'adaptive', 'master.m3u8'), 'utf8')).toBe(
    '#EXTM3U\nvideo/segment.ts\n',
  )
  expect(
    await readFile(path.join(outputDir, 'logo', 'adaptive', 'video', 'segment.ts'), 'utf8'),
  ).toBe('stream bytes')
})

it.each([
  {
    existing: false,
    removeConflict: false,
    expectedName: 'result.png',
    expectedFiles: ['result.png'],
  },
  {
    existing: true,
    removeConflict: false,
    expectedName: 'result__1.png',
    expectedFiles: ['result.png', 'result__1.png'],
  },
  {
    existing: true,
    removeConflict: true,
    expectedName: 'result__1.png',
    expectedFiles: ['result__1.png'],
  },
])('refreshes its owned watch result (existing: $existing, removed: $removeConflict)', async ({
  existing,
  removeConflict,
  expectedName,
  expectedFiles,
}) => {
  const { inputPath, outputDir } = await fixture({
    resized: [{ name: 'result.png', url: 'https://downloads.test/result' }],
  })
  const resultDir = path.dirname(mappedOutputPath(outputDir, inputPath))
  if (existing) {
    await mkdir(resultDir, { recursive: true })
    await writeFile(path.join(resultDir, 'result.png'), 'unrelated file')
  }
  class FakeWatcher extends EventEmitter {
    close(): void {
      this.emit('close')
    }
  }
  const watcher = new FakeWatcher()
  vi.doMock('node-watch', () => ({ default: () => watcher }))
  vi.resetModules()
  const { create } = await import('../../../src/cli/commands/assemblies.ts')
  let completions = 0
  let resolveFirstCompletion: (() => void) | undefined
  const firstCompletion = new Promise<void>((resolve) => {
    resolveFirstCompletion = resolve
  })
  const output = new OutputCtl()
  vi.spyOn(output, 'debug').mockImplementation((message) => {
    if (!String(message).startsWith('COMPLETED')) return
    completions += 1
    if (completions === 1) resolveFirstCompletion?.()
    else watcher.close()
  })
  nock('https://downloads.test')
    .get('/result')
    .reply(200, 'first result')
    .get('/result')
    .reply(200, 'updated result')

  const processing = create(output, new Transloadit({ authKey: 'key', authSecret: 'secret' }), {
    inputs: [inputPath],
    output: `${outputDir}/`,
    watch: true,
    stepsData: { resized: { robot: '/image/resize', use: ':original', width: 16 } },
  })
  await firstCompletion
  if (removeConflict) await unlink(path.join(resultDir, 'result.png'))
  watcher.emit('change', 'update', inputPath)
  const result = await processing

  expect(result.hasFailures).toBe(false)
  expect(completions).toBe(2)
  expect(await readdir(resultDir)).toEqual(expectedFiles)
  expect(await readFile(path.join(resultDir, expectedName), 'utf8')).toBe('updated result')
  if (existing && !removeConflict)
    expect(await readFile(path.join(resultDir, 'result.png'), 'utf8')).toBe('unrelated file')
})

it.each([
  'remove conflict',
  'replace mount',
  'reuse inode',
  'empty replacement',
  'failed probe',
  'remove folder',
  'chmod',
])('checks the watched HLS destination again after %s', async (change) => {
  const playlist = linkedFile('master.m3u8', 'master')
  const { inputPath, outputDir } = await fixture({
    adaptive: [playlist, linkedFile('video/segment.ts', 'segment')],
  })
  await mkdir(outputDir)
  const conflict = change === 'remove conflict'
  const mount = path.join(outputDir, ...(conflict ? ['adaptive'] : []), 'video')
  if (conflict) await writeFile(path.join(outputDir, 'master.m3u8'), 'unrelated file')
  if (change === 'remove folder' || change === 'chmod') await mkdir(mount)
  class FakeWatcher extends EventEmitter {
    close(): void {
      this.emit('close')
    }
  }
  const watcher = new FakeWatcher()
  vi.doMock('node-watch', () => ({ default: () => watcher }))
  vi.resetModules()
  const { create } = await import('../../../src/cli/commands/assemblies.ts')
  let resolveFirstCompletion: (() => void) | undefined
  const firstCompletion = new Promise<void>((resolve) => {
    resolveFirstCompletion = resolve
  })
  let completions = 0
  const output = new OutputCtl()
  vi.spyOn(output, 'error').mockImplementation(() => watcher.close())
  vi.spyOn(output, 'debug').mockImplementation((message) => {
    if (!String(message).startsWith('COMPLETED')) return
    if (++completions === 1) resolveFirstCompletion?.()
    else watcher.close()
  })
  nock('https://downloads.test')
    .get('/master')
    .twice()
    .reply(200, '#EXTM3U\nvideo/segment.ts\n')
    .get('/segment')
    .reply(200, 'old segment')
    .get('/segment')
    .reply(200, 'new segment')

  const processing = create(output, new Transloadit({ authKey: 'key', authSecret: 'secret' }), {
    inputs: [inputPath],
    output: `${outputDir}/`,
    watch: true,
    stepsData: { adaptive: { robot: '/video/adaptive', use: ':original' } },
  })
  await firstCompletion
  if (conflict) await unlink(path.join(outputDir, 'master.m3u8'))
  if (change === 'remove folder') await rm(mount, { recursive: true })
  if (change === 'chmod') await chmod(mount, 0o700)
  const reused = change === 'reuse inode'
  if (reused) {
    const { lstat } = fs.promises
    const { ino } = await lstat(mount, { bigint: true })
    vi.spyOn(fs.promises, 'lstat').mockImplementation(async (file, ...args) => {
      const current = await lstat(file, ...args)
      if (file === mount && typeof current.ino === 'bigint') current.ino = ino
      return current
    })
  }
  const replaced = change === 'replace mount' || reused
  const quota = change === 'failed probe'
  if (replaced || change === 'empty replacement') {
    await fs.promises.rename(mount, `${mount}-old`)
    await mkdir(mount)
  }
  if (quota) {
    simulateQuotaLimit(mount)
    vi.mocked(Transloadit.prototype.awaitAssemblyCompletion).mockResolvedValueOnce({
      ok: 'ASSEMBLY_COMPLETED',
      results: { adaptive: [playlist, linkedFile('video/Segment.ts', 'segment')] },
    })
  }
  const segment = path.join(mount, quota ? 'Segment.ts' : 'segment.ts')
  if (replaced || quota) await writeFile(segment, 'unrelated segment')
  watcher.emit('change', 'update', inputPath)

  const blocked = replaced || quota
  expect((await processing).hasFailures).toBe(blocked)
  expect(completions).toBe(blocked ? 1 : 2)
  if (conflict) expect(await readdir(outputDir)).toEqual(['adaptive'])
  expect(await readFile(segment, 'utf8')).toBe(blocked ? 'unrelated segment' : 'new segment')
})

it.each([
  {
    firstPath: 'first/clip.mp4',
    secondPath: 'second/clip.mp4',
    firstName: 'clip.mp4',
    secondName: 'clip.mp4',
    firstDir: 'clip',
    secondDir: 'clip__1',
  },
  {
    firstPath: 'clip.mp4',
    secondPath: undefined,
    firstName: 'clip.mp4',
    secondName: 'clip.mp4',
    firstDir: 'clip',
    secondDir: 'clip__1',
  },
  {
    firstPath: '/',
    secondPath: '/',
    firstName: 'first.mp4',
    secondName: 'second.mp4',
    firstDir: 'first',
    secondDir: 'second',
  },
])('keeps watched HLS source paths attached to their folders (paths: $firstPath, $secondPath)', async ({
  firstPath,
  secondPath,
  firstName,
  secondName,
  firstDir,
  secondDir,
}) => {
  const firstMaster = {
    original_id: 'first-old',
    original_name: firstName,
    original_path: firstPath,
    name: 'master.m3u8',
    url: 'https://downloads.test/first-master',
    meta: { relative_path: '' },
  }
  const firstSegment = {
    ...firstMaster,
    name: 'segment.ts',
    url: 'https://downloads.test/first-segment',
    meta: { relative_path: 'video' },
  }
  const secondMaster = {
    ...firstMaster,
    original_id: 'second-old',
    original_name: secondName,
    original_path: secondPath,
    url: 'https://downloads.test/second-master',
  }
  const secondSegment = {
    ...firstSegment,
    original_id: 'second-old',
    original_name: secondName,
    original_path: secondPath,
    url: 'https://downloads.test/second-segment',
  }
  const { inputPath, outputDir } = await fixture({
    adaptive: [firstMaster, firstSegment, secondMaster, secondSegment],
  })
  vi.mocked(Transloadit.prototype.awaitAssemblyCompletion)
    .mockResolvedValueOnce({
      ok: 'ASSEMBLY_COMPLETED',
      results: { adaptive: [firstMaster, firstSegment, secondMaster, secondSegment] },
    })
    .mockResolvedValueOnce({
      ok: 'ASSEMBLY_COMPLETED',
      results: {
        adaptive: [
          { ...secondMaster, original_id: 'second-new' },
          { ...secondSegment, original_id: 'second-new' },
          { ...firstMaster, original_id: 'first-new' },
          { ...firstSegment, original_id: 'first-new' },
        ],
      },
    })
  class FakeWatcher extends EventEmitter {
    close(): void {
      this.emit('close')
    }
  }
  const watcher = new FakeWatcher()
  vi.doMock('node-watch', () => ({ default: () => watcher }))
  vi.resetModules()
  const { create } = await import('../../../src/cli/commands/assemblies.ts')
  const output = new OutputCtl()
  let completions = 0
  vi.spyOn(output, 'debug').mockImplementation((message) => {
    if (!String(message).startsWith('COMPLETED')) return
    if (++completions === 1) watcher.emit('change', 'update', inputPath)
    else watcher.close()
  })
  nock('https://downloads.test')
    .get('/first-master')
    .twice()
    .reply(200, '#EXTM3U\nvideo/segment.ts\n')
    .get('/second-master')
    .twice()
    .reply(200, '#EXTM3U\nvideo/segment.ts\n')
    .get('/first-segment')
    .reply(200, 'first original')
    .get('/first-segment')
    .reply(200, 'first updated')
    .get('/second-segment')
    .reply(200, 'second original')
    .get('/second-segment')
    .reply(200, 'second updated')

  const result = await create(output, new Transloadit({ authKey: 'key', authSecret: 'secret' }), {
    inputs: [inputPath],
    output: `${outputDir}/`,
    watch: true,
    stepsData: { adaptive: { robot: '/video/adaptive', use: ':original' } },
  })
  expect(result.hasFailures).toBe(false)
  expect(completions).toBe(2)
  expect(await readFile(path.join(outputDir, firstDir, 'video', 'segment.ts'), 'utf8')).toBe(
    'first updated',
  )
  expect(await readFile(path.join(outputDir, secondDir, 'video', 'segment.ts'), 'utf8')).toBe(
    'second updated',
  )
})

it('accepts a standalone input and a directory containing the same basename', async () => {
  const { inputPath, outputDir, run, tempDir } = await fixture({
    resized: [{ name: 'result.png', url: 'https://downloads.test/result' }],
  })
  const directoryInput = path.join(tempDir, 'pictures')
  await mkdir(directoryInput)
  await writeFile(path.join(directoryInput, 'logo.png'), 'second input')
  nock('https://downloads.test').get('/result').twice().reply(200, 'result bytes')

  expect(await run(['-i', inputPath, '-i', directoryInput])).toBe(0)
  expect(await readFile(path.join(outputDir, 'result.png'), 'utf8')).toBe('result bytes')
  expect(
    await readFile(
      path.join(path.dirname(mappedOutputPath(outputDir, inputPath)), 'result.png'),
      'utf8',
    ),
  ).toBe('result bytes')
})

it('fails promptly when a regular file blocks an ordinary Step directory', async () => {
  const { inputPath, outputDir, run } = await fixture({
    thumbs: [{ name: 'result.png', url: 'https://downloads.test/image' }],
    text: [{ name: 'result.txt', url: 'https://downloads.test/text' }],
  })
  const resultDir = path.join(path.dirname(mappedOutputPath(outputDir, inputPath)), 'logo')
  await mkdir(resultDir, { recursive: true })
  await writeFile(path.join(resultDir, 'thumbs'), 'existing file')
  const lstat = fs.promises.lstat
  let probes = 0
  vi.spyOn(fs.promises, 'lstat').mockImplementation(async (...args) => {
    if (String(args[0]).startsWith(resultDir)) probes += 1
    // Bound the broken implementation so a failed regression does not hang the test worker.
    if (probes > 30) throw new Error('Filesystem probe budget exceeded')
    return await lstat(...args)
  })

  expect(await run(['-i', inputPath])).toBe(1)
  expect(probes).toBeLessThan(15)
  expect(await readFile(path.join(resultDir, 'thumbs'), 'utf8')).toBe('existing file')
})

it('discards a slow watch download when a newer result has already been saved', async () => {
  const { inputPath, outputDir } = await fixture({})
  const resultDir = path.dirname(mappedOutputPath(outputDir, inputPath))
  class FakeWatcher extends EventEmitter {
    close(): void {
      this.emit('close')
    }
  }
  const watcher = new FakeWatcher()
  let resolveWatcherReady: (() => void) | undefined
  const watcherReady = new Promise<void>((resolve) => {
    resolveWatcherReady = resolve
  })
  vi.doMock('node-watch', () => ({
    default: () => {
      resolveWatcherReady?.()
      return watcher
    },
  }))
  vi.resetModules()
  const { create } = await import('../../../src/cli/commands/assemblies.ts')
  let count = 0
  vi.mocked(Transloadit.prototype.createAssembly).mockImplementation(async () => ({
    assembly_id: String(++count),
  }))
  vi.mocked(Transloadit.prototype.awaitAssemblyCompletion).mockImplementation(async (id) => ({
    ok: 'ASSEMBLY_COMPLETED',
    results: { resized: [{ name: 'result.png', url: `https://downloads.test/${id}` }] },
  }))
  let resolveDownloadStarted: (() => void) | undefined
  const downloadStarted = new Promise<void>((resolve) => {
    resolveDownloadStarted = resolve
  })
  nock('https://downloads.test')
    .get('/1')
    .delayBody(120)
    .reply(200, () => {
      resolveDownloadStarted?.()
      return 'older result'
    })
    .get('/2')
    .reply(200, 'newer result')
  const output = new OutputCtl()
  vi.spyOn(output, 'debug').mockImplementation((message) => {
    if (String(message).startsWith('COMPLETED')) watcher.close()
  })

  const processing = create(output, new Transloadit({ authKey: 'key', authSecret: 'secret' }), {
    inputs: [inputPath],
    output: `${outputDir}/`,
    watch: true,
    stepsData: { resized: { robot: '/image/resize', use: ':original', width: 16 } },
  })
  await watcherReady
  await downloadStarted
  watcher.emit('change', 'update', inputPath)

  expect((await processing).hasFailures).toBe(false)
  expect(count).toBe(2)
  expect(await readFile(path.join(resultDir, 'result.png'), 'utf8')).toBe('newer result')
})

it('moves a linked Step together when an existing file occupies a rendition directory', async () => {
  const { inputPath, outputDir, run } = await fixture({
    adaptive: [
      { name: 'master.m3u8', url: 'https://downloads.test/master', meta: { relative_path: '' } },
      {
        name: 'segment.ts',
        url: 'https://downloads.test/segment',
        meta: { relative_path: 'video' },
      },
    ],
  })
  await mkdir(outputDir)
  await writeFile(path.join(outputDir, 'video'), 'existing file')
  nock('https://downloads.test')
    .get('/master')
    .reply(200, '#EXTM3U\nvideo/segment.ts\n')
    .get('/segment')
    .reply(200, 'stream bytes')

  expect(await run(['-i', inputPath])).toBe(0)
  expect(await readFile(path.join(outputDir, 'adaptive', 'video', 'segment.ts'), 'utf8')).toBe(
    'stream bytes',
  )
  expect(await readFile(path.join(outputDir, 'video'), 'utf8')).toBe('existing file')
})

it.for([
  'unchanged',
  'recreated',
  'casefold enabled',
])('rechecks watched filenames after reordering (%s)', async (change, context) => {
  const recreate = change !== 'unchanged'
  const { inputPath, outputDir } = await fixture({})
  if (recreate && fs.existsSync(path.join(path.dirname(inputPath), 'LOGO.PNG'))) {
    context.skip('The backing filesystem must support distinct case variants')
  }
  const resultDir = path.join(
    path.dirname(mappedOutputPath(outputDir, inputPath)),
    'logo',
    'resized',
  )
  class FakeWatcher extends EventEmitter {
    close(): void {
      this.emit('close')
    }
  }
  const watcher = new FakeWatcher()
  const remove = fs.promises.rm
  vi.spyOn(fs.promises, 'rm').mockImplementation(async (file, ...args) => {
    await remove(file, ...args)
    if (path.dirname(String(file)) === resultDir) watcher.emit('change', 'remove', file)
  })
  vi.doMock('node-watch', () => ({ default: () => watcher }))
  vi.resetModules()
  const { create } = await import('../../../src/cli/commands/assemblies.ts')
  let mounted = true
  if (recreate) {
    await mkdir(resultDir, { recursive: true })
    simulateFilenameRules(resultDir, (name) => (mounted ? name : foldCase(name)), foldCase)
  }
  const a = { name: recreate ? 'Photo.png' : 'a.png', url: 'https://downloads.test/a' }
  const b = { name: recreate ? 'photo.png' : 'b.png', url: 'https://downloads.test/b' }
  vi.mocked(Transloadit.prototype.awaitAssemblyCompletion)
    .mockResolvedValueOnce({ ok: 'ASSEMBLY_COMPLETED', results: { resized: [a, b] } })
    .mockResolvedValueOnce({ ok: 'ASSEMBLY_COMPLETED', results: { resized: [b, a] } })
  const output = new OutputCtl()
  let completions = 0
  vi.spyOn(output, 'error').mockImplementation(() => watcher.close())
  vi.spyOn(output, 'debug').mockImplementation((message) => {
    if (!String(message).startsWith('COMPLETED')) return
    if (++completions !== 1) return watcher.close()
    if (recreate) {
      if (change === 'recreated') fs.renameSync(resultDir, `${resultDir}-old`)
      else {
        fs.unlinkSync(path.join(resultDir, a.name))
        fs.unlinkSync(path.join(resultDir, b.name))
      }
      mounted = false
    }
    watcher.emit('change', 'update', inputPath)
  })
  nock('https://downloads.test')
    .get('/a')
    .reply(200, 'old a')
    .get('/b')
    .reply(200, 'old b')
    .get('/b')
    .reply(200, 'new b')
    .get('/a')
    .reply(200, 'new a')

  const result = await create(output, new Transloadit({ authKey: 'key', authSecret: 'secret' }), {
    inputs: [inputPath],
    output: `${outputDir}/`,
    watch: true,
    stepsData: { resized: { robot: '/image/resize', use: ':original', width: 16 } },
  })

  expect(result.hasFailures).toBe(false)
  const first = change === 'recreated' ? 'Photo__1.png' : a.name
  const second = change === 'casefold enabled' ? 'photo__1.png' : b.name
  expect(await readdir(resultDir)).toEqual([first, second])
  expect(await readFile(path.join(resultDir, first), 'utf8')).toBe('new a')
  expect(await readFile(path.join(resultDir, second), 'utf8')).toBe('new b')
})
