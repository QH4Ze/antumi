// The list of signatures: one JSON file on a branch of its own, so each entry is a commit.

const BRANCH = 'cla-signatures'
const FILE = 'signatures.json'
const ATTEMPTS = 5

const isStatus = (error, ...codes) => codes.includes(error?.status)
const encode = (list) => `${JSON.stringify(list, null, 2)}\n`

async function read(github, repo) {
  try {
    const { data } = await github.rest.repos.getContent({ ...repo, path: FILE, ref: BRANCH })
    // GitHub leaves the content out above 1 MB; taking that for an empty list would drop everyone
    if (data.encoding !== 'base64') throw new Error(`${FILE} is too large to read through the contents API`)
    return { list: JSON.parse(Buffer.from(data.content, 'base64').toString('utf8')), sha: data.sha }
  } catch (error) {
    if (isStatus(error, 404)) return { list: [], sha: undefined }
    throw error
  }
}

export const loadSignatures = async (github, repo) => (await read(github, repo)).list

async function createBranch(github, repo) {
  const { data: tree } = await github.rest.git.createTree({
    ...repo,
    tree: [{ path: FILE, mode: '100644', type: 'blob', content: encode([]) }]
  })
  const { data: commit } = await github.rest.git.createCommit({
    ...repo,
    message: 'Start the list of CLA signatures',
    tree: tree.sha,
    parents: []
  })
  try {
    await github.rest.git.createRef({ ...repo, ref: `refs/heads/${BRANCH}`, sha: commit.sha })
  } catch (error) {
    // Someone signing at the same moment created it first
    if (!isStatus(error, 422)) throw error
  }
}

/** Adds an entry unless that person has signed this version. Returns the list as saved. */
export async function addSignature(github, repo, entry) {
  for (let attempt = 1; ; attempt++) {
    const { list, sha } = await read(github, repo)
    if (hasSigned(list, entry.githubId, entry.claVersion)) return list
    if (!sha) {
      if (attempt >= ATTEMPTS) throw new Error(`Could not create the ${BRANCH} branch`)
      await createBranch(github, repo)
      continue
    }
    const next = [...list, entry]
    try {
      await github.rest.repos.createOrUpdateFileContents({
        ...repo,
        branch: BRANCH,
        path: FILE,
        sha,
        message: `CLA ${entry.claVersion}: ${entry.login} (${entry.githubId})`,
        content: Buffer.from(encode(next)).toString('base64')
      })
      return next
    } catch (error) {
      // The file moved on under us: read it again rather than overwrite another signature
      if (!isStatus(error, 409, 422) || attempt >= ATTEMPTS) throw error
    }
  }
}

export const hasSigned = (list, githubId, version) =>
  list.some((entry) => entry.githubId === githubId && entry.claVersion === version)
