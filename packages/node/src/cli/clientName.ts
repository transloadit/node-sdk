import packageJson from '../../package.json' with { type: 'json' }

/**
 * Client identity the CLI reports in the `Transloadit-Client` header. It names the CLI first and
 * keeps the SDK version, so CLI traffic can be told apart from direct SDK use. API2 stores at most
 * 300 characters.
 */
export const cliClientName = `transloadit-cli:${packageJson.version}, node-sdk:${packageJson.version}`
