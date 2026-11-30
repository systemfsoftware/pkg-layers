import { Cause, Context, Effect, Exit, FileSystem, Layer, Match, Option, Path, type PlatformError, Runtime, Schema } from 'effect'
import { CliError, CliOutput, Command, Flag } from 'effect/cli'
import { decide, type Decision } from './layers/check.ts'
import { LayersRefused, MapRefused, PkgLayersDoc, unknownLayerRefs } from './layers/config.schema.ts'
import { assignments } from './layers/list.ts'
import { discoverWorkspace, readManifests } from './layers/workspace.ts'
import { failureLines, listJson, listLines, passLines } from './report.ts'

export interface RunInput {
  readonly argv: ReadonlyArray<string>
  readonly cwd: string
  readonly githubActions: boolean
}

export interface RunOutput {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

class Output extends Context.Service<Output, {
  readonly stdout: (text: string) => Effect.Effect<void>
  readonly stderr: (text: string) => Effect.Effect<void>
}>()('pkg-layers/Output') {}

class PrintedRefusal extends LayersRefused {
  override readonly [Runtime.errorReported] = false
}

class UsageRefused extends CliError.ShowHelp {
  override readonly [Runtime.errorExitCode] = 2
  override readonly [Runtime.errorReported] = false
}

const USAGE_EXIT = '2 on bad usage (an unknown subcommand or flag, or a --root that is not a directory)'

const CHECK_EXIT = 'Exit status: 0 when the tree passes; 1 when it is refused (a broken layer rule, or an unreadable ' +
  `pkg-layers.json, workspace config or package.json); ${USAGE_EXIT}.`

const LIST_EXIT =
  `Exit status: 0 when the map is printed; 1 when pkg-layers.json cannot be read or decoded; ${USAGE_EXIT}.`

const printRefusal = (githubActions: boolean) => (refused: LayersRefused) =>
  Effect.gen(function*() {
    const out = yield* Output
    yield* out.stderr(failureLines({ findings: refused.findings, githubActions }).join('\n'))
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

const refuseWithFindings = (decision: Decision): Effect.Effect<Decision, PrintedRefusal> =>
  decision.findings.length === 0
    ? Effect.succeed(decision)
    : Effect.fail(new PrintedRefusal({ findings: decision.findings }))

const discoverOrRefuse = (root: string) =>
  discoverWorkspace(root).pipe(
    Effect.mapError((failure) => new PrintedRefusal({ findings: [failure] })),
  )

const runCheck = (root: string) =>
  Effect.gen(function*() {
    const config = yield* readConfig(root)
    const workspace = yield* discoverOrRefuse(root)
    const { manifests, refused } = yield* readManifests({ root, dirs: workspace.dirs })
    return yield* refuseWithFindings(decide({ config, manifests, refused }))
  })

const resolveRoot = (cwd: string, root: Option.Option<string>) =>
  Effect.gen(function*() {
    const path = yield* Path.Path
    return Option.match(root, {
      onNone: () => cwd,
      onSome: (given) => path.resolve(given),
    })
  })

const rootFlag = Flag.Directory('root', { mustExist: true }).pipe(
  Flag.withDescription('The workspace root to check; defaults to the current directory'),
  Flag.optional,
)

const usageExit = (help: CliError.ShowHelp) =>
  Effect.fail(
    help.errors.length === 0 ? help : new UsageRefused({ commandPath: help.commandPath, errors: help.errors }),
  )

const cliAt = (cwd: string, githubActions: boolean) => {
  const check = Command.make('check', { root: rootFlag }, (input) =>
    Effect.gen(function*() {
      const out = yield* Output
      const at = yield* resolveRoot(cwd, input.root)
      yield* runCheck(at).pipe(
        Effect.matchEffect({
          onFailure: printRefusal(githubActions),
          onSuccess: (decision) => out.stdout(passLines(decision).join('\n')),
        }),
      )
    })).pipe(
      Command.withDescription(
        'Check pkg-layers.json and every workspace manifest: each mapped package in exactly one layer, ' +
          `no forbidden runtime or peer edge. ${CHECK_EXIT}`,
      ),
    )

  const list = Command.make('list', {
    root: rootFlag,
    json: Flag.Boolean('json').pipe(
      Flag.withDefault(false),
      Flag.withDescription('Print the assignments as a JSON array'),
    ),
  }, (input) =>
    Effect.gen(function*() {
      const out = yield* Output
      const at = yield* resolveRoot(cwd, input.root)
      const config = yield* readConfig(at).pipe(Effect.catch(printRefusal(githubActions)))
      const rows = assignments(config)
      yield* out.stdout(input.json ? listJson(rows) : listLines(rows).join('\n'))
    })).pipe(Command.withDescription(`Print each package in pkg-layers.json with its layer. ${LIST_EXIT}`))

  return Command.make('pkg-layers').pipe(
    Command.withDescription('The package layer map and its checks'),
    Command.withSubcommands([check, list]),
  )
}

const formatter = CliOutput.defaultFormatter({ colors: false })

type Sink = Context.Service.Shape<typeof Output>

const presenterWith = (out: Sink) =>
  CliOutput.layerPresenter({
    present: (event) =>
      Match.value(event).pipe(
        Match.tagsExhaustive({
          Help: (help) => out.stdout(formatter.formatHelpDoc(help.helpDoc)),
          InvalidInvocation: (invalid) =>
            out.stdout(formatter.formatHelpDoc(invalid.helpDoc)).pipe(
              Effect.andThen(out.stderr(formatter.formatErrors(invalid.errors))),
            ),
          Version: (version) => out.stdout(formatter.formatVersion(version.name, version.version)),
        }),
      ),
  })

const failureOf = <E>(cause: Cause.Cause<E>, stdout: string, stderr: string): RunOutput => {
  const failure = Cause.squash(cause)
  return {
    exitCode: Runtime.getErrorExitCode(failure),
    stdout,
    stderr: Runtime.getErrorReported(failure) ? `${stderr}${Cause.pretty(cause)}\n` : stderr,
  }
}

const outputOf = <E>(exit: Exit.Exit<void, E>, stdout: string, stderr: string): RunOutput =>
  Exit.isSuccess(exit) ? { exitCode: 0, stdout, stderr } : failureOf(exit.cause, stdout, stderr)

/**
 * Runs the pkg-layers command line in-process: argv in, exit status and captured output out. The binary is a thin
 * call to this function; nothing here reads the process arguments, the working directory or the environment.
 */
export const run = (input: RunInput): Effect.Effect<RunOutput, never, Command.Environment> =>
  Effect.gen(function*() {
    const stdout: Array<string> = []
    const stderr: Array<string> = []
    const sink: Sink = {
      stdout: (text) => Effect.sync(() => {
        stdout.push(`${text}\n`)
      }),
      stderr: (text) => Effect.sync(() => {
        stderr.push(`${text}\n`)
      }),
    }
    const command = Command.runWith(cliAt(input.cwd, input.githubActions), { version: '0.0.0' })
    const program = command(input.argv).pipe(Effect.catchTag('ShowHelp', usageExit))
    const exit = yield* Effect.exit(program.pipe(Effect.provide(Layer.provideMerge(presenterWith(sink), Layer.succeed(Output, sink)))))
    return outputOf(exit, stdout.join(''), stderr.join(''))
  })
