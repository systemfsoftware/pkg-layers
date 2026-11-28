import { Match, Result, Schema } from 'effect'
import type { Decision } from './layers/check.ts'
import type { Finding } from './layers/config.schema.ts'
import type { Assignment } from './layers/list.ts'

const prettyJsonOf = <A>(value: A): string =>
  Result.match(Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Unknown, { space: 2 }))(value), {
    onFailure: () => String(value),
    onSuccess: (text) => text,
  })

export const findingMessage = (finding: Finding): string =>
  Match.valueTags(finding, {
    MapRefused: (f) => `${f.path}: ${f.reason}`,
    WorkspacesRefused: (f) => `${f.path}: ${f.reason}`,
    ManifestRefused: (f) => `${f.path}: ${f.reason}`,
    DuplicateManifest: (f) => `${f.name} is declared by both ${f.paths[0]} and ${f.paths[1]}`,
    MissingPackage: (f) =>
      `pkg-layers.json maps ${f.name} to '${f.layer}', but no workspace manifest declares it`,
    UnmappedPackage: (f) => `${f.path}: ${f.name} is not in pkg-layers.json`,
    ForbiddenEdge: (f) => {
      const hops = f.path.slice(1).map((name, i) => ` -[${f.fields[i]}]-> ${name}`).join('')
      return `${f.fromLayer} ${f.path[0]} reaches ${f.toLayer} ${f.path.at(-1)}: ${f.path[0]}${hops}`
    },
  })

export const failureLines = (input: { readonly findings: readonly Finding[]; readonly githubActions: boolean }): readonly string[] => [
  ...input.findings.map((finding) =>
    input.githubActions
      ? `::error title=pkg-layers-${finding._tag}::${findingMessage(finding)}`
      : `${finding._tag}: ${findingMessage(finding)}`
  ),
  `pkg-layers: ${input.findings.length} findings`,
]

export const passLines = (decision: Decision): readonly string[] => {
  const total = decision.table.reduce((n, row) => n + row.names.length, 0)
  return [
    ...decision.table.flatMap((row) => [
      `${row.layer} (${row.names.length})`,
      ...row.names.map((name) => (row.absent.includes(name) ? `  ${name} (not in this workspace)` : `  ${name}`)),
    ]),
    `devDependencies across layers, reported only (${decision.devEdges.length})`,
    ...decision.devEdges.map((edge) => `  ${edge.from} (${edge.fromLayer}) -> ${edge.to} (${edge.toLayer})`),
    `pkg-layers: ${total} mapped packages, ${decision.present} present, each present package in exactly one of ${decision.table.length} layers; no forbidden edge`,
  ]
}

export const listLines = (rows: readonly Assignment[]): readonly string[] => {
  const width = rows.reduce((max, row) => Math.max(max, row.package.length), 0)
  return rows.map((row) => `${row.package.padEnd(width)}  ${row.category}`)
}

export const listJson = (rows: readonly Assignment[]): string => prettyJsonOf(rows)
