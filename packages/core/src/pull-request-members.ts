import type { PullRequestRepo } from '@antumi/protocol'

const KNOWN_MS = 10 * 60_000
// A host that would not say is asked again sooner, though not at every poll.
const UNSAID_MS = 60_000

// Who of those writing on a pull request belongs to its project, for a host whose comments do not
// say, in GitHub's words for it. Nobody's standing is given while the host does not tell.
export class ProjectMembers {
  private readonly said = new Map<string, { member: Promise<boolean | null>; until: number }>()

  // members: which of the given people belong to the project.
  constructor(
    private readonly members: (repo: PullRequestRepo, people: readonly string[]) => Promise<readonly string[]>,
    private readonly now: () => number
  ) {}

  async standings(repo: PullRequestRepo, people: readonly string[]): Promise<(person: string) => { association?: string }> {
    // People by the host's own spelling: another case may be another account.
    const keyOf = (person: string) => `${repo.origin ?? ''}\0${repo.owner}/${repo.name}\0${person}`
    for (const [key, { until }] of this.said) if (this.now() >= until) this.said.delete(key)
    const wanted = [...new Set(people)]
    const asked = wanted.filter((person) => !this.said.has(keyOf(person)))
    if (asked.length > 0) {
      const found = this.members(repo, asked).then((list) => new Set(list.map(keyOf)), () => null)
      for (const person of asked) {
        const key = keyOf(person)
        const entry = { member: found.then((list) => list && list.has(key)), until: this.now() + KNOWN_MS }
        this.said.set(key, entry)
        void found.then((list) => { if (!list) entry.until = this.now() + UNSAID_MS })
      }
    }
    const known = new Map(await Promise.all(wanted.map(async (person) => [person, await this.said.get(keyOf(person))?.member ?? null] as const)))
    return (person) => {
      const member = known.get(person) ?? null
      return member === null ? {} : { association: member ? 'MEMBER' : 'NONE' }
    }
  }
}
