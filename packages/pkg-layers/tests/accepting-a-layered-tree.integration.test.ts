import { Gherkin, Given, it, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { Environment, fixtures } from './__fixtures__/environment.ts'
import { run } from 'pkg-layers'

const Feature = makeFeature({ it })

Feature('Accepting a layered tree')
  .live('reads the fixture trees from the real filesystem through the Node layers')
  .withScenarioLayer(Environment)
  .body(({ scenario }) => {
    scenario(
      'A layered tree passes its check and prints the pass summary',
      Gherkin.Do.pipe(
        Given('the fixture trees are available')('fixtures', () => Effect.succeed(fixtures)),
        When('the check runs on the layered tree')(
          'result',
          () => run({ argv: ['check', '--root', `${fixtures}/layered-tree`], cwd: fixtures, githubActions: false }),
        ),
        Then('it exits 0, prints the summary and writes nothing to stderr')((s, expect) =>
          expect({ exitCode: s.result.exitCode, stderr: s.result.stderr, stdout: s.result.stdout }).toEqual({
            exitCode: 0,
            stderr: '',
            stdout: [
              'core (1)',
              '  @f/core',
              'harness (1)',
              '  @f/harness',
              'spec-trace (0)',
              'extracted (0)',
              'frontend (1)',
              '  @f/app',
              'devDependencies across layers, reported only (1)',
              '  @f/core (core) -> @f/harness (harness)',
              'pkg-layers: 3 mapped packages, 3 present, each present package in exactly one of 5 layers; no forbidden edge',
              '',
            ].join('\n'),
          })
        ),
      ),
    )
  })
