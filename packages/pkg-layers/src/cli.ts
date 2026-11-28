import { Config, Console, Effect, FileSystem, Option, Path, type PlatformError, Runtime, Schema } from 'effect'
import { CliError, Command, Flag } from 'effect/cli'
import { decide, type Decision } from './layers/check.ts'
import {
  LayersRefused,
  MapRefused,
  PkgLayersDoc,
  unknownLayerRefs,
} from './layers/config.schema.ts'

import { assignments } from './layers/list.ts'
import { discoverWorkspace, readManifests } from './layers/workspace.ts'
import { failureLines, listJson, listLines, passLines } from './report.ts'

export { failureLines, LayersRefused, passLines }

class PrintedRefusal extends LayersRefused {
  override readonly [Runtime.errorReported] = false
}

class UsageRefused extends CliError.ShowHelp {
  override readonly [Runtime.errorExitCode] = 2
}

const USAGE_EXIT = '2 on bad usage (an unknown subcommand or flag, or a --root that is not a directory)'

const CHECK_EXIT = 'Exit status: 0 when the tree passes; 1 when it is refused (a broken layer rule, or an unreadable ' +
  `pkg-layers.json, workspace config or package.json); ${USAGE_EXIT}.`

const LIST_EXIT =
  `Exit status: 0 when the map is printed; 1 when pkg-layers.json cannot be read or decoded; ${USAGE_EXIT}.`

const githubActions = Config.String('GITHUB_ACTIONS').pipe(
  Config.withDefault('false'),
  Config.map((value) => value === 'true'),
)

const printRefusal = (refused: LayersRefused) =>
  Effect.gen(function*() {
    const actions = yield* githubActions
    yield* Console.error(failureLines({ findings: refused.findings, githubActions: actions }).join('\n'))
    return yield* refused
  })

const configRefusal = (reason: string) =>
  new PrintedRefusal({ findings: [MapRefused.make({ path: 'pkg-layers.json', reason })] })

const decodeConfigText = Schema.decodeUnknownEffect(Schema.fromJsonString(PkgLayersDoc))

const readConfig = (root: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const text = yield* fs.readFileString(path.join(root, 'pkg-layers.json')).pipe(
      Effect.mapError((error: PlatformError.PlatformError) => configRefusal(error.message)),
    )
    const doc = yield* decodeConfigText(text, { onExcessProperty: 'error' }).pipe(
      Effect.mapError((error) => configRefusal(error.message)),
    )
    const missing = unknownLayerRefs(doc)
    return missing.length === 0
      ? doc
      : yield* configRefusal(`unknown layer(s) referenced: ${missing.join(', ')}`)
  })

export type CheckEnv = FileSystem.FileSystem | Path.Path

const refuseWithFindings = (decision: Decision): Effect.Effect<Decision, PrintedRefusal> =>
  decision.findings.length === 0
    ? Effect.succeed(decision)
    : Effect.fail(new PrintedRefusal({ findings: decision.findings }))

const discoverOrRefuse = (root: string) =>
  discoverWorkspace(root).pipe(
    Effect.mapError((failure) => new PrintedRefusal({ findings: [failure] })),
  )

export const runCheck = (root: string): Effect.Effect<Decision, LayersRefused, CheckEnv> =>
  Effect.gen(function*() {
    const config = yield* readConfig(root)
    const workspace = yield* discoverOrRefuse(root)
    const { manifests, refused } = yield* readManifests({ root, dirs: workspace.dirs })
    return yield* refuseWithFindings(decide({ config, manifests, refused }))
  })

const resolveRoot = (root: Option.Option<string>) =>
  Effect.gen(function*() {
    const path = yield* Path.Path
    return yield* Option.match(root, {
      onNone: () => Effect.succeed(process.cwd()),
      onSome: (given) => Effect.succeed(path.resolve(given)),
    })
  })

const root = Flag.Directory('root', { mustExist: true }).pipe(
  Flag.withDescription('The workspace root to check; defaults to the current directory'),
  Flag.optional,
)

const check = Command.make('check', { root }, (input) =>
  Effect.gen(function*() {
    const at = yield* resolveRoot(input.root)
    yield* runCheck(at).pipe(
      Effect.matchEffect({
        onFailure: printRefusal,
        onSuccess: (decision) => Console.log(passLines(decision).join('\n')),
      }),
    )
  })).pipe(
    Command.withDescription(
      'Check pkg-layers.json and every workspace manifest: each mapped package in exactly one layer, ' +
        `no forbidden runtime or peer edge. ${CHECK_EXIT}`,
    ),
  )

const list = Command.make('list', {
  root,
  json: Flag.Boolean('json').pipe(
    Flag.withDefault(false),
    Flag.withDescription('Print the assignments as a JSON array'),
  ),
}, (input) =>
  Effect.gen(function*() {
    const config = yield* readConfig(yield* resolveRoot(input.root)).pipe(Effect.catch(printRefusal))
    const rows = assignments(config)
    yield* Console.log(input.json ? listJson(rows) : listLines(rows).join('\n'))
  })).pipe(Command.withDescription(`Print each package in pkg-layers.json with its layer. ${LIST_EXIT}`))

export const cli = Command.make('pkg-layers').pipe(
  Command.withDescription('The package layer map and its checks'),
  Command.withSubcommands([check, list]),
)

const usageExit = (help: CliError.ShowHelp) =>
  Effect.fail(
    help.errors.length === 0 ? help : new UsageRefused({ commandPath: help.commandPath, errors: help.errors }),
  )

export const main = Command.run(cli, { version: '0.0.0' }).pipe(Effect.catchTag('ShowHelp', usageExit))
