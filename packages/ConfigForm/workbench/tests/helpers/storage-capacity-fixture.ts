import type { ProjectDocument, ProjectEmbeddedResourceWrite, ProjectRecoveryDraftCapture, ProjectRepositoryCommitInput, ProjectRepositoryCreateInput, WorkspaceArchiveCounts } from '@moluoxixi/config-form-model'
import type { StorageAdapter } from '../../src/storage/types'
import { semanticChecksum, sha256ContentHash } from '@moluoxixi/config-form-model'
import { createStudioNode, createStudioProject } from '@moluoxixi/config-form-studio'
import { copyTemplate, createBlankTemplate } from '../../src/project/templates/services/library'

// The original small contract fixture is shared with the capacity cases.
export function chat(text: string) {
  const reference = { id: 'title-reference', label: 'Intake title', target: { surfaceId: 'home', nodeId: 'title' } }
  return {
    activeId: 'session',
    sessions: [{
      id: 'session',
      created: 1,
      draft: {
        text: 'next',
        attachments: [{ id: 'brief', name: 'brief.txt', mediaType: 'text/plain', data: 'Title should describe the intake form.' }],
        references: [reference],
        annotations: [{ ...reference, id: 'check-title', text: 'Check this heading.' }],
      },
      pending: [{ id: 'next-turn', transcript: 'Check the updated title.' }],
      turns: [{
        id: 'turn',
        state: 'done',
        prompt: 'Review the page',
        reply: text,
        tools: [{ id: 'read', name: 'Read page', status: 'done', output: { title: 'Intake page' } }],
        tasks: [{ id: 'review', label: 'Review selected title', status: 'done' }],
      }],
    }],
  }
}

export async function populate(adapter: StorageAdapter) {
  const document = createStudioProject({ id: 'intake', name: 'Intake', preset: 'studio' })
  const node = createStudioNode({ id: 'title', component: 'native.title', preset: 'studio', props: { text: 'Intake page' } })
  Object.assign(document.surfacesById.home!.graph.nodesById, node.nodesById)
  document.surfacesById.home!.graph.root.push(...node.root)
  const bytes = new Uint8Array([99, 111, 112, 121])
  const contentHash = await sha256ContentHash(bytes)
  document.resources.cover = { id: 'cover', name: 'Cover', fileName: 'cover.bin', mediaType: 'application/octet-stream', kind: 'embedded', contentHash, byteLength: bytes.length }
  await adapter.projects.create({ document, embeddedContents: [{ resourceId: 'cover', contentHash, bytes }] })
  const template = copyTemplate(createBlankTemplate('studio', 'page'), 'Reusable intake')
  const { providerId: _, ...seed } = template
  await adapter.records.write('templates', [{ key: template.manifest.id, value: seed }])
  await adapter.records.write('conversations', [{ key: document.id, value: chat('Page reviewed') }])
  await adapter.records.write('preferences', [{ key: 'appearance', value: { theme: 'light' } }])
  return { document, bytes, contentHash, template }
}

export function updateTitle(document: Awaited<ReturnType<typeof populate>>['document'], text: string) {
  const edited = structuredClone(document)
  edited.surfacesById.home!.graph.nodesById.title!.props.text = text
  return edited
}

/** All sizes describe content before archive Base64/JSON expansion. */
export interface CapacityProfile {
  name: string
  projects: number
  pagesPerProject: number
  /** Includes the initial revision 0. Each later revision changes every page. */
  versionsPerProject: number
  nodesPerPage: number
  resourcesPerProject: number
  resourceBytes: number
  sessionsPerProject: number
  turnsPerSession: number
  attachmentsPerSession: number
  attachmentBytes: number
  turnTextBytes: number
  /** The first N projects have a full recovery draft, including their bytes. */
  draftProjects: number
}

const KiB = 1024
const MiB = KiB * KiB

export const capacityProfiles: Record<string, CapacityProfile> = {
  smoke: { name: 'smoke', projects: 4, pagesPerProject: 3, versionsPerProject: 3, nodesPerPage: 4, resourcesPerProject: 2, resourceBytes: 8 * KiB, sessionsPerProject: 2, turnsPerSession: 4, attachmentsPerSession: 1, attachmentBytes: KiB, turnTextBytes: 256, draftProjects: 1 },
  projects: { name: 'projects', projects: 50, pagesPerProject: 10, versionsPerProject: 6, nodesPerPage: 10, resourcesPerProject: 2, resourceBytes: 16 * KiB, sessionsPerProject: 3, turnsPerSession: 10, attachmentsPerSession: 1, attachmentBytes: 2 * KiB, turnTextBytes: 256, draftProjects: 5 },
  media: { name: 'media', projects: 8, pagesPerProject: 4, versionsPerProject: 3, nodesPerPage: 6, resourcesPerProject: 4, resourceBytes: 2 * MiB, sessionsPerProject: 2, turnsPerSession: 6, attachmentsPerSession: 1, attachmentBytes: 8 * KiB, turnTextBytes: 512, draftProjects: 1 },
  chat: { name: 'chat', projects: 20, pagesPerProject: 3, versionsPerProject: 3, nodesPerPage: 4, resourcesPerProject: 1, resourceBytes: 8 * KiB, sessionsPerProject: 10, turnsPerSession: 50, attachmentsPerSession: 2, attachmentBytes: 32 * KiB, turnTextBytes: 2048, draftProjects: 2 },
}

export interface CapacityResource {
  projectIndex: number
  resourceIndex: number
  revision: number
  resourceId: string
  byteLength: number
  contentHash: string
  seed: number
}

export interface CapacityProjectWrite {
  kind: 'create' | 'commit'
  stage: 'populate' | 'edit'
  projectId: string
  revision: number
  durationMs: number
}

/** Retains only identities and hashes; binary content is rebuilt one project at a time. */
export interface CapacityFixture {
  profile: CapacityProfile
  projectIds: string[]
  revisions: number[]
  resources: CapacityResource[][]
  /** Full canonical document SHA-256, indexed by project and repository revision. */
  documentHashes: string[][]
  /** Successful repository calls only; input construction and expected hashes are excluded. */
  projectWrites: CapacityProjectWrite[]
  expectedCounts: WorkspaceArchiveCounts
  /** Attachments in the first turn's input and the pending draft, both persisted. */
  attachments: number
  /** UTF-8 payload bytes; not included in WorkspaceArchiveCounts.bytes. */
  attachmentBytes: number
}

export interface CapacityReadResult extends WorkspaceArchiveCounts {
  attachments: number
  attachmentBytes: number
}

function assertProfile(profile: CapacityProfile): void {
  if (!/^[a-z0-9-]+$/u.test(profile.name))
    throw new TypeError('Capacity profile names use lowercase letters, numbers and hyphens.')
  for (const [key, value] of Object.entries(profile)) {
    if (key !== 'name' && (!Number.isSafeInteger(value) || Number(value) < 0))
      throw new RangeError(`Invalid capacity profile field: ${key}`)
  }
  if (!profile.projects || !profile.pagesPerProject || !profile.versionsPerProject || !profile.nodesPerPage || !profile.turnsPerSession
    || profile.draftProjects > profile.projects || (profile.resourcesPerProject > 0 && profile.resourceBytes < 1)) {
    throw new RangeError('Capacity dimensions must describe at least one project, page, version, node and turn; drafts cannot exceed projects.')
  }
}

function resourceSeed(project: number, resource: number, revision: number): number {
  // Different content in every project/resource/version prevents SQLite hash deduplication
  // from making the capacity workload unrealistically small.
  return (Math.imul(project + 1, 73856093) ^ Math.imul(resource + 1, 19349663) ^ Math.imul(revision + 1, 83492791)) >>> 0 || 1
}

function resourceBytes(resource: Pick<CapacityResource, 'seed' | 'byteLength'>): Uint8Array {
  const bytes = new Uint8Array(resource.byteLength)
  let state = resource.seed
  for (let index = 0; index < bytes.length; index++) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    bytes[index] = state & 0xFF
  }
  return bytes
}

function currentResources(fixture: CapacityFixture, projectIndex: number, revision: number): CapacityResource[] {
  const version = Math.min(revision, fixture.profile.versionsPerProject - 1)
  return fixture.resources[projectIndex]!.filter(resource => resource.resourceIndex === 0 ? resource.revision === version : resource.revision === 0)
}

function textPayload(label: string, length: number): string {
  return `${label}|`.repeat(Math.ceil(length / (label.length + 1))).slice(0, length)
}

function capacityDocument(fixture: CapacityFixture, projectIndex: number, revision: number): ProjectDocument {
  const profile = fixture.profile
  const document = createStudioProject({ id: fixture.projectIds[projectIndex]!, name: `Capacity ${profile.name} ${projectIndex}`, preset: 'studio' })
  const pageSeed = document.surfacesById.home!
  document.surfacesById = {}
  document.surfaceOrder = []
  for (let page = 0; page < profile.pagesPerProject; page++) {
    const surface = structuredClone(pageSeed)
    surface.id = page === 0 ? 'home' : `page-${page}`
    surface.name = `Page ${page}`
    if (surface.kind === 'page')
      surface.route = page === 0 ? '/' : `/page-${page}`
    for (let index = 0; index < profile.nodesPerPage; index++) {
      const node = createStudioNode({ id: index === 0 ? 'title' : `title-${index}`, component: 'native.title', preset: 'studio', props: { text: `Project ${projectIndex}, page ${page}, node ${index}, revision ${revision}` } })
      Object.assign(surface.graph.nodesById, node.nodesById)
      surface.graph.root.push(...node.root)
    }
    document.surfaceOrder.push(surface.id)
    document.surfacesById[surface.id] = surface
  }
  for (const resource of currentResources(fixture, projectIndex, revision)) {
    document.resources[resource.resourceId] = {
      id: resource.resourceId,
      name: `Attachment ${resource.resourceIndex}`,
      fileName: `${resource.resourceId}.bin`,
      mediaType: 'application/octet-stream',
      kind: 'embedded',
      contentHash: resource.contentHash,
      byteLength: resource.byteLength,
    }
  }
  return document
}

/**
 * Match equalJson's object-key-order-independent comparison without dropping any
 * enumerable fields. Type prefixes distinguish objects/arrays/undefined; array
 * indices and length preserve element order and holes. JSON string escaping keeps
 * original Unicode (including lone surrogates) and property names unambiguous.
 */
function canonicalDocumentValue(value: unknown): string {
  if (value === undefined)
    return 'u'
  if (value === null)
    return 'null'
  if (typeof value === 'string' || typeof value === 'boolean')
    return JSON.stringify(value)
  if (typeof value === 'number' && Number.isFinite(value))
    return JSON.stringify(value)
  if (typeof value !== 'object')
    throw new TypeError('Capacity document hashes require finite JSON values or undefined.')
  const keys = Object.keys(value).sort()
  const properties = keys.map(key => `${JSON.stringify(key)}:${canonicalDocumentValue((value as Record<string, unknown>)[key])}`)
  return `${Array.isArray(value) ? `a${value.length}:` : 'o'}{${properties.join(',')}}`
}

async function documentHash(document: ProjectDocument): Promise<string> {
  return sha256ContentHash(new TextEncoder().encode(canonicalDocumentValue(document)))
}

async function verifyDocumentHash(document: ProjectDocument | undefined, expected: string | undefined, label: string): Promise<void> {
  if (!document || !expected || await documentHash(document) !== expected)
    throw new Error(`Capacity verification failed: ${label} full document SHA-256`)
}

function embeddedWrites(resources: CapacityResource[]): ProjectEmbeddedResourceWrite[] {
  return resources.map(resource => ({ resourceId: resource.resourceId, contentHash: resource.contentHash, bytes: resourceBytes(resource) }))
}

function capacityChat(profile: CapacityProfile, projectIndex: number) {
  const sessions = Array.from({ length: profile.sessionsPerProject }, (_, sessionIndex) => {
    const session = chat('Capacity reply').sessions[0]!
    const id = `session-${sessionIndex}`
    const attachments = (kind: string) => Array.from({ length: profile.attachmentsPerSession }, (_, index) => ({
      id: `${kind}-${projectIndex}-${sessionIndex}-${index}`,
      name: `brief-${index}.txt`,
      mediaType: 'text/plain',
      data: textPayload(`attachment-${kind}-${projectIndex}-${sessionIndex}-${index}`, profile.attachmentBytes),
    }))
    return {
      ...session,
      id,
      created: 1_700_000_000_000 + sessionIndex,
      draft: { ...session.draft, text: `Next task for ${projectIndex}/${sessionIndex}`, attachments: attachments('draft') },
      turns: Array.from({ length: profile.turnsPerSession }, (_, turnIndex) => ({
        ...session.turns[0],
        id: `turn-${turnIndex}`,
        prompt: `Review project ${projectIndex}, session ${sessionIndex}, turn ${turnIndex}`,
        reply: textPayload(`reply-${projectIndex}-${sessionIndex}-${turnIndex}`, profile.turnTextBytes),
        ...(turnIndex === 0 ? { input: { ...session.draft, attachments: attachments('turn') } } : {}),
      })),
    }
  })
  return { activeId: sessions[0]?.id ?? '', sessions }
}

function capacityTemplate(profile: CapacityProfile, projectIndex: number) {
  const template = copyTemplate(createBlankTemplate('studio', 'page'), `Capacity template ${projectIndex}`)
  template.manifest.id = `custom-capacity-${profile.name}-${projectIndex}`
  const { providerId: _, ...seed } = template
  return seed
}

function draftCapture(fixture: CapacityFixture, projectIndex: number): ProjectRecoveryDraftCapture {
  const revision = fixture.profile.versionsPerProject - 1
  const document = capacityDocument(fixture, projectIndex, revision)
  document.surfacesById.home!.graph.nodesById.title!.props.text = 'Unsaved recovery edit'
  return {
    version: 2,
    baseRepositoryRevision: revision,
    changeSet: { project: false, surfaceIds: ['home'], datasetIds: [], resourceIds: [], nodeChanges: [{ surfaceId: 'home', nodeId: 'title', kind: 'content' }] },
    contentHash: semanticChecksum(document),
    document,
    draftId: `draft-${fixture.projectIds[projectIndex]}`,
    editVersion: 1,
    embeddedContents: embeddedWrites(currentResources(fixture, projectIndex, revision)),
    projectId: document.id,
    registryLock: document.registryLock,
    sessionId: 'capacity-editor',
  }
}

export async function populateCapacity(adapter: StorageAdapter, input: CapacityProfile): Promise<CapacityFixture> {
  assertProfile(input)
  const profile = { ...input }
  const fixture: CapacityFixture = {
    profile,
    projectIds: Array.from({ length: profile.projects }, (_, index) => `capacity-${profile.name}-${index}`),
    revisions: Array.from({ length: profile.projects }).fill(profile.versionsPerProject - 1),
    resources: [],
    documentHashes: Array.from({ length: profile.projects }, () => []),
    projectWrites: [],
    expectedCounts: {
      projects: profile.projects,
      pages: profile.projects * profile.pagesPerProject,
      versions: profile.projects * profile.versionsPerProject,
      templates: profile.projects,
      resources: 0,
      bytes: 0,
      conversations: profile.projects * profile.sessionsPerProject,
      messages: profile.projects * profile.sessionsPerProject * profile.turnsPerSession,
      drafts: profile.draftProjects,
      preferences: 1,
    },
    attachments: profile.projects * profile.sessionsPerProject * profile.attachmentsPerSession * 2,
    attachmentBytes: profile.projects * profile.sessionsPerProject * profile.attachmentsPerSession * 2 * profile.attachmentBytes,
  }
  const drafts = adapter.drafts()
  try {
    for (let projectIndex = 0; projectIndex < profile.projects; projectIndex++) {
      const resources: CapacityResource[] = []
      for (let resourceIndex = 0; resourceIndex < profile.resourcesPerProject; resourceIndex++) {
        const versions = resourceIndex === 0 ? profile.versionsPerProject : 1
        for (let revision = 0; revision < versions; revision++) {
          const resource: CapacityResource = {
            projectIndex,
            resourceIndex,
            revision,
            resourceId: `resource-${resourceIndex}`,
            // Keep an original large asset and later thumbnails, exercising historic
            // bytes without multiplying the media profile beyond the archive limit.
            byteLength: revision === 0 ? profile.resourceBytes : Math.min(profile.resourceBytes, 64 * KiB),
            seed: resourceSeed(projectIndex, resourceIndex, revision),
            contentHash: '',
          }
          resource.contentHash = await sha256ContentHash(resourceBytes(resource))
          resources.push(resource)
          fixture.expectedCounts.resources++
          fixture.expectedCounts.bytes += resource.byteLength
        }
      }
      fixture.resources.push(resources)
      const initialDocument = capacityDocument(fixture, projectIndex, 0)
      fixture.documentHashes[projectIndex]![0] = await documentHash(initialDocument)
      const createInput: ProjectRepositoryCreateInput = {
        document: initialDocument,
        embeddedContents: embeddedWrites(currentResources(fixture, projectIndex, 0)),
        seed: { repositoryRevision: 0, createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z' },
      }
      const createStarted = performance.now()
      await adapter.projects.create(createInput)
      const createDuration = performance.now() - createStarted
      fixture.projectWrites.push({ kind: 'create', stage: 'populate', projectId: initialDocument.id, revision: 0, durationMs: createDuration })
      for (let revision = 1; revision < profile.versionsPerProject; revision++) {
        const document = capacityDocument(fixture, projectIndex, revision)
        fixture.documentHashes[projectIndex]![revision] = await documentHash(document)
        const commitInput: ProjectRepositoryCommitInput = {
          id: fixture.projectIds[projectIndex]!,
          commandId: `capacity-${projectIndex}-${revision}`,
          expectedRepositoryRevision: revision - 1,
          document,
          embeddedWrites: embeddedWrites(resources.filter(resource => resource.resourceIndex === 0 && resource.revision === revision)),
          metadata: { source: 'manual', label: `Capacity revision ${revision}` },
        }
        const commitStarted = performance.now()
        await adapter.projects.commit(commitInput)
        const commitDuration = performance.now() - commitStarted
        fixture.projectWrites.push({ kind: 'commit', stage: 'populate', projectId: document.id, revision, durationMs: commitDuration })
      }
      const template = capacityTemplate(profile, projectIndex)
      await adapter.records.write('templates', [{ key: template.manifest.id, value: template }])
      await adapter.records.write('conversations', [{ key: fixture.projectIds[projectIndex]!, value: capacityChat(profile, projectIndex) }])
      if (projectIndex < profile.draftProjects) {
        await drafts.put(draftCapture(fixture, projectIndex))
        const draftResources = currentResources(fixture, projectIndex, profile.versionsPerProject - 1)
        fixture.expectedCounts.resources += draftResources.length
        fixture.expectedCounts.bytes += draftResources.reduce((sum, resource) => sum + resource.byteLength, 0)
      }
    }
    await adapter.records.write('preferences', [{ key: `capacity-${profile.name}`, value: { theme: 'light', profile: profile.name } }])
  }
  finally {
    drafts.close()
  }
  return fixture
}

/** A whole-document save of one existing project; resource bytes stay referenced. */
export async function saveCapacityEdit(adapter: StorageAdapter, fixture: CapacityFixture, projectIndex = 0): Promise<void> {
  if (!fixture.projectIds[projectIndex])
    throw new RangeError('Unknown capacity fixture project.')
  const previous = fixture.revisions[projectIndex]!
  const revision = previous + 1
  const document = capacityDocument(fixture, projectIndex, revision)
  const expectedHash = await documentHash(document)
  const commitInput: ProjectRepositoryCommitInput = {
    id: fixture.projectIds[projectIndex]!,
    commandId: `capacity-edit-${projectIndex}-${revision}`,
    expectedRepositoryRevision: previous,
    document,
    metadata: { source: 'manual', label: `Measured save ${revision}` },
  }
  const commitStarted = performance.now()
  await adapter.projects.commit(commitInput)
  const commitDuration = performance.now() - commitStarted
  fixture.projectWrites.push({ kind: 'commit', stage: 'edit', projectId: document.id, revision, durationMs: commitDuration })
  fixture.documentHashes[projectIndex]![revision] = expectedHash
  fixture.revisions[projectIndex] = revision
  fixture.expectedCounts.versions++
}

function equalJson(actual: unknown, expected: unknown, label: string): void {
  if (actual === expected)
    return
  if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object' || Array.isArray(actual) !== Array.isArray(expected))
    throw new Error(`Capacity verification failed: ${label}`)
  const actualKeys = Object.keys(actual).sort()
  const expectedKeys = Object.keys(expected).sort()
  if (actualKeys.length !== expectedKeys.length || actualKeys.some((key, index) => key !== expectedKeys[index]))
    throw new Error(`Capacity verification failed: ${label} keys`)
  for (const key of expectedKeys)
    equalJson((actual as Record<string, unknown>)[key], (expected as Record<string, unknown>)[key], `${label}.${key}`)
}

function equalBytes(actual: Uint8Array | undefined, resource: CapacityResource, label: string): void {
  if (!actual || actual.byteLength !== resource.byteLength)
    throw new Error(`Capacity verification failed: ${label} length`)
  const expected = resourceBytes(resource)
  if (actual.some((byte, index) => byte !== expected[index]))
    throw new Error(`Capacity verification failed: ${label} contents`)
}

/**
 * Full readback; verifies every field and byte by default. Benchmarks can time
 * `{ verify: false }` and run a separate full verification outside that interval.
 */
export async function readCapacity(adapter: StorageAdapter, fixture: CapacityFixture, options: { verify?: boolean } = {}): Promise<CapacityReadResult> {
  const profile = fixture.profile
  const verify = options.verify !== false
  const drafts = adapter.drafts()
  try {
    for (let projectIndex = 0; projectIndex < profile.projects; projectIndex++) {
      const id = fixture.projectIds[projectIndex]!
      const latest = fixture.revisions[projectIndex]!
      const project = await adapter.projects.get(id)
      if (verify) {
        equalJson(project?.repositoryRevision, latest, `${id} revision`)
        await verifyDocumentHash(project?.document, fixture.documentHashes[projectIndex]?.[latest], `${id} current`)
      }
      const versions = await adapter.projects.listVersions(id)
      if (verify)
        equalJson(versions.map(version => version.repositoryRevision).sort((a, b) => a - b), Array.from({ length: latest + 1 }, (_, index) => index), `${id} version list`)
      for (let revision = 0; revision <= latest; revision++) {
        const historical = await adapter.projects.getVersion(id, revision)
        if (verify)
          await verifyDocumentHash(historical?.document, fixture.documentHashes[projectIndex]?.[revision], `${id} version ${revision}`)
      }
      for (const resource of fixture.resources[projectIndex]!) {
        const bytes = await adapter.projects.readEmbedded({ projectId: id, resourceId: resource.resourceId, contentHash: resource.contentHash })
        if (verify)
          equalBytes(bytes, resource, `${id}/${resource.resourceId}@${resource.revision}`)
      }
      const conversation = await adapter.records.get('conversations', id)
      if (verify)
        equalJson(conversation, capacityChat(profile, projectIndex), `${id} conversations and attachments`)
      const template = await adapter.records.get('templates', `custom-capacity-${profile.name}-${projectIndex}`)
      if (verify)
        equalJson(template, capacityTemplate(profile, projectIndex), `${id} template`)
      if (projectIndex < profile.draftProjects) {
        const draftId = `draft-${id}`
        const actual = await drafts.get(draftId)
        if (!actual)
          throw new Error(`Capacity verification failed: missing draft ${draftId}`)
        if (!verify)
          continue
        const expected = draftCapture(fixture, projectIndex)
        for (const key of ['version', 'baseRepositoryRevision', 'changeSet', 'contentHash', 'document', 'draftId', 'editVersion', 'projectId', 'registryLock', 'sessionId'] as const)
          equalJson(actual[key], expected[key], `${id} draft ${key}`)
        const resources = currentResources(fixture, projectIndex, profile.versionsPerProject - 1)
        equalJson(actual.embeddedContents.map(write => write.resourceId).sort(), resources.map(resource => resource.resourceId).sort(), `${id} draft resources`)
        for (const resource of resources)
          equalBytes(actual.embeddedContents.find(write => write.resourceId === resource.resourceId)?.bytes, resource, `${id} draft ${resource.resourceId}`)
      }
    }
    const preferences = await adapter.records.get('preferences', `capacity-${profile.name}`)
    if (verify)
      equalJson(preferences, { theme: 'light', profile: profile.name }, 'preferences')
  }
  finally {
    drafts.close()
  }
  return { ...fixture.expectedCounts, attachments: fixture.attachments, attachmentBytes: fixture.attachmentBytes }
}
