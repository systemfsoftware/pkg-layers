import { NodeChildProcessSpawner, NodeFileSystem, NodeStdio, NodeTerminal } from '@effect/platform-node-shared'
import { Layer, Path } from 'effect'

export const fixtures = new URL('./', import.meta.url).pathname

export const Environment = NodeTerminal.layer.pipe(
  Layer.provideMerge(NodeStdio.layer),
  Layer.provideMerge(NodeChildProcessSpawner.layer.pipe(Layer.provide([NodeFileSystem.layer, Path.layer]))),
  Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, Path.layer)),
)
