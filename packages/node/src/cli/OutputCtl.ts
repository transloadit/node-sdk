/**
 * Log levels following syslog severity (https://en.wikipedia.org/wiki/Syslog#Severity_level)
 * Lower numbers = more severe, higher numbers = more verbose
 */
const LOG_LEVEL = {
  ERR: 3, // Error conditions
  WARN: 4, // Warning conditions
  NOTICE: 5, // Normal but significant (default)
  INFO: 6, // Informational
  DEBUG: 7, // Debug-level messages
  TRACE: 8, // Most verbose/detailed
} as const

export type LogLevelName = keyof typeof LOG_LEVEL
export type LogLevelValue = (typeof LOG_LEVEL)[LogLevelName]

export const LOG_LEVEL_DEFAULT: LogLevelValue = LOG_LEVEL.NOTICE

/** Valid log level names for CLI parsing */
export const LOG_LEVEL_NAMES = Object.keys(LOG_LEVEL).map((k) =>
  k.toLowerCase(),
) as Lowercase<LogLevelName>[]

/** Valid numeric log level values */
const LOG_LEVEL_VALUES = new Set(Object.values(LOG_LEVEL))

/** Parse a log level string (name or number) to its numeric value */
export function parseLogLevel(level: string): LogLevelValue {
  // Try parsing as number first
  const num = Number(level)
  if (!Number.isNaN(num)) {
    if (LOG_LEVEL_VALUES.has(num as LogLevelValue)) {
      return num as LogLevelValue
    }
    throw new Error(
      `Invalid log level: ${level}. Valid values: ${[...LOG_LEVEL_VALUES].join(', ')} or ${LOG_LEVEL_NAMES.join(', ')}`,
    )
  }

  // Try as level name
  const upper = level.toUpperCase() as LogLevelName
  if (upper in LOG_LEVEL) {
    return LOG_LEVEL[upper]
  }
  throw new Error(
    `Invalid log level: ${level}. Valid levels: ${LOG_LEVEL_NAMES.join(', ')} or ${[...LOG_LEVEL_VALUES].join(', ')}`,
  )
}

export interface OutputCtlOptions {
  logLevel?: LogLevelValue
  jsonMode?: boolean
}

/** Interface for output controllers (used to allow test mocks) */
export interface IOutputCtl {
  error(msg: unknown): void
  warn(msg: unknown): void
  notice(msg: unknown): void
  info(msg: unknown): void
  debug(msg: unknown): void
  trace(msg: unknown): void
  /** An undefined simple value emits JSON only, preserving binary or URL stdout in text mode. */
  print(simple: unknown, json: unknown): void
}

export default class OutputCtl implements IOutputCtl {
  private json: boolean
  private logLevel: LogLevelValue
  #hasReportedError = false

  constructor({ logLevel = LOG_LEVEL_DEFAULT, jsonMode = false }: OutputCtlOptions = {}) {
    this.json = jsonMode
    this.logLevel = logLevel

    process.stdout.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EPIPE') {
        process.exitCode = 0
      }
    })
    process.stderr.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EPIPE') {
        process.exitCode = 0
      }
    })
  }

  /** Whether a command reported an error, also if the log level kept it from being printed. */
  get hasReportedError(): boolean {
    return this.#hasReportedError
  }

  error(msg: unknown): void {
    this.#hasReportedError = true
    if (this.logLevel >= LOG_LEVEL.ERR) console.error('err    ', msg)
  }

  warn(msg: unknown): void {
    if (this.logLevel >= LOG_LEVEL.WARN) console.error('warn   ', msg)
  }

  notice(msg: unknown): void {
    if (this.logLevel >= LOG_LEVEL.NOTICE) console.error('notice ', msg)
  }

  info(msg: unknown): void {
    if (this.logLevel >= LOG_LEVEL.INFO) console.error('info   ', msg)
  }

  debug(msg: unknown): void {
    if (this.logLevel >= LOG_LEVEL.DEBUG) console.error('debug  ', msg)
  }

  trace(msg: unknown): void {
    if (this.logLevel >= LOG_LEVEL.TRACE) console.error('trace  ', msg)
  }

  print(simple: unknown, json: unknown): void {
    if (this.json) console.log(JSON.stringify(json))
    else if (typeof simple === 'string') console.log(simple)
    else if (simple !== undefined) console.dir(simple, { depth: null })
  }
}
