// Holds a pull request until everyone who wrote it has signed the CLA. Run by .github/workflows/cla.yml.
//
// Off while `commit` in config.json is empty. To turn it on, set it to the commit whose CLA.md is to be
// signed, `signingIssue` to the issue where past contributors sign (its text must link that CLA.md), and put the same commit in place of
// CLA_COMMIT in .github/pull_request_template.md. With `checkPulls` false, signatures are recorded but pull
// requests are neither asked nor held. After setting it to true, run the workflow by hand once: that looks
// at every open pull request.
//
// Comments it answers:
//   the sentence in agreement.mjs  signs, on a pull request that shows the agreement or on the signing issue
//   /cla recheck                   looks at the pull request again
//   /cla exempt                    maintainer: lets this exact commit through, for a typo fix

import { PROMPT_MARKER, agreementUrl, promptBody, readSignature } from './agreement.mjs'
import { addSignature, hasSigned, loadSignatures } from './signatures.mjs'

const STATUS = 'CLA'
const EXEMPT = 'Exempted by the maintainer'
const BOT = 'github-actions[bot]'

// Coding tools sign commits as co-authors but are nobody who could hold rights
const TOOL_EMAILS = new Set([
  'noreply@anthropic.com',
  'noreply@openai.com',
  'codex@openai.com',
  'cursoragent@cursor.com',
  'copilot@github.com'
])
const isTool = (email) =>
  TOOL_EMAILS.has(email) || /(\[bot\]|\+copilot)@users\.noreply\.github\.com$/.test(email)

const COMMITS = `query ($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      commits(first: 100, after: $cursor) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { commit { abbreviatedOid authors(first: 50) { totalCount nodes { email user { databaseId login } } } } }
      }
    }
  }
}`

/** Everyone with a hand in the pull request, by numeric ID: a login can be renamed and taken by someone else. */
async function findAuthors(github, repo, pr) {
  const people = new Map()
  const unverified = new Set()
  if (pr.user.type !== 'Bot') people.set(pr.user.id, pr.user.login)

  let seen = 0
  let cursor = null
  let page
  do {
    const result = await github.graphql(COMMITS, { ...repo, number: pr.number, cursor })
    page = result.repository.pullRequest.commits
    for (const { commit } of page.nodes) {
      seen++
      if (commit.authors.totalCount > commit.authors.nodes.length) unverified.add(commit.abbreviatedOid)
      for (const { email, user } of commit.authors.nodes) {
        if (isTool((email ?? '').toLowerCase())) continue
        if (user) people.set(user.databaseId, user.login)
        else unverified.add(commit.abbreviatedOid)
      }
    }
    cursor = page.pageInfo.endCursor
  } while (page.pageInfo.hasNextPage)
  // GitHub stops listing at 250 commits
  if (seen < page.totalCount) unverified.add(`+${page.totalCount - seen} commits`)
  return { people, unverified: [...unverified] }
}

export async function run({ github, context, core, config }) {
  if (!config.commit) {
    core.info('The CLA is not in effect yet; nothing to check.')
    return
  }
  const { owner, repo: name } = context.repo
  const repo = { owner, repo: name }
  const { version, commit, signingIssue, maintainerIds } = config
  const url = agreementUrl(repo, commit)

  const reply = (number, body) => github.rest.issues.createComment({ ...repo, issue_number: number, body })

  const findPrompt = async (number) => {
    const comments = await github.paginate(github.rest.issues.listComments, {
      ...repo,
      issue_number: number,
      per_page: 100
    })
    return comments.find((comment) => comment.user?.login === BOT && comment.body?.startsWith(PROMPT_MARKER))
  }

  /** Where these people, as [id, login], were already asked on another open pull request of theirs, by login. */
  const findAsked = async (number, people) => {
    const asked = new Map()
    const open = await github.paginate(github.rest.pulls.list, { ...repo, state: 'open', per_page: 100 })
    for (const [id, login] of people) {
      for (const pr of open) {
        if (pr.number === number || pr.user?.id !== id) continue
        const prompt = await findPrompt(pr.number)
        if (prompt?.body.includes(url) && prompt.body.split(/\s+/).includes(`@${login}`)) {
          asked.set(login, prompt.html_url)
          break
        }
      }
    }
    return asked
  }

  const setStatus = (sha, state, description, target = url) =>
    github.rest.repos.createCommitStatus({ ...repo, sha, state, description, context: STATUS, target_url: target })

  const statusOf = async (sha) => {
    const { data } = await github.rest.repos.getCombinedStatusForRef({ ...repo, ref: sha, per_page: 100 })
    return data.statuses.find((status) => status.context === STATUS)
  }
  const isExempt = async (sha) => {
    const status = await statusOf(sha)
    return status?.state === 'success' && status.description === EXEMPT
  }

  const checkPull = async (number, known) => {
    if (!config.checkPulls) return
    let signatures = known
    while (true) {
      if (await settlePull(number, signatures)) return
      // Someone may have signed while this ran, and their run may have reported before ours did
      const fresh = await loadSignatures(github, repo)
      if (fresh.length <= signatures.length) return
      signatures = fresh
    }
  }

  /** Reports on the pull request; false while it waits for someone. */
  const settlePull = async (number, signatures) => {
    const { data: pr } = await github.rest.pulls.get({ ...repo, pull_number: number })
    if (pr.state !== 'open' || (await isExempt(pr.head.sha))) return true
    const { people, unverified } = await findAuthors(github, repo, pr)
    const waitingFor = [...people].filter(([id]) => !maintainerIds.includes(id) && !hasSigned(signatures, id, version))
    const missing = waitingFor.map(([, login]) => login)

    const done = !missing.length && !unverified.length
    const prompt = await findPrompt(number)
    // One notice per person, however many pull requests they have open; editing a comment notifies nobody
    const asked = prompt ? new Map() : await findAsked(number, waitingFor)
    const toAsk = missing.filter((login) => !asked.has(login))
    // Someone who has signed before hears nothing
    if (prompt || toAsk.length || unverified.length) {
      const body = promptBody({ url, version, missing: toAsk, unverified })
      if (!prompt) await reply(number, body)
      else if (prompt.body !== body) {
        await github.rest.issues.updateComment({ ...repo, comment_id: prompt.id, body })
      }
    }
    if (done) await setStatus(pr.head.sha, 'success', 'Everyone has signed')
    else {
      const waiting = missing.length ? `Waiting for ${missing.join(', ')}` : 'Some commits have an unknown author'
      await setStatus(pr.head.sha, 'pending', waiting.slice(0, 140), asked.values().next().value)
    }
    return done
  }

  if (context.eventName === 'pull_request_target') {
    await checkPull(context.payload.pull_request.number, await loadSignatures(github, repo))
    return
  }

  if (context.eventName === 'workflow_dispatch') {
    if (!config.checkPulls) return
    const signatures = await loadSignatures(github, repo)
    const open = await github.paginate(github.rest.pulls.list, { ...repo, state: 'open', per_page: 100 })
    // Smallest first, as the notice goes on the first one of each person and that one then waits for them
    const sizes = new Map()
    for (const { number } of open) {
      const { data } = await github.rest.pulls.get({ ...repo, pull_number: number })
      sizes.set(number, data.additions + data.deletions)
    }
    open.sort((a, b) => sizes.get(a.number) - sizes.get(b.number))
    // One at a time, so that each sees whom the ones before have asked
    for (const pr of open) await checkPull(pr.number, signatures)
    return
  }

  const { comment, issue } = context.payload
  if (comment.user.type === 'Bot') return
  const number = issue.number
  const isPull = Boolean(issue.pull_request)
  const isMaintainer = maintainerIds.includes(comment.user.id)
  const react = (id, content) => github.rest.reactions.createForIssueComment({ ...repo, comment_id: id, content })

  /** The place that put the agreement in front of the signer, or undefined if this one never did. */
  const findShown = async () => {
    if (isPull) {
      // The template links it, so whoever signs right after opening need not wait for the prompt
      if (issue.body?.includes(url)) return issue.html_url
      const prompt = await findPrompt(number)
      if (prompt?.body.includes(url)) return prompt.html_url
      const { id, login } = comment.user
      return (await findAsked(number, [[id, login]])).get(login)
    }
    return number === signingIssue && issue.body?.includes(url) ? issue.html_url : undefined
  }

  const record = async () => {
    const shownAt = await findShown()
    if (!shownAt) {
      if (config.checkPulls && isPull && issue.state === 'open') {
        await checkPull(number, await loadSignatures(github, repo))
        await reply(number, `@${comment.user.login} The CLA has just been posted here. Please read it, then comment again.`)
      } else if (number === signingIssue) {
        await reply(number, `@${comment.user.login} The CLA link here is out of date, so this was not recorded. Please comment again once the maintainer has updated it.`)
        core.setFailed(`Issue #${signingIssue} does not link ${url}`)
      } else {
        const place = signingIssue ? `#${signingIssue}` : url
        await reply(number, `@${comment.user.login} Please sign at ${place}.`)
      }
      return
    }
    const signatures = await addSignature(github, repo, {
      githubId: comment.user.id,
      login: comment.user.login,
      claVersion: version,
      claCommit: commit,
      signedAt: comment.created_at,
      commentId: comment.id,
      comment: comment.html_url,
      text: comment.body,
      shownAt
    })
    await react(comment.id, '+1')
    if (!config.checkPulls) return
    const open = await github.paginate(github.rest.pulls.list, { ...repo, state: 'open', per_page: 100 })
    for (const pr of open) {
      const own = pr.number === number || pr.user?.id === comment.user.id
      // Someone else's, held for this person as a co-author
      const held = async () => (await statusOf(pr.head.sha))?.description?.split(/[\s,]+/).includes(comment.user.login)
      if (own || (await held())) await checkPull(pr.number, signatures)
    }
  }

  if (/^\/cla(\s|$)/.test(comment.body)) {
    const [, command] = comment.body.trim().split(/\s+/)
    if (command === 'recheck' && isPull) {
      await checkPull(number, await loadSignatures(github, repo))
      return
    }
    if (command === 'exempt' && isPull && isMaintainer) {
      const { data: pr } = await github.rest.pulls.get({ ...repo, pull_number: number })
      await setStatus(pr.head.sha, 'success', EXEMPT)
      await react(comment.id, '+1')
    }
    return
  }

  const signature = readSignature(comment.body, version)
  if (signature === 'full') await record()
  else if (signature === 'noted') {
    await reply(number, `@${comment.user.login} Not recorded: please post the sentence on its own, and anything else in a separate comment. The CLA can't be signed in part.`)
  }
}
