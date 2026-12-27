import { parentPort, workerData } from 'node:worker_threads'
import { ScanRequest, scanUsageFiles } from './usage-scan'

try {
  const result = await scanUsageFiles(ScanRequest.parse(workerData), (file) => parentPort?.postMessage({ kind: 'file', ...file }))
  parentPort?.postMessage({ kind: 'done', ...result })
} catch (error) { throw new Error(error instanceof Error ? error.message : String(error)) }
