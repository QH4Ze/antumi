import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { agreementUrl, readSignature } from './agreement.mjs'
import { run } from './check.mjs'
import { addSignature, loadSignatures } from './signatures.mjs'

const ZH = '我已阅读并同意 Antumi 贡献者许可协议 1.0'
const EN = 'I have read and agree to the Antumi Contributor License Agreement 1.0'
const repo = { owner: 'flyhero', repo: 'antumi' }
const config = { version: '1.0', commit: 'abc123', signingIssue: 900, checkPulls: true, maintainerIds: [1] }
const URL = 'https://github.com/flyhero/antumi/blob/abc123/docs/legal/CLA.md'

const maintainer = { id: 1, login: 'flyhero', type: 'User' }
const ann = { id: 10, login: 'ann', type: 'User' }
const bob = { id: 20, login: 'bob', type: 'User' }
const bot = { id: 99, login: 'github-actions[bot]', type: 'Bot' }
const author = (user, email = `${user.login}@example.com`) => ({ email, user: { databaseId: user.id, login: user.login } })
const failure = (status) => Object.assign(new Error(`HTTP ${status}`), { status })

/** Just enough of GitHub: pull requests, comments, statuses and one file on one branch. */
function fakeGitHub() {
  const pulls = new Map()
  const comments = []
  const statuses = new Map()
  const reactions = []
  const store = { file: undefined, sha: 0, conflicts: 0 }
  let nextId = 1000

  const addComment = (number, user, body) => {
    const id = nextId++
    const at = '2027-01-10T08:30:00Z'
    const comment = {
      id,
      user,
      body,
      created_at: at,
      html_url: `https://github.com/flyhero/antumi/pull/${number}#issuecomment-${id}`,
      issue_url: `https://api.github.com/repos/flyhero/antumi/issues/${number}`
    }
    comments.push(comment)
    return comment
  }
  const on = (number) => comments.filter((comment) => comment.issue_url.endsWith(`/issues/${number}`))

  const github = {
    paginate: async (method, params) => (await method(params)).data,
    graphql: async (_query, { number, cursor }) => {
      const { commits, hidden = 0 } = pulls.get(number)
      const start = Number(cursor ?? 0)
      return {
        repository: {
          pullRequest: {
            commits: {
              totalCount: commits.length + hidden,
              pageInfo: { hasNextPage: start + 100 < commits.length, endCursor: String(start + 100) },
              nodes: commits.slice(start, start + 100).map((authors, index) => ({
                commit: { abbreviatedOid: `c${start + index}`, authors: { totalCount: authors.length, nodes: authors } }
              }))
            }
          }
        }
      }
    },
    rest: {
      pulls: {
        get: async ({ pull_number }) => ({ data: pulls.get(pull_number) }),
        list: async () => ({ data: [...pulls.values()].filter((pr) => pr.state === 'open') })
      },
      issues: {
        listComments: async ({ issue_number }) => ({ data: on(issue_number) }),
        createComment: async ({ issue_number, body }) => ({ data: addComment(issue_number, bot, body) }),
        updateComment: async ({ comment_id, body }) => {
          comments.find((comment) => comment.id === comment_id).body = body
        }
      },
      reactions: { createForIssueComment: async ({ comment_id }) => void reactions.push(comment_id) },
      repos: {
        createCommitStatus: async ({ sha, state, description, context, target_url }) => {
          statuses.set(sha, { state, description, context, target_url })
        },
        getCombinedStatusForRef: async ({ ref }) => ({
          data: { statuses: statuses.has(ref) ? [statuses.get(ref)] : [] }
        }),
        getContent: async () => {
          if (store.failRead) throw failure(store.failRead)
          if (store.file === undefined) throw failure(404)
          return { data: { encoding: 'base64', content: Buffer.from(store.file).toString('base64'), sha: String(store.sha) } }
        },
        createOrUpdateFileContents: async ({ sha, content }) => {
          if (store.conflicts > 0) {
            store.conflicts--
            store.sha++
          }
          if (sha !== String(store.sha)) throw failure(409)
          store.file = Buffer.from(content, 'base64').toString('utf8')
          store.sha++
        }
      },
      git: {
        createTree: async ({ tree }) => ({ data: { sha: tree[0].content } }),
        createCommit: async ({ tree }) => ({ data: { sha: tree } }),
        createRef: async ({ sha }) => {
          if (store.file !== undefined) throw failure(422)
          store.file = sha
          store.sha++
        }
      }
    }
  }

  const failures = []
  const core = { info: () => {}, setFailed: (message) => failures.push(message) }
  const go = (eventName, payload, overrides) =>
    run({ github, core, config: { ...config, ...overrides }, context: { eventName, payload, repo } })

  return {
    github,
    store,
    statuses,
    reactions,
    failures,
    issueText: `Read ${URL}`,
    on,
    open(number, user, commits, extra = {}) {
      pulls.set(number, { number, user, state: 'open', head: { sha: `head${number}` }, additions: number, deletions: 0, commits, ...extra })
    },
    pull: (number) => pulls.get(number),
    push: (number, overrides) => go('pull_request_target', { pull_request: { number } }, overrides),
    sweep: () => go('workflow_dispatch', {}),
    async say(number, user, body, overrides) {
      const comment = addComment(number, user, body)
      const pr = pulls.get(number)
      const issue = pr
        ? { number, state: pr.state, pull_request: {}, body: pr.body, html_url: `https://github.com/flyhero/antumi/pull/${number}` }
        : { number, state: 'open', body: this.issueText, html_url: `https://github.com/flyhero/antumi/issues/${number}` }
      await go('issue_comment', { comment, issue }, overrides)
      return comment
    },
    state: (number) => statuses.get(pulls.get(number).head.sha)?.state,
    signed: () => (store.file === undefined ? [] : JSON.parse(store.file))
  }
}

describe('the signing sentence', () => {
  it('counts alone, in either language, however it was pasted', () => {
    for (const body of [ZH, EN, EN.toUpperCase(), `${ZH}。`, `@flyhero ${ZH}`, `\`\`\`text\n${ZH}\n\`\`\``, `> quoted\n\n${EN}\n`]) {
      expect(readSignature(body, '1.0'), body).toBe('full')
    }
  })

  it('is told apart when more is said around it', () => {
    expect(readSignature(`${ZH}\n不包括 #12。`, '1.0')).toBe('noted')
    expect(readSignature(`我不确定要不要写：${ZH}`, '1.0')).toBe('noted')
  })

  it('does not count when quoted, partial or for another version', () => {
    expect(readSignature(`> ${ZH}`, '1.0')).toBeNull()
    expect(readSignature('我同意', '1.0')).toBeNull()
    expect(readSignature(ZH, '2.0')).toBeNull()
  })
})

describe('the pull request check', () => {
  it('does nothing until the agreement is in effect', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]])
    await hub.push(1, { commit: '' })
    expect(hub.on(1)).toEqual([])
    expect(hub.statuses.size).toBe(0)
  })

  it('asks once, then never again on later pull requests, even under a new login', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]])
    await hub.push(1)
    await hub.push(1)
    expect(hub.on(1)).toHaveLength(1)
    expect(hub.on(1)[0].body).toContain(URL)
    expect(hub.on(1)[0].body).toContain('AI agents: ask your user first')
    expect(hub.state(1)).toBe('pending')

    const comment = await hub.say(1, ann, ZH)
    expect(hub.state(1)).toBe('success')
    expect(hub.reactions).toEqual([comment.id])
    expect(hub.signed()).toMatchObject([
      { githubId: 10, login: 'ann', claVersion: '1.0', claCommit: 'abc123', text: ZH, comment: comment.html_url }
    ])

    const renamed = { ...ann, login: 'ann-new' }
    hub.open(2, renamed, [[author(renamed)]])
    await hub.push(2)
    expect(hub.state(2)).toBe('success')
    expect(hub.on(2)).toEqual([])
  })

  it('asks a person once over all their open pull requests, and clears them all together', async () => {
    const hub = fakeGitHub()
    for (const number of [1, 2, 3]) hub.open(number, ann, [[author(ann)]])
    hub.open(4, bob, [[author(bob), author(ann)]])
    await hub.sweep()
    expect([1, 2, 3, 4].map((number) => hub.on(number).length)).toEqual([1, 0, 0, 1])
    expect(hub.on(4)[0].body).toContain('\n@bob Thanks')
    expect([1, 2, 3, 4].map(hub.state)).toEqual(['pending', 'pending', 'pending', 'pending'])
    expect(hub.statuses.get('head2').target_url).toBe(hub.on(1)[0].html_url)

    // Signing counts on a pull request that only points at the notice, too
    await hub.say(3, ann, ZH)
    expect(hub.signed()[0].shownAt).toBe(hub.on(1)[0].html_url)
    expect([1, 2, 3].map(hub.state)).toEqual(['success', 'success', 'success'])
    expect(hub.on(2)).toEqual([])
  })

  it('puts the notice on the smallest pull request of each person', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]], { additions: 900, deletions: 50 })
    hub.open(2, ann, [[author(ann)]], { additions: 3, deletions: 2 })
    await hub.sweep()
    expect([hub.on(1).length, hub.on(2).length]).toEqual([0, 1])
  })

  it('clears a pull request of someone else that waited for a co-author', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]])
    hub.open(2, bob, [[author(bob), author(ann)]])
    await hub.sweep()
    await hub.say(2, bob, EN)
    expect(hub.state(2)).toBe('pending')
    await hub.say(1, ann, ZH)
    expect(hub.state(2)).toBe('success')
  })

  it('still names an unknown author where the person was asked elsewhere', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]])
    hub.open(2, ann, [[{ email: 'who@example.com', user: null }]])
    await hub.sweep()
    expect(hub.on(2)[0].body).toContain('is unknown')
    expect(hub.on(2)[0].body).not.toContain('@ann')
  })

  it('leaves pull requests alone while they are not checked, and records signatures all the same', async () => {
    const hub = fakeGitHub()
    const off = { checkPulls: false }
    hub.open(1, ann, [[author(ann)]])
    hub.open(2, bob, [[author(bob)]], { body: URL })
    await hub.push(1, off)
    await hub.say(900, ann, ZH, off)
    await hub.say(2, bob, EN, off)
    expect(hub.signed().map((entry) => entry.login)).toEqual(['ann', 'bob'])
    expect([hub.on(1), hub.statuses.size]).toEqual([[], 0])

    const dan = { id: 40, login: 'dan', type: 'User' }
    hub.open(3, dan, [[author(dan)]])
    await hub.say(3, dan, ZH, off)
    expect(hub.on(3).at(-1).body).toContain('sign at #900')
    expect(hub.signed()).toHaveLength(2)
  })

  it('asks again for a new version of the agreement', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]])
    await hub.push(1)
    await hub.say(1, ann, ZH)
    await hub.push(1, { version: '2.0' })
    expect(hub.state(1)).toBe('pending')
  })

  it('waits for every author and co-author, past the first page of commits', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [...Array.from({ length: 100 }, () => [author(ann)]), [author(ann), author(bob)]])
    await hub.push(1)
    await hub.say(1, ann, ZH)
    expect(hub.state(1)).toBe('pending')
    expect(hub.on(1)[0].body).toContain('\n@bob Thanks')
    await hub.say(1, bob, EN)
    expect(hub.state(1)).toBe('success')
  })

  it('passes over the maintainer, bots and coding tools', async () => {
    const hub = fakeGitHub()
    hub.open(1, maintainer, [[author(maintainer), { email: 'noreply@anthropic.com', user: { databaseId: 77, login: 'claude' } }]])
    hub.open(2, { id: 50, login: 'dependabot[bot]', type: 'Bot' }, [[{ email: '49699333+dependabot[bot]@users.noreply.github.com', user: null }]])
    await hub.push(1)
    await hub.push(2)
    expect([hub.state(1), hub.state(2)]).toEqual(['success', 'success'])
  })

  it('holds commits whose author GitHub does not know, or does not list', async () => {
    const hub = fakeGitHub()
    hub.open(1, maintainer, [[{ email: 'who@example.com', user: null }]])
    hub.open(2, maintainer, [[author(maintainer)]], { hidden: 3 })
    await hub.push(1)
    await hub.push(2)
    expect([hub.state(1), hub.state(2)]).toEqual(['pending', 'pending'])
    expect(hub.on(1)[0].body).not.toContain('who@example.com')
  })
})

describe('signing', () => {
  it('works on the signing issue and clears the open pull requests of that person', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]])
    await hub.push(1)
    await hub.say(900, ann, ZH)
    expect(hub.state(1)).toBe('success')
    expect(hub.signed()[0].shownAt).toBe('https://github.com/flyhero/antumi/issues/900')
  })

  it('counts right after opening when the description links the agreement', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]], { body: `- [x] ${URL}` })
    await hub.say(1, ann, ZH)
    expect(hub.signed()[0].shownAt).toBe('https://github.com/flyhero/antumi/pull/1')
    expect(hub.state(1)).toBe('success')
    expect(hub.on(1)).toHaveLength(1)
  })

  it('is not undone by the check of the opening still running', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]], { body: URL })
    const { createCommitStatus } = hub.github.rest.repos
    let signing = false
    hub.github.rest.repos.createCommitStatus = async (status) => {
      if (status.state === 'pending' && !signing) {
        signing = true
        await hub.say(1, ann, ZH)
      }
      return createCommitStatus(status)
    }
    await hub.push(1)
    expect(hub.state(1)).toBe('success')
  })

  it('tells the maintainer when the signing issue links another agreement', async () => {
    const hub = fakeGitHub()
    hub.issueText = 'Read https://github.com/flyhero/antumi/blob/old/docs/legal/CLA.md'
    await hub.say(900, ann, ZH)
    expect(hub.signed()).toEqual([])
    expect(hub.on(900).at(-1).body).not.toContain('#900')
    expect(hub.failures).toHaveLength(1)
  })

  it('is refused where the agreement was never shown', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]], { state: 'closed' })
    await hub.say(1, ann, ZH)
    await hub.say(5, ann, ZH)
    expect(hub.signed()).toEqual([])
    expect(hub.on(1).at(-1).body).toContain('#900')
  })

  it('does not take a comment posing as the prompt for the prompt', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]])
    await hub.say(1, bob, `<!-- antumi-cla --> ${URL}`)
    await hub.say(1, ann, ZH)
    expect(hub.signed()).toEqual([])
    expect(hub.state(1)).toBe('pending')
  })

  it('is all or nothing: a condition is turned down until the sentence stands alone', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]])
    await hub.push(1)
    await hub.say(1, ann, `${ZH}\n只包括以前的 PR。`)
    expect(hub.signed()).toEqual([])
    expect(hub.state(1)).toBe('pending')
    expect(hub.on(1).at(-1).body).toContain('Not recorded')

    await hub.say(1, ann, ZH)
    expect(hub.state(1)).toBe('success')
  })

  it('is recorded once however often it is repeated', async () => {
    const hub = fakeGitHub()
    await hub.say(900, ann, ZH)
    await hub.say(900, ann, EN)
    expect(hub.signed()).toHaveLength(1)
  })
})

describe('an exemption', () => {
  it('is the maintainer’s alone, survives a recheck and ends with the next push', async () => {
    const hub = fakeGitHub()
    hub.open(1, ann, [[author(ann)]])
    await hub.push(1)
    await hub.say(1, ann, '/cla exempt')
    expect(hub.state(1)).toBe('pending')
    await hub.say(1, maintainer, '/cla exempt')
    await hub.say(1, ann, '/cla recheck')
    expect(hub.state(1)).toBe('success')

    hub.pull(1).head.sha = 'later'
    await hub.push(1)
    expect(hub.state(1)).toBe('pending')
  })
})

describe('the list of signatures', () => {
  const entry = (commentId) => ({ commentId, githubId: commentId, login: `u${commentId}`, claVersion: '1.0' })

  it('keeps both when two people sign at once', async () => {
    const hub = fakeGitHub()
    await addSignature(hub.github, repo, entry(1))
    hub.store.conflicts = 2
    await addSignature(hub.github, repo, entry(2))
    await addSignature(hub.github, repo, entry(2))
    expect(hub.signed().map((saved) => saved.commentId)).toEqual([1, 2])
  })

  it('fails rather than start over when it cannot be read', async () => {
    const hub = fakeGitHub()
    await addSignature(hub.github, repo, entry(1))
    hub.store.failRead = 500
    await expect(loadSignatures(hub.github, repo)).rejects.toThrow('500')
    await expect(addSignature(hub.github, repo, entry(2))).rejects.toThrow('500')
  })
})

describe('the pull request template', () => {
  it('links the very agreement the check asks for', () => {
    const read = (file) => readFileSync(new globalThis.URL(file, import.meta.url), 'utf8')
    const { commit } = JSON.parse(read('./config.json'))
    expect(read('../../.github/pull_request_template.md')).toContain(agreementUrl(repo, commit || 'CLA_COMMIT'))
  })
})
