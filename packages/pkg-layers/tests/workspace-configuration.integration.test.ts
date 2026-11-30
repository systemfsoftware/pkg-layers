import { Gherkin, Given, it, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { Environment, fixtures } from './__fixtures__/environment.ts'
import { run } from 'pkg-layers'

const Feature = makeFeature({ it })

Feature('Reading workspace configuration')
  .live('reads the fixture trees from the real filesystem through the Node layers')
  .withScenarioLayer(Environment)
  .body(({ scenario }) => {
    scenario(
      'A layer with allowMissing passes without findings',
      Gherkin.Do.pipe(
        Given('the fixture trees are available')('fixtures', () => Effect.succeed(fixtures)),
        When('the check runs on the allow-missing tree')(
          'result',
          () => run({ argv: ['check', '--root', `${fixtures}/allow-missing`], cwd: fixtures, githubActions: false }),
        ),
        Then('it exits 0 with no error output')((s, expect) =>
          expect({ exitCode: s.result.exitCode, stderr: s.result.stderr }).toEqual({ exitCode: 0, stderr: '' })
        ),
      ),
    )

    scenario(
      'A root package.json that lists workspaces is read for its package globs',
      Gherkin.Do.pipe(
        Given('the fixture trees are available')('fixtures', () => Effect.succeed(fixtures)),
        When('the check runs on the package-json-workspaces tree')(
          'result',
          () => run({
            argv: ['check', '--root', `${fixtures}/package-json-workspaces`],
            cwd: fixtures,
            githubActions: false,
          }),
        ),
        Then('it exits 0 with no error output')((s, expect) =>
          expect({ exitCode: s.result.exitCode, stderr: s.result.stderr }).toEqual({ exitCode: 0, stderr: '' })
        ),
      ),
    )
  })
