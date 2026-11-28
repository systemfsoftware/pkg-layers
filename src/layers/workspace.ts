import { Effect, FileSystem, Path, Result, Schema } from 'effect'
import { glob } from 'tinyglobby'
import { parse } from 'yaml'
import { ManifestDoc, type Manifest, type ManifestRefused, ManifestRefused as ManifestRefusedTag, toManifest, WorkspacesRefused } from './config.schema.ts'

const decodeManifestText = Schema.decodeUnknownEffect(Schema.fromJsonString(ManifestDoc))

export interface Workspace {
  readonly dirs: readonly string[]
}

const refused = (path: string, reason: string): WorkspacesRefused => WorkspacesRefused.make({ path, reason })

const patternsFromPnpmWorkspace = (text: string): Result.Result<readonly string[], WorkspacesRefused> => {
  let doc: unknown
  try {
    doc = parse(text)
  } catch (error) {
    return Result.fail(refused('pnpm-workspace.yaml', `not valid YAML: ${String(error)}`))
  }
  const packages = (doc as { packages?: unknown } | null)?.packages
  return Array.isArray(packages) && packages.every((entry) => typeof entry === 'string')
    ? Result.succeed(packages as readonly string[])
    : Result.fail(refused('pnpm-workspace.yaml', "'packages' is not a list of glob strings"))
}

const patternsFromRootManifest = (text: string): Result.Result<readonly string[], WorkspacesRefused> => {
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch (error) {
    return Result.fail(refused('package.json', `not valid JSON: ${String(error)}`))
  }
  const workspaces = (doc as { workspaces?: unknown } | null)?.workspaces
  const packages = Array.isArray(workspaces)
    ? workspaces
    : typeof workspaces === 'object' && workspaces !== null
    ? (workspaces as { packages?: unknown }).packages
    : undefined
  return Array.isArray(packages) && packages.every((entry) => typeof entry === 'string')
    ? Result.succeed(packages as readonly string[])
    : Result.fail(
      refused('package.json', "'workspaces' is neither a list of glob strings nor an object with a 'packages' list"),
    )
}

const readPatterns = (root: string): Effect.Effect<readonly string[], WorkspacesRefused, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const pnpmWorkspace = path.join(root, 'pnpm-workspace.yaml')
    if (yield* fs.exists(pnpmWorkspace)) {
      const result = patternsFromPnpmWorkspace(yield* fs.readFileString(pnpmWorkspace))
      return yield* Result.isFailure(result) ? Effect.fail(result.failure) : Effect.succeed(result.success)
    }
    const rootManifest = path.join(root, 'package.json')
    if (yield* fs.exists(rootManifest)) {
      const result = patternsFromRootManifest(yield* fs.readFileString(rootManifest))
      return yield* Result.isFailure(result) ? Effect.fail(result.failure) : Effect.succeed(result.success)
    }
    return yield* Effect.fail(
      refused(root, 'neither pnpm-workspace.yaml nor a root package.json declares workspace packages'),
    )
  }).pipe(
    Effect.mapError((error) =>
      typeof error === 'object' && error !== null && '_tag' in error && error._tag === 'WorkspacesRefused'
        ? (error as WorkspacesRefused)
        : refused(root, `workspace discovery failed: ${String(error)}`)
    ),
  )

export const discoverWorkspace = (root: string): Effect.Effect<Workspace, WorkspacesRefused, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const patterns = yield* readPatterns(root)
    const matched = yield* Effect.tryPromise({
      try: () => glob([...patterns], { cwd: root, onlyDirectories: true, absolute: false, dot: true, ignore: ['**/node_modules/**', '**/.git/**'] }),
      catch: (error) => refused(root, `globs did not expand: ${String(error)}`),
    })
    const dirs = yield* Effect.forEach(
      matched,
      (dir) => fs.exists(path.join(root, dir, 'package.json')).pipe(Effect.map((present) => (present ? [dir] : []))),
      { concurrency: 8 },
    )
    return { dirs: dirs.flat().map((dir) => dir.replace(/\/+$/, '')).toSorted() }
  }).pipe(
    Effect.mapError((error) =>
      typeof error === 'object' && error !== null && '_tag' in error && error._tag === 'WorkspacesRefused'
        ? (error as WorkspacesRefused)
        : refused(root, `workspace discovery failed: ${String(error)}`)
    ),
  )

const readManifest = (fs: FileSystem.FileSystem, root: string, relative: string) =>
  fs.readFileString(`${root}/${relative}/package.json`).pipe(
    Effect.flatMap((text) => decodeManifestText(text)),
    Effect.map((doc) => toManifest({ path: `${relative}/package.json`, doc })),
    Effect.mapError((error) => ManifestRefusedTag.make({ path: `${relative}/package.json`, reason: error.message })),
    Effect.result,
  )

export const readManifests = (
  root: string,
  dirs: readonly string[],
): Effect.Effect<
  { readonly manifests: readonly Manifest[]; readonly refused: readonly ManifestRefused[] },
  never,
  FileSystem.FileSystem
> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const results = yield* Effect.forEach(dirs, (dir) => readManifest(fs, root, dir), { concurrency: 8 })
    return {
      manifests: results.filter(Result.isSuccess).map((result) => result.success),
      refused: results.filter(Result.isFailure).map((result) => result.failure),
    }
  })
