import type { Portal, PortalLink, PortalSummary } from '../../portals.ts'

import { Command, Option } from 'clipanion'

import { damPortalAccents, damPortalStates } from '../../alphalib/types/damPortal.ts'
import { CliInputError } from '../errors.ts'
import { AuthenticatedCommand } from './BaseCommand.ts'

const category = 'File Library Portals (alpha)'
const alphaNotice = 'The Portal API is in alpha and may change.'

/** Reads a guest password from stdin, so it never lands in shell history or the process list. */
async function readPasswordFromStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    throw new CliInputError('Pipe the Portal password into stdin, for example from a secret store.')
  }
  process.stdin.setEncoding('utf8')
  let password = ''
  for await (const chunk of process.stdin) password += chunk
  // Pipes and heredocs usually end with one line break that is not part of the password.
  return password.replace(/\r?\n$/u, '')
}

function describeSummary(portal: PortalSummary): string {
  return `${portal.id}\t${portal.state}\t${JSON.stringify(portal.title)}\t${portal.url}`
}

function describePortal(portal: Portal): string {
  const lines = [
    `Portal ${portal.id}: ${JSON.stringify(portal.title)}`,
    `State: ${portal.state}${portal.has_password ? ', password protected' : ', no password'}`,
    `URL: ${portal.url}`,
    `Revision: ${portal.revision}`,
  ]
  if (portal.expires_at) lines.push(`Expires: ${portal.expires_at}`)
  for (const folder of portal.folders) {
    lines.push(`Folder: ${folder.path ?? '(deleted)'}${folder.available ? '' : ' (unavailable)'}`)
  }
  for (const file of portal.files) lines.push(`File: ${file.path}\t${file.size} bytes`)
  if (portal.more_files) lines.push('…and more files in the shared folders')
  return lines.join('\n')
}

function describeLink(link: PortalLink): string {
  const permissions = link.permissions
    ? Object.entries(link.permissions)
        .filter(([, allowed]) => allowed)
        .map(([permission]) => permission)
    : []
  return `${link.id}\t${link.role}\t${permissions.length > 0 ? permissions.join(',') : 'view'}\t${link.expires_at ?? 'no expiry'}`
}

/** Fails early with a readable message instead of an opaque API refusal. */
function oneOf<Value extends string>(
  value: string | undefined,
  allowed: readonly Value[],
  flag: string,
): Value | undefined {
  if (value === undefined) return undefined
  const match = allowed.find((candidate) => candidate === value)
  if (match === undefined) {
    throw new CliInputError(`${flag} must be one of: ${allowed.join(', ')}`)
  }
  return match
}

export class PortalsCreateCommand extends AuthenticatedCommand {
  static override paths = [['portals', 'create']]
  static override usage = Command.Usage({
    category,
    description: 'Create a File Library Portal that shares folders or files with guests',
    details: `Shares either folders (--folder, always showing their current files) or a selection of files (--file). Leave both out to create an empty Portal and add files later. A new Portal is a draft; publish it with \`portals update --state published\`. Needs an Auth Key with the dam_portals:write scope. ${alphaNotice}`,
    examples: [
      [
        'Share a folder',
        'transloadit portals create --title "Spring campaign" --folder campaigns/spring',
      ],
      [
        'Share files behind a password',
        'printf %s "$PORTAL_PASSWORD" | transloadit portals create --title "Brief" --file briefs/q1.pdf --password-stdin',
      ],
    ],
  })

  title = Option.String('--title', { required: true, description: 'Title guests see' })
  description = Option.String('--description', { description: 'Text guests see below the title' })
  folders = Option.Array('--folder', {
    description: 'Workspace-relative folder to share (repeatable, up to 20)',
  })
  files = Option.Array('--file', {
    description: 'Workspace-relative file to share (repeatable, up to 500)',
  })
  allowDownloads = Option.Boolean('--allow-downloads', false, {
    description: 'Let guests download originals and ZIP archives',
  })
  expiresAt = Option.String('--expires-at', {
    description: 'ISO 8601 time after which guests can no longer open the Portal',
  })
  passwordStdin = Option.Boolean('--password-stdin', false, {
    description: 'Read the guest password (8 to 256 characters) from stdin',
  })

  protected async run(): Promise<number | undefined> {
    const portal = await this.client.createPortal({
      title: this.title,
      description: this.description,
      folders: this.folders,
      files: this.files,
      allow_downloads: this.allowDownloads,
      expires_at: this.expiresAt,
      password: this.passwordStdin ? await readPasswordFromStdin() : undefined,
    })
    this.output.print(describePortal(portal), portal)
    return undefined
  }
}

export class PortalsListCommand extends AuthenticatedCommand {
  static override paths = [['portals', 'list']]
  static override usage = Command.Usage({
    category,
    description: 'List the Workspace’s File Library Portals',
    details: `Prints one page of Portals. Pass the printed cursor as --cursor for the next page. Needs an Auth Key with the dam_portals:read or dam_portals:write scope. ${alphaNotice}`,
    examples: [['List Portals', 'transloadit portals list']],
  })

  cursor = Option.String('--cursor', { description: 'next_cursor from the previous page' })

  protected async run(): Promise<number | undefined> {
    const page = await this.client.listPortals({ cursor: this.cursor })
    this.output.print(
      page.portals.length === 0
        ? 'No Portals found.'
        : page.portals.map(describeSummary).join('\n'),
      page,
    )
    if (page.next_cursor !== null) {
      this.output.notice(`More Portals: pass --cursor ${page.next_cursor}`)
    }
    return undefined
  }
}

export class PortalsGetCommand extends AuthenticatedCommand {
  static override paths = [['portals', 'get']]
  static override usage = Command.Usage({
    category,
    description: 'Show a File Library Portal with its folders and files',
    details: `Needs an Auth Key with the dam_portals:read or dam_portals:write scope. ${alphaNotice}`,
    examples: [['Show a Portal', 'transloadit portals get PORTAL_ID']],
  })

  portalId = Option.String({ required: true })

  protected async run(): Promise<number | undefined> {
    const portal = await this.client.getPortal(this.portalId)
    this.output.print(describePortal(portal), portal)
    return undefined
  }
}

export class PortalsUpdateCommand extends AuthenticatedCommand {
  static override paths = [['portals', 'update']]
  static override usage = Command.Usage({
    category,
    description: 'Change a File Library Portal’s settings, branding or state',
    details: `Only the given settings change. Publishing a Portal without a password, or removing the password of a published one, lets anyone with its URL open it, so it is refused without --allow-passwordless. Pass --revision from \`portals get\` to refuse the change when the Portal changed meanwhile. Needs an Auth Key with the dam_portals:write scope. ${alphaNotice}`,
    examples: [
      [
        'Publish behind a password',
        'printf %s "$PORTAL_PASSWORD" | transloadit portals update PORTAL_ID --state published --password-stdin',
      ],
      [
        'Publish without a password',
        'transloadit portals update PORTAL_ID --state published --allow-passwordless',
      ],
      ['Close a Portal', 'transloadit portals update PORTAL_ID --state disabled'],
    ],
  })

  portalId = Option.String({ required: true })
  revision = Option.String('--revision', {
    description: 'Refuse the change unless the Portal still has this revision',
  })
  title = Option.String('--title', { description: 'New title' })
  description = Option.String('--description', { description: 'New description' })
  allowDownloads = Option.Boolean('--allow-downloads', {
    description: 'Let guests download originals (--no-allow-downloads to stop)',
  })
  expiresAt = Option.String('--expires-at', { description: 'New ISO 8601 expiry' })
  neverExpires = Option.Boolean('--never-expires', false, {
    description: 'Keep the Portal open indefinitely',
  })
  passwordStdin = Option.Boolean('--password-stdin', false, {
    description: 'Read a new guest password from stdin; signs guests out',
  })
  removePassword = Option.Boolean('--remove-password', false, {
    description: 'Remove the guest password; signs guests out',
  })
  folders = Option.Array('--folder', {
    description: 'Replace the shared folders of a folder Portal (repeatable)',
  })
  brandName = Option.String('--brand-name', { description: 'Name in the Portal header' })
  accent = Option.String('--accent', {
    description: `Brand color: ${damPortalAccents.join(', ')}`,
  })
  socialSharing = Option.Boolean('--social-sharing', {
    description: 'Show social sharing buttons (--no-social-sharing to hide)',
  })
  state = Option.String('--state', { description: damPortalStates.join(', ') })
  allowPasswordless = Option.Boolean('--allow-passwordless', false, {
    description: 'Confirm that the Portal may be published without a password',
  })

  protected async run(): Promise<number | undefined> {
    if (this.expiresAt !== undefined && this.neverExpires) {
      throw new CliInputError('Use either --expires-at or --never-expires, not both.')
    }
    if (this.passwordStdin && this.removePassword) {
      throw new CliInputError('Use either --password-stdin or --remove-password, not both.')
    }
    const password = this.passwordStdin
      ? await readPasswordFromStdin()
      : this.removePassword
        ? null
        : undefined
    const portal = await this.client.updatePortal(this.portalId, {
      revision: this.revision,
      title: this.title,
      description: this.description,
      allow_downloads: this.allowDownloads,
      expires_at: this.neverExpires ? null : this.expiresAt,
      password,
      folders: this.folders,
      brand_name: this.brandName,
      accent: oneOf(this.accent, damPortalAccents, '--accent'),
      show_social_sharing: this.socialSharing,
      state: oneOf(this.state, damPortalStates, '--state'),
      allow_passwordless: this.allowPasswordless ? true : undefined,
    })
    this.output.print(describePortal(portal), portal)
    return undefined
  }
}

export class PortalsDeleteCommand extends AuthenticatedCommand {
  static override paths = [['portals', 'delete']]
  static override usage = Command.Usage({
    category,
    description: 'Delete a File Library Portal and its guest links',
    details: `The shared files stay in the File Library. Needs an Auth Key with the dam_portals:write scope. ${alphaNotice}`,
    examples: [['Delete a Portal', 'transloadit portals delete PORTAL_ID']],
  })

  portalId = Option.String({ required: true })
  revision = Option.String('--revision', {
    description: 'Refuse the deletion unless the Portal still has this revision',
  })

  protected async run(): Promise<number | undefined> {
    const result = await this.client.deletePortal(this.portalId, { revision: this.revision })
    this.output.print(`Deleted Portal ${result.portal_id}.`, result)
    return undefined
  }
}

export class PortalsAddFilesCommand extends AuthenticatedCommand {
  static override paths = [['portals', 'add-files']]
  static override usage = Command.Usage({
    category,
    description: 'Add files to a File Library Portal that shares a selection of files',
    details: `Files already in the Portal are skipped. A Portal holds up to 500 files. Needs an Auth Key with the dam_portals:write scope. ${alphaNotice}`,
    examples: [
      ['Add two files', 'transloadit portals add-files PORTAL_ID briefs/q1.pdf briefs/q2.pdf'],
    ],
  })

  portalId = Option.String({ required: true })
  files = Option.Rest({ required: 1 })
  revision = Option.String('--revision', {
    description: 'Refuse the change unless the Portal still has this revision',
  })

  protected async run(): Promise<number | undefined> {
    const result = await this.client.addPortalFiles(this.portalId, {
      files: this.files,
      revision: this.revision,
    })
    this.output.print(
      `Added ${result.added} file(s)${result.duplicates > 0 ? `; ${result.duplicates} already in the Portal` : ''}.`,
      result,
    )
    return undefined
  }
}

export class PortalsLinksCreateCommand extends AuthenticatedCommand {
  static override paths = [['portals', 'links', 'create']]
  static override usage = Command.Usage({
    category,
    description: 'Create a guest link that opens a File Library Portal without its password',
    details: `Anyone holding the printed URL can open the Portal with the link’s permissions, so share it like a password. It is shown only once. Revoke it with \`portals links revoke\`. Needs an Auth Key with the dam_portals:write scope. ${alphaNotice}`,
    examples: [
      ['View-only link', 'transloadit portals links create PORTAL_ID'],
      [
        'Link that may download, expiring at the end of the year',
        'transloadit portals links create PORTAL_ID --download --expires-at 2026-12-31T23:59:59Z',
      ],
    ],
  })

  portalId = Option.String({ required: true })
  download = Option.Boolean('--download', false, {
    description: 'Let guests with this link download originals and ZIP archives',
  })
  add = Option.Boolean('--add', false, { description: 'Let guests with this link add files' })
  modify = Option.Boolean('--modify', false, {
    description: 'Let guests with this link rename and replace files',
  })
  expiresAt = Option.String('--expires-at', {
    description: 'ISO 8601 time when the link stops working',
  })

  protected async run(): Promise<number | undefined> {
    const result = await this.client.createPortalLink(this.portalId, {
      download: this.download,
      add: this.add,
      modify: this.modify,
      expires_at: this.expiresAt,
    })
    this.output.notice(
      'Anyone with this URL can open the Portal. It is shown only once; store it now.',
    )
    this.output.print(result.url, result)
    return undefined
  }
}

export class PortalsLinksListCommand extends AuthenticatedCommand {
  static override paths = [['portals', 'links', 'list']]
  static override usage = Command.Usage({
    category,
    description: 'List a File Library Portal’s guest links',
    details: `Their secret URLs are not shown again. Needs an Auth Key with the dam_portals:read or dam_portals:write scope. ${alphaNotice}`,
    examples: [['List guest links', 'transloadit portals links list PORTAL_ID']],
  })

  portalId = Option.String({ required: true })

  protected async run(): Promise<number | undefined> {
    const links = await this.client.listPortalLinks(this.portalId)
    this.output.print(links.length === 0 ? 'No guest links.' : links.map(describeLink).join('\n'), {
      links,
    })
    return undefined
  }
}

export class PortalsLinksRevokeCommand extends AuthenticatedCommand {
  static override paths = [['portals', 'links', 'revoke']]
  static override usage = Command.Usage({
    category,
    description: 'Revoke a File Library Portal guest link',
    details: `Its URL stops working. Needs an Auth Key with the dam_portals:write scope. ${alphaNotice}`,
    examples: [['Revoke a link', 'transloadit portals links revoke PORTAL_ID LINK_ID']],
  })

  portalId = Option.String({ required: true })
  linkId = Option.String({ required: true })

  protected async run(): Promise<number | undefined> {
    const result = await this.client.revokePortalLink(this.portalId, this.linkId)
    this.output.print(`Revoked guest link ${result.link_id}.`, result)
    return undefined
  }
}
