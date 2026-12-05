import type { KnowledgeOptions } from '@moluoxixi/ai-doc-assistant'
import { parentPort, workerData } from 'node:worker_threads'
import { ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import { errorMessage } from '../../local/index.js'

const input = workerData as { options: KnowledgeOptions, directory: string, force: boolean }
try {
  const knowledge = new ComponentKnowledge(input.options)
  const result = knowledge.scanProject(input.directory, input.force, progress => parentPort?.postMessage({ progress }))
  parentPort?.postMessage({ result })
}
catch (error) {
  parentPort?.postMessage({ error: errorMessage(error) })
}
