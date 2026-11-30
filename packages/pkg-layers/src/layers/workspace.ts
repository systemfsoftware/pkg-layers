import { Effect, FileSystem, Option, Path, Predicate, type PlatformError, Result, Schema } from 'effect'
import { glob } from 'tinyglobby'
import { parseDocument } from 'yaml'
import {
  ManifestDoc,
  type Manifest,
  type ManifestRefused,
  ManifestRefused as ManifestRefusedTag,
  PnpmWorkspaceDoc,
  RootManifestDoc,
  toManifest,
  WorkspacesRefused,
} from './config.schema.ts'

const decodeManifestText = Schema.decodeUnknownEffect(Schema.fromJsonString(ManifestDoc))

export interface Workspace {
  readonly dirs: readonly string[]
}

const refused = (path: string, reason: string): WorkspacesRefused => WorkspacesRefused.make({ path, reason })

const isRefused = Schema.is(WorkspacesRefused)

const PNPM_REASON = "'packages' is not a list of glob strings"
const ROOT_REASON = "'workspaces' is neither a list of glob strings nor an object with a 'packages' list"

const yamlValue = (text: string): Result.Result<Schema.Json, string> => {
  const doc = parseDocument(text)
  return doc.errors.length === 0
    ? Result.succeed(doc.toJS())
    : Result.fail(doc.errors.map((error) => error.message).join('; '))
}

const patternsFromPnpmWorkspace = (text: string): Result.Result<readonly string[], WorkspacesRefused> =>
  yamlValue(text).pipe(
    Result.mapError((reason) => refused('pnpm-workspace.yaml', `not valid YAML: ${reason}`)),
    Result.flatMap((doc) =>
      Schema.decodeUnknownResult(PnpmWorkspaceDoc)(doc).pipe(
        Result.mapError(() => refused('pnpm-workspace.yaml', PNPM_REASON)),
      )
    ),
    Result.map((doc) => doc.packages),
  )

type RootWorkspaces = typeof RootManifestDoc.Type.workspaces

const listOf = (workspaces: RootWorkspaces): readonly string[] =>
  'packages' in workspaces ? workspaces.packages : workspaces

const patternsFromRootManifest = (text: string): Result.Result<readonly string[], WorkspacesRefused> =>
  Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(text).pipe(
    Result.mapError((error) => refused('package.json', `not valid JSON: ${error.message}`)),
    Result.flatMap((doc) =>
      Schema.decodeUnknownResult(RootManifestDoc)(doc).pipe(
        Result.mapError(() => refused('package.json', ROOT_REASON)),
      )
    ),
    Result.map((doc) => doc.workspaces),
    Result.map((workspaces) => listOf(workspaces)),
  )

const existingText = (fs: FileSystem.FileSystem, file: string) =>
  fs.exists(file).pipe(
    Effect.flatMap((present) => (present ? fs.readFileString(file).pipe(Effect.asSome) : Effect.succeed(Option.none<string>()))),
  )

const fromRootManifest = (fs: FileSystem.FileSystem, path: Path.Path, root: string) =>
  Effect.gen(function*() {
    const manifest = yield* existingText(fs, path.join(root, 'package.json'))
    if (Option.isNone(manifest)) {
      return yield* Effect.fail(refused(root, 'neither pnpm-workspace.yaml nor a root package.json declares workspace packages'))
    }
    return yield* Effect.fromResult(patternsFromRootManifest(manifest.value))
  })

const readPatterns = (root: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const pnpmWorkspace = yield* existingText(fs, path.join(root, 'pnpm-workspace.yaml'))
    if (Option.isSome(pnpmWorkspace)) {
      return yield* Effect.fromResult(patternsFromPnpmWorkspace(pnpmWorkspace.value))
    }
    return yield* fromRootManifest(fs, path, root)
  })

const asRefused = (root: string) => (error: PlatformError.PlatformError | WorkspacesRefused): WorkspacesRefused =>
  isRefused(error) ? error : refused(root, `workspace discovery failed: ${error.message}`)

const keepIfManifest = (fs: FileSystem.FileSystem, path: Path.Path, root: string, dir: string) =>
  fs.exists(path.join(root, dir, 'package.json')).pipe(Effect.map((present) => (present ? [dir] : [])))

const withoutTrailingSlash = (dir: string): string => dir.replace(/\/+$/, '')

export const discoverWorkspace = (root: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const patterns = yield* readPatterns(root)
    const matched = yield* Effect.tryPromise({
      try: () =>
        glob([...patterns], { cwd: root, onlyDirectories: true, absolute: false, dot: true, ignore: ['**/node_modules/**', '**/.git/**'] }),
      catch: (error) => refused(root, `globs did not expand: ${Predicate.isError(error) ? error.message : 'no message'}`),
    })
    const dirs = yield* Effect.forEach(matched, (dir) => keepIfManifest(fs, path, root, dir), { concurrency: 8 })
    return { dirs: dirs.flat().map(withoutTrailingSlash).toSorted() } satisfies Workspace
  }).pipe(Effect.mapError(asRefused(root)))

const readManifest = (fs: FileSystem.FileSystem, root: string, relative: string) =>
  fs.readFileString(`${root}/${relative}/package.json`).pipe(
    Effect.flatMap((text) => decodeManifestText(text)),
    Effect.map((doc) => toManifest({ path: `${relative}/package.json`, doc })),
    Effect.mapError((error) => ManifestRefusedTag.make({ path: `${relative}/package.json`, reason: error.message })),
    Effect.result,
  )

export const readManifests = (input: { readonly root: string; readonly dirs: readonly string[] }) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const results = yield* Effect.forEach(input.dirs, (dir) => readManifest(fs, input.root, dir), { concurrency: 8 })
    return {
      manifests: results.filter(Result.isSuccess).map((result) => result.success),
      refused: results.filter(Result.isFailure).map((result) => result.failure),
    } satisfies { readonly manifests: readonly Manifest[]; readonly refused: readonly ManifestRefused[] }
  })
