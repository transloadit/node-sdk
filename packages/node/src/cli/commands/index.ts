import { Builtins, Cli } from 'clipanion'

import packageJson from '../../../package.json' with { type: 'json' }
import { intentCommands } from '../intentCommands.ts'
import {
  AssembliesCreateCommand,
  AssembliesDeleteCommand,
  AssembliesGetCommand,
  AssembliesLintCommand,
  AssembliesListCommand,
  AssembliesReplayCommand,
  AssemblyInstructionsCompileCommand,
  RunCommand,
} from './assemblies.ts'
import {
  AuthHelpCommand,
  SignatureCommand,
  SmartCdnSignatureCommand,
  TokenCommand,
} from './auth.ts'
import { BillsGetCommand } from './bills.ts'
import { DocsRobotsGetCommand, DocsRobotsListCommand } from './docs.ts'
import { ImageInitCommand } from './image.ts'
import { InitCommand } from './init.ts'
import { AuthLoginCommand, AuthLogoutCommand, AuthStatusCommand } from './login.ts'
import { NotificationsReplayCommand } from './notifications.ts'
import { OnboardInitCommand } from './onboard.ts'
import {
  PortalsAddFilesCommand,
  PortalsCreateCommand,
  PortalsDeleteCommand,
  PortalsGetCommand,
  PortalsLinksCreateCommand,
  PortalsLinksListCommand,
  PortalsLinksRevokeCommand,
  PortalsListCommand,
  PortalsUpdateCommand,
} from './portals.ts'
import {
  StorageListCommand,
  StoragePublicationsCommand,
  StoragePublishCommand,
  StorageReceiptsSyncCommand,
  StorageStoreCommand,
  StorageUnpublishCommand,
} from './storage.ts'
import {
  TemplatesCreateCommand,
  TemplatesDeleteCommand,
  TemplatesGetCommand,
  TemplatesListCommand,
  TemplatesModifyCommand,
  TemplatesSyncCommand,
} from './templates.ts'
import { UploadCommand } from './upload.ts'

export function createCli(): Cli {
  const cli = new Cli({
    binaryLabel: 'Transloadit CLI',
    binaryName: 'transloadit',
    binaryVersion: packageJson.version,
  })

  // Built-in commands
  cli.register(Builtins.HelpCommand)
  cli.register(Builtins.VersionCommand)
  cli.register(InitCommand)
  cli.register(OnboardInitCommand)

  // Auth commands (signature generation)
  cli.register(AuthHelpCommand)
  cli.register(SignatureCommand)
  cli.register(SmartCdnSignatureCommand)
  cli.register(TokenCommand)
  cli.register(AuthLoginCommand)
  cli.register(AuthLogoutCommand)
  cli.register(AuthStatusCommand)

  // Assemblies commands
  cli.register(AssembliesCreateCommand)
  cli.register(AssembliesListCommand)
  cli.register(AssembliesGetCommand)
  cli.register(AssembliesDeleteCommand)
  cli.register(AssembliesReplayCommand)
  cli.register(AssembliesLintCommand)

  // Templates commands
  cli.register(TemplatesCreateCommand)
  cli.register(TemplatesGetCommand)
  cli.register(TemplatesModifyCommand)
  cli.register(TemplatesDeleteCommand)
  cli.register(TemplatesListCommand)
  cli.register(TemplatesSyncCommand)

  // Bills commands
  cli.register(BillsGetCommand)

  // Notifications commands
  cli.register(NotificationsReplayCommand)

  // Uploads commands
  cli.register(UploadCommand)
  cli.register(StorageStoreCommand)
  cli.register(StorageListCommand)
  cli.register(StoragePublicationsCommand)
  cli.register(StoragePublishCommand)
  cli.register(StorageUnpublishCommand)
  cli.register(StorageReceiptsSyncCommand)
  cli.register(ImageInitCommand)

  // File Library Portal commands (alpha)
  cli.register(PortalsCreateCommand)
  cli.register(PortalsListCommand)
  cli.register(PortalsGetCommand)
  cli.register(PortalsUpdateCommand)
  cli.register(PortalsDeleteCommand)
  cli.register(PortalsAddFilesCommand)
  cli.register(PortalsLinksCreateCommand)
  cli.register(PortalsLinksListCommand)
  cli.register(PortalsLinksRevokeCommand)

  // Prompt-to-Assembly-Instructions commands
  cli.register(AssemblyInstructionsCompileCommand)
  cli.register(RunCommand)

  // Documentation commands (offline metadata)
  cli.register(DocsRobotsListCommand)
  cli.register(DocsRobotsGetCommand)

  // Intent-first commands
  for (const command of intentCommands) {
    cli.register(command)
  }

  return cli
}
