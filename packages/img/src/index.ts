import type { SmartCdnImageFormat, SmartCdnImageSignRequest } from '@transloadit/utils'

import type { TransloaditImageSource, TransloaditImageSourceProps } from './imageSource.ts'

import {
  getSmartCdnImageLimits,
  resolveSmartCdnImageFormats,
  resolveSmartCdnImageWidths,
  smartCdnImageMaxDimension,
} from '@transloadit/utils'

import { isOpaqueImageBackground, transparentImageBackground } from './imageBackground.ts'
import { getStorageImageReference, snapshotImageSource } from './imageSource.ts'

export type { SignSmartCdnImageRequest, SmartCdnImageSignRequest } from '@transloadit/utils'

export type { TransloaditImageSource } from './imageSource.ts'

/** Signed Built-in used by default for Transloadit Storage previews. */
export const transloaditStoragePreviewTemplate = 'builtin/file-preview@0.0.4'
/** Unsigned Built-in, served only under a server-declared public Storage prefix. */
export const transloaditPublicStoragePreviewTemplate = 'builtin/public-preview@0.0.3'

/** Storage Built-ins supported by this Viewer version use immutable asset/version inputs. */
export function isVersionedStorageTemplate(template: string): boolean {
  return (
    template === transloaditStoragePreviewTemplate ||
    template === 'builtin/storage-preview@0.0.4' ||
    template === transloaditPublicStoragePreviewTemplate
  )
}

/** Reject unsupported Storage pins instead of treating them as path-based customer Templates. */
export function assertSupportedStoragePreviewTemplate(template: string): void {
  if (
    /^builtin\/(?:file|storage|public)-preview(?:@|$)/.test(template) &&
    !isVersionedStorageTemplate(template)
  ) {
    throw new TypeError(
      'Remove the Storage preview template override to use the current Viewer default',
    )
  }
}

/** A rendition resolver receives the snapshotted source as context for authorization routes. */
export type ResolveTransloaditImage<Expiry extends number | undefined = number> = (
  request: SmartCdnImageSignRequest<Expiry>,
  source: TransloaditImageSource,
) => string
const defaultFallbackQuality = 75
const defaultResponsiveImageWidths: readonly number[] = [320, 640, 960, 1280, 1920, 2560, 3840]
const minimumMillisecondTimestamp = 1_000_000_000_000

/** Image formats emitted as modern Transloadit Storage preview sources. */
export type StoragePreviewFormat = SmartCdnImageFormat

/** At least one Storage preview format with its format-specific quality. */
export type StoragePreviewFormats = {
  [Format in StoragePreviewFormat]: Readonly<
    Record<Format, number> & Partial<Record<Exclude<StoragePreviewFormat, Format>, number>>
  >
}[StoragePreviewFormat]

/** One signed responsive-image candidate. */
export interface TransloaditImageCandidate {
  url: string
  width: number
}

/** Ordered candidates for one browser-selectable image format. */
export interface TransloaditImageSourceSet {
  candidates: readonly TransloaditImageCandidate[]
  format: StoragePreviewFormat
}

/** Serializable data consumed by framework renderers. */
export interface TransloaditImageModel {
  /** Ordered viewport-specific crops; each includes its own JPEG fallback. */
  artDirection?: readonly { media: string; model: TransloaditImageModel }[]
  /** Fixed URL expiry. Omitted when an adapter resolves fresh URLs after browser authorization. */
  expiresAt?: number
  fallbackUrl: string
  sources: readonly TransloaditImageSourceSet[]
}

interface TransloaditImageModelConfiguration<Expiry extends number | undefined = number> {
  /** Optional output width/height ratio; requests a server-side fillcrop instead of padding. */
  cropAspectRatio?: number
  expiresAt: Expiry
  /** Opaque JPEG background as #rrggbb or #rrggbbff. Defaults to white. */
  fallbackBackground?: string
  /** Optional JPEG width, capped by the resolved candidate ladder. */
  fallbackWidth?: number
  /** Encoding quality for the signed JPEG fallback. Defaults to 75. */
  fallbackQuality?: number
  formats?: StoragePreviewFormats
  /** Maximum candidate width, additionally bounded by the source and backend dimensions. */
  maximumWidth?: number
  /** Trusted compatible signed Template. Defaults to `builtin/file-preview@0.0.4`. */
  template?: string
  /** Requested intrinsic candidate widths. Defaults to a conservative ladder up to the source. */
  widths?: readonly number[]
}

/** Framework-neutral options for a responsive Transloadit Storage preview. */
export type TransloaditImageModelOptions<Expiry extends number | undefined = number> =
  TransloaditImageModelConfiguration<Expiry> & TransloaditImageSourceProps

function validateDimension(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1 || value > smartCdnImageMaxDimension) {
    throw new RangeError(`${name} must be an integer from 1 through ${smartCdnImageMaxDimension}`)
  }
}

function validatePositiveSafeInteger(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`)
  }
}

function validateTemplate(template: string): void {
  if (typeof template !== 'string' || template === '' || template.trim() !== template) {
    throw new TypeError('template must be a non-empty string without surrounding whitespace')
  }
  assertSupportedStoragePreviewTemplate(template)
}

function validateQuality(quality: number, name: string, maximum = 100): void {
  if (!Number.isInteger(quality) || quality < 1 || quality > maximum) {
    throw new RangeError(`${name} must be an integer from 1 through ${maximum}`)
  }
}

function getStorageHeight(candidateWidth: number, width: number, height: number): number {
  const candidateHeight = Math.max(1, Math.round((candidateWidth * height) / width))
  validateDimension(candidateHeight, 'candidate height')
  return candidateHeight
}

function getResponsiveImageWidths(
  widths: readonly number[] | undefined,
  maximumWidth: number,
): readonly number[] {
  if (widths !== undefined) return widths
  return [...defaultResponsiveImageWidths.filter((width) => width < maximumWidth), maximumWidth]
}

/** Creates one signed, serializable responsive preview of a Transloadit Storage object. */
export function createTransloaditImageModel<Expiry extends number | undefined = number>(
  options: TransloaditImageModelOptions<Expiry>,
  sign: ResolveTransloaditImage<Expiry>,
): TransloaditImageModel {
  const source = snapshotImageSource(options)
  const { path: src, width, height } = source
  const expiresAt = options.expiresAt
  const cropAspectRatio = options.cropAspectRatio
  const requestedMaximumWidth = options.maximumWidth
  const requestedFallbackWidth = options.fallbackWidth
  const fallbackBackground = options.fallbackBackground ?? '#ffffff'
  const fallbackQuality = options.fallbackQuality ?? defaultFallbackQuality
  const formats = options.formats === undefined ? undefined : { ...options.formats }
  const template = options.template ?? transloaditStoragePreviewTemplate
  const reference = isVersionedStorageTemplate(template)
    ? getStorageImageReference(source)
    : undefined
  const input = reference?.asset_id ?? src
  const { maxDimension, maxQuality } = getSmartCdnImageLimits(template)
  const widthsSnapshot = Array.isArray(options.widths) ? [...options.widths] : options.widths

  if (expiresAt !== undefined) {
    validatePositiveSafeInteger(expiresAt, 'expiresAt')
    if (expiresAt < minimumMillisecondTimestamp)
      throw new RangeError('expiresAt must be a millisecond timestamp')
  }
  if (typeof sign !== 'function') throw new TypeError('sign must be a function')
  validateQuality(fallbackQuality, 'fallbackQuality', maxQuality)
  const resolvedFormats = resolveSmartCdnImageFormats(formats)
  for (const { quality } of resolvedFormats) validateQuality(quality, 'quality', maxQuality)
  validateTemplate(template)
  if (!isOpaqueImageBackground(fallbackBackground)) {
    throw new TypeError('fallbackBackground must be an opaque #rrggbb or #rrggbbff color')
  }
  if (
    cropAspectRatio !== undefined &&
    (!Number.isFinite(cropAspectRatio) || cropAspectRatio <= 0)
  ) {
    throw new RangeError('cropAspectRatio must be a positive finite number')
  }
  if (requestedMaximumWidth !== undefined)
    validatePositiveSafeInteger(requestedMaximumWidth, 'maximumWidth')
  if (requestedFallbackWidth !== undefined)
    validatePositiveSafeInteger(requestedFallbackWidth, 'fallbackWidth')

  const ratioWidth = cropAspectRatio ?? width
  const ratioHeight = cropAspectRatio === undefined ? height : 1
  const heightLimitedWidth =
    cropAspectRatio === undefined
      ? Number((BigInt(maxDimension) * BigInt(width)) / BigInt(height))
      : Math.floor(maxDimension * cropAspectRatio)
  if (heightLimitedWidth < 1) {
    throw new RangeError('display aspect ratio cannot fit within backend dimensions')
  }
  const maximumWidth = Math.min(
    width,
    maxDimension,
    heightLimitedWidth,
    cropAspectRatio === undefined ? width : Math.floor(height * cropAspectRatio),
    requestedMaximumWidth ?? width,
  )
  if (maximumWidth < 1) {
    throw new RangeError(
      'source dimensions and cropAspectRatio must allow a crop at least one pixel wide',
    )
  }
  const widths = resolveSmartCdnImageWidths(
    getResponsiveImageWidths(widthsSnapshot, maximumWidth),
    maximumWidth,
  )
  const sources = resolvedFormats.map(({ format, quality }) => ({
    candidates: widths.map((candidateWidth) => ({
      url: sign(
        {
          expiresAt,
          input,
          template,
          urlParams: {
            ...(reference === undefined ? {} : { v: reference.version_id }),
            bg: transparentImageBackground,
            f: format,
            h: getStorageHeight(candidateWidth, ratioWidth, ratioHeight),
            q: quality,
            r: cropAspectRatio === undefined ? 'pad' : 'fillcrop',
            w: candidateWidth,
          },
        },
        source,
      ),
      width: candidateWidth,
    })),
    format,
  }))
  const fallbackWidth = Math.min(requestedFallbackWidth ?? width, Math.max(...widths))
  const fallbackUrl = sign(
    {
      expiresAt,
      input,
      template,
      urlParams: {
        ...(reference === undefined ? {} : { v: reference.version_id }),
        bg: fallbackBackground,
        f: 'jpg',
        h: getStorageHeight(fallbackWidth, ratioWidth, ratioHeight),
        q: fallbackQuality,
        r: cropAspectRatio === undefined ? 'pad' : 'fillcrop',
        w: fallbackWidth,
      },
    },
    source,
  )

  return { expiresAt, fallbackUrl, sources }
}
