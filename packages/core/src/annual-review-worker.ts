import { DatabaseSync } from 'node:sqlite'
import { parentPort, workerData } from 'node:worker_threads'
import { annualReview, annualWords } from './annual-review'
import { AnnualRequest } from './annual-review-worker-messages'

const request = AnnualRequest.parse(workerData)
const db = new DatabaseSync(request.database, { readOnly: true })
const answer = request.kind === 'words' ? await annualWords(db, request.params, request.prompts) : await annualReview(db, request.params, request)
db.close()
parentPort?.postMessage(answer)
