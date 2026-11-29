import { Effect, Option, Result, Schema } from 'effect'

export const LayerSpec = Schema.Struct({
  allowMissing: Schema.optionalKey(Schema.Boolean),
})

export type LayerSpec = typeof LayerSpec.Type

export const ForbidRule = Schema.Struct({
  from: Schema.String,
  to: Schema.Union([Schema.Array(Schema.String), Schema.Literal('*')]),
  transitive: Schema.optionalKey(Schema.Boolean),
})

export type ForbidRule = typeof ForbidRule.Type

export const PkgLayersDoc = Schema.Struct({
  layers: Schema.Record(Schema.String, LayerSpec),
  forbid: Schema.Array(ForbidRule),
  packages: Schema.Record(Schema.String, Schema.String),
})

export type PkgLayersDoc = typeof PkgLayersDoc.Type

const decodeDocResult = Schema.decodeUnknownResult(PkgLayersDoc)

export type PkgLayersAcceptance = Result.Result<PkgLayersDoc, Schema.SchemaError>

export const acceptsDoc = (doc: Schema.Json): PkgLayersAcceptance =>
  decodeDocResult(doc, { onExcessProperty: 'error' })

export const unknownLayerRefs = (doc: PkgLayersDoc): readonly string[] => {
  const known = new Set(Object.keys(doc.layers))
  const referenced = [
    ...doc.forbid.map((rule) => rule.from),
    ...doc.forbid.flatMap((rule) => (rule.to === '*' ? [] : rule.to)),
    ...Object.values(doc.packages),
  ]
  return [...new Set(referenced.filter((layer) => !known.has(layer)))]
}

const Deps = Schema.Record(Schema.String, Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed({})))

const PeerMeta = Schema.Record(
  Schema.String,
  Schema.Struct({ optional: Schema.optionalKey(Schema.Boolean) }),
).pipe(Schema.withDecodingDefaultKey(Effect.succeed({})))

export const ManifestDoc = Schema.Struct({
  name: Schema.String,
  dependencies: Deps,
  optionalDependencies: Deps,
  peerDependencies: Deps,
  devDependencies: Deps,
  peerDependenciesMeta: PeerMeta,
})

export type ManifestDoc = typeof ManifestDoc.Type

export const EdgeField = Schema.Literals(['dependencies', 'optionalDependencies', 'peerDependencies'])

export type EdgeField = typeof EdgeField.Type

export const ManifestRefused = Schema.TaggedStruct('ManifestRefused', { path: Schema.String, reason: Schema.String })

export const MapRefused = Schema.TaggedStruct('MapRefused', { path: Schema.String, reason: Schema.String })

export const WorkspacesRefused = Schema.TaggedStruct('WorkspacesRefused', {
  path: Schema.String,
  reason: Schema.String,
})

export const DuplicateManifest = Schema.TaggedStruct('DuplicateManifest', {
  name: Schema.String,
  paths: Schema.Tuple([Schema.String, Schema.String]),
})

export const MissingPackage = Schema.TaggedStruct('MissingPackage', { name: Schema.String, layer: Schema.String })

export const UnmappedPackage = Schema.TaggedStruct('UnmappedPackage', { name: Schema.String, path: Schema.String })

export const ForbiddenEdge = Schema.TaggedStruct('ForbiddenEdge', {
  fromLayer: Schema.String,
  toLayer: Schema.String,
  path: Schema.Array(Schema.String),
  fields: Schema.Array(EdgeField),
})

export const Finding = Schema.Union([
  ManifestRefused,
  MapRefused,
  WorkspacesRefused,
  DuplicateManifest,
  MissingPackage,
  UnmappedPackage,
  ForbiddenEdge,
])

export type ManifestRefused = typeof ManifestRefused.Type
export type MapRefused = typeof MapRefused.Type
export type WorkspacesRefused = typeof WorkspacesRefused.Type
export type DuplicateManifest = typeof DuplicateManifest.Type
export type MissingPackage = typeof MissingPackage.Type
export type UnmappedPackage = typeof UnmappedPackage.Type
export type ForbiddenEdge = typeof ForbiddenEdge.Type
export type Finding = typeof Finding.Type

export class LayersRefused
  extends Schema.TaggedError<LayersRefused, { readonly brand: unique symbol }>()('LayersRefused', {
    findings: Schema.Array(Finding),
  })
{
  override get message(): string {
    return `${this.findings.length} layer findings`
  }
}

export interface Edge {
  readonly key: string
  readonly to: string
  readonly field: EdgeField
}

export interface Manifest {
  readonly path: string
  readonly name: string
  readonly packed: readonly Edge[]
  readonly dev: readonly string[]
}

const NPM_ALIAS = /^npm:(@?[^@]+)/

const aliasTarget = (specifier: string): Option.Option<string> =>
  Option.fromNullishOr(NPM_ALIAS.exec(specifier)).pipe(Option.flatMap((match) => Option.fromUndefinedOr(match[1])))

const installed = (key: string, specifier: string): string => Option.getOrElse(aliasTarget(specifier), () => key)

const edges = (record: Readonly<Record<string, string>>, field: EdgeField): readonly Edge[] =>
  Object.entries(record).map(([key, specifier]) => ({ key, to: installed(key, specifier), field }))

export interface ManifestFile {
  readonly path: string
  readonly doc: ManifestDoc
}

export const toManifest = ({ path, doc }: ManifestFile): Manifest => ({
  path,
  name: doc.name,
  packed: [
    ...edges(doc.dependencies, 'dependencies'),
    ...edges(doc.optionalDependencies, 'optionalDependencies'),
    ...edges(doc.peerDependencies, 'peerDependencies'),
  ],
  dev: Object.entries(doc.devDependencies).map(([key, specifier]) => installed(key, specifier)),
})

export const PnpmWorkspaceDoc = Schema.Struct({ packages: Schema.Array(Schema.String) })

export const RootManifestDoc = Schema.Struct({
  workspaces: Schema.Union([
    Schema.Array(Schema.String),
    Schema.Struct({ packages: Schema.Array(Schema.String) }),
  ]),
})

if (import.meta.vitest !== void 0) {
  const { Result, Schema } = await import('effect')
  const { it } = await import('@systemfsoftware/vitest')

  it.prop(
    '∀toManifest_NpmAlias_⊨MapsToTarget',
    { of: [Schema.NonEmptyString], subject: toManifest, runs: 20 },
    (manifestOf, [alias]) => {
      const doc = Result.getOrThrow(
        Schema.decodeUnknownResult(ManifestDoc)({
          name: '@f/x',
          version: '0.0.0',
          dependencies: { [alias]: 'npm:@f/real@^1' },
        }),
      )
      const packed = manifestOf({ path: 'packages/x/package.json', doc }).packed
      return Schema.is(
        Schema.Tuple([
          Schema.Struct({
            key: Schema.Literal(alias),
            to: Schema.Literal('@f/real'),
            field: Schema.Literal('dependencies'),
          }),
        ]),
      )(packed)
    },
  )
}
