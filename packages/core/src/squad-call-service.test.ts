import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { teamCallsWaitingOnUser, type Squad, type SquadCall } from '@antumi/protocol'
import { AgentMemoryService } from './agent-memory-service'
import { AgentMemoryStore } from './agent-memory-store'
import { AgentProfileService } from './agent-profile-service'
import { AgentProfileStore } from './agent-profile-store'
import { AttachmentStore } from './attachment-store'
import { ConversationService } from './conversation-service'
import { ConversationStore } from './conversation-store'
import { fakeChatDaemon } from './fake-chat-agent'
import { ProjectRegistry } from './project-registry'
import { SquadCallService } from './squad-call-service'
import { SquadCallStore } from './squad-call-store'
import { SquadService } from './squad-service'
import { SquadStore } from './squad-store'
import { TaskService } from './task-service'
import { TaskStore } from './task-store'

describe('a chat invoking a team', () => {
  let root: string
  let repo: string
  let db: string
  let tasks: TaskStore
  let conversationStore: ConversationStore
  let projects: ProjectRegistry
  let chats: ConversationService
  let taskService: TaskService
  let squads: SquadService
  let profiles: AgentProfileService
  let calls: SquadCallService
  let store: SquadCallStore
  let daemon: ReturnType<typeof fakeChatDaemon>
  let parentId: string
  let squad: Squad
  let exhausted: boolean
  let told: SquadCall[]
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const commit = (cwd: string) => { git(cwd, 'add', '.'); git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'test') }
  const waitFor = async (check: () => boolean) => expect.poll(check, { timeout: 5000 }).toBe(true)
  beforeEach(async () => {
    root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-team-call-')))
    repo = path.join(root, 'app'); mkdirSync(repo)
    git(repo, 'init', '-q'); writeFileSync(path.join(repo, 'initial.txt'), 'initial'); commit(repo)
    git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    git(repo, 'switch', '-qc', 'current-feature')
    writeFileSync(path.join(repo, 'feature.txt'), 'current feature'); commit(repo)
    db = path.join(root, 'antumi.db')
    tasks = new TaskStore(db); projects = new ProjectRegistry(db); conversationStore = new ConversationStore(db)
    daemon = fakeChatDaemon(); daemon.reply = () => {}
    const attachments = new AttachmentStore(path.join(root, 'attachments'))
    chats = new ConversationService(conversationStore, daemon, path.join(root, 'sessions'), (event) => {
      if (event.type === 'changed') { taskService?.chatChanged(event.conversation); squads?.conversationChanged(event.conversation) }
      if (event.type === 'chatItems') squads?.observe(event.conversationId, event.items)
      calls?.tick()
    }, projects, attachments)
    taskService = new TaskService(tasks, projects, path.join(root, 'worktrees'), () => calls?.tick(), attachments, chats)
    squads = new SquadService(new SquadStore(db), taskService, chats, { squad: () => {}, run: () => calls?.tick() })
    profiles = new AgentProfileService(new AgentProfileStore(db), chats, { profile: () => {}, call: () => {} })
    store = new SquadCallStore(db); exhausted = false; told = []
    calls = new SquadCallService(store, taskService, squads, chats, profiles, {
      changed: (call) => told.push(call), trust: async () => {}, disabled: () => [],
      quota: () => ({ state: exhausted ? 'exhausted' : 'ok', window: null, stale: false })
    })
    squads.setProfiles((id) => profiles.get(id))
    squads.registerRunPolicy({ snapshot: (id) => calls.snapshot(id), brief: (id) => calls.brief(id), beforeStart: (id) => calls.beforeStart(id), beforeFinish: (run) => calls.beforeFinish(run), memberAllowed: (member) => calls.memberAllowed(member) })
    taskService.setSquads(squads); taskService.setWorkspaceStarts((id) => calls.starts(id))
    chats.setSquadGuard((conversation) => squads.guardMember(conversation))
    chats.setCapacity({ maxConcurrentAgents: 20, agentConcurrency: { claude: 10 } }, () => { squads.tick(); calls.tick() })
    daemon.deliver = (event) => {
      if (event.event === 'data') chats.handleData(event)
      else if (event.event === 'exit') chats.handleExit(event.sessionId, event.exitCode)
      else chats.handleStderr(event.sessionId, event.data)
    }
    squad = await squads.create({ name: 'Delivery', leaderId: '11111111-1111-4111-8111-111111111111', members: [
      { id: '11111111-1111-4111-8111-111111111111', name: 'Leader', agent: 'claude', capability: 'readOnly' },
      { id: '22222222-2222-4222-8222-222222222222', name: 'Developer', agent: 'claude', capability: 'develop' }
    ] })
    parentId = (await chats.create('claude', [repo], false, { permissionMode: 'auto' })).id
  })
  afterEach(async () => {
    await calls.close(); await squads.close(); await profiles.close()
    projects.close(); conversationStore.close(); tasks.close(); rmSync(root, { recursive: true, force: true })
  })
  const dispatch = () => calls.dispatch(parentId, squad.id, 'Implement feature and verify', 'feature-1')
  it('offers a team whose lead runs on an agent with no read-only mode', () => {
    const legacyStore = new SquadStore(db)
    try {
      legacyStore.update(squad.id, { ...squad, members: squad.members.map((member) =>
        member.id === squad.leaderId ? { ...member, agent: 'gemini' } : member) })
    } finally { legacyStore.close() }
    // The caller's own mode: each developer takes it as far as its agent goes.
    expect(calls.targets(parentId)).toEqual([expect.objectContaining({ reason: null, permissionMode: 'auto' })])
  })

  it('creates one linked task, freezes the roster and starts from the actual caller commit', async () => {
    const call = await dispatch()
    await squads.update(squad.id, { ...squad, name: 'Edited' })
    expect((await dispatch()).id).toBe(call.id)
    await expect(calls.dispatch(parentId, squad.id, 'Different work', 'feature-1')).rejects.toMatchObject({ reason: 'invalid-params' })
    await waitFor(() => store.get(call.id).state === 'running')
    const task = taskService.get(call.taskId)
    const run = squads.runs(task.id)[0]!
    expect(tasks.list()).toHaveLength(1)
    expect(run.squad.name).toBe('Delivery')
    expect(run.permissionMode).toBe(call.permissionMode)
    expect(task.repos[0]?.start?.commit).toBe(git(repo, 'rev-parse', 'HEAD'))
    expect(readFileSync(path.join(task.repos[0]!.worktreePath!, 'feature.txt'), 'utf8')).toBe('current feature')
    expect(chats.get(run.leaderConversationId!).workspaceReadOnly).toBe(true)
    expect(task.repos[0]!.worktreePath).not.toBe(repo)
  })
  it('rolls back a duplicate task-and-call transaction', async () => {
    const call = await dispatch()
    expect(() => tasks.create('Duplicate', {}, store.link({ ...call, id: randomUUID(), taskId: randomUUID() }))).toThrow()
    expect(tasks.list()).toHaveLength(1)
    expect(store.list()).toHaveLength(1)
  })
  it('isolates multiple writable repositories while preserving read-only references', async () => {
    const other = path.join(root, 'other'); mkdirSync(other)
    git(other, 'init', '-q'); writeFileSync(path.join(other, 'other.txt'), 'other'); commit(other)
    const reference = path.join(root, 'reference'); mkdirSync(reference)
    const parent = await chats.create('claude', [repo, other], false, { permissionMode: 'ask', referencePaths: [reference] })
    const call = await calls.dispatch(parent.id, squad.id, 'Across repositories', 'multi')
    await waitFor(() => store.get(call.id).state === 'running')
    const repos = taskService.get(call.taskId).repos
    expect(repos).toHaveLength(3)
    expect(repos.filter((entry) => !entry.reference).every((entry) => entry.worktreePath && entry.worktreePath !== entry.path)).toBe(true)
    expect(repos.find((entry) => entry.path === reference)).toMatchObject({ reference: true, worktreePath: null, branch: null })
  })
  it('restricts a team call to the selected writable projects from the calling conversation', async () => {
    const other = path.join(root, 'other'); mkdirSync(other)
    git(other, 'init', '-q'); writeFileSync(path.join(other, 'other.txt'), 'other'); commit(other)
    const outside = path.join(root, 'outside'); mkdirSync(outside)
    git(outside, 'init', '-q'); writeFileSync(path.join(outside, 'out.txt'), 'out'); commit(outside)
    const plain = path.join(root, 'plain'); mkdirSync(plain)
    const reference = path.join(root, 'reference'); mkdirSync(reference)
    const parent = await chats.create('claude', [repo, other, plain, reference], false, { permissionMode: 'ask', referencePaths: [reference] })

    // Selecting only the second project creates one worktree and places it at position 0 (the task's primary project).
    const call = await calls.dispatch(parent.id, squad.id, 'Deploy control', 'only-other', [], undefined, [`${other}${path.sep}`, other])
    expect(call.sources.filter((source) => !source.reference).map((source) => source.path)).toEqual([other])
    // Repeating the same ref with equivalent paths (or omitting projects) is idempotent, while different explicit projects are rejected.
    expect((await calls.dispatch(parent.id, squad.id, 'Deploy control', 'only-other', [], undefined, [other])).id).toBe(call.id)
    expect((await calls.dispatch(parent.id, squad.id, 'Deploy control', 'only-other')).id).toBe(call.id)
    await expect(calls.dispatch(parent.id, squad.id, 'Deploy control', 'only-other', [], undefined, [repo])).rejects.toMatchObject({ reason: 'invalid-params' })

    // A path through a symlink names the same project, for a retry as for a new call.
    const link = path.join(root, 'link'); symlinkSync(other, link, 'junction')
    expect((await calls.dispatch(parent.id, squad.id, 'Deploy control', 'only-other', [], undefined, [link])).id).toBe(call.id)

    // Multi-project selection deduplicates in order and makes the first selected project primary.
    const ordered = await calls.dispatch(parent.id, squad.id, 'Cross repo', 'ordered', [], undefined, [link, repo, other])
    expect(ordered.sources.filter((source) => !source.reference).map((source) => source.path)).toEqual([other, repo])
    expect(taskService.get(ordered.taskId).repos.filter((entry) => !entry.reference).map((entry) => entry.path)).toEqual([other, repo])

    await waitFor(() => store.get(call.id).state === 'running')
    const repos = taskService.get(call.taskId).repos
    expect(repos.filter((entry) => !entry.reference).map((entry) => entry.path)).toEqual([other])
    expect(repos[0]?.path).toBe(other)
    expect(repos[0]?.worktreePath).toBeTruthy()
    expect(repos.find((entry) => entry.path === reference)).toMatchObject({ reference: true, worktreePath: null })

    // Projects outside the conversation, read-only references (even when also listed in projectPaths), and non-Git projects are rejected without creating tasks.
    await expect(calls.dispatch(parent.id, squad.id, 'Escape', 'outside', [], undefined, [outside])).rejects.toMatchObject({ reason: 'squad-call-project', message: expect.stringContaining(`可选：${repo}、${other}`) })
    await expect(calls.dispatch(parent.id, squad.id, 'Write ref', 'ref-proj', [], undefined, [reference])).rejects.toMatchObject({ reason: 'squad-call-project' })
    await expect(calls.dispatch(parent.id, squad.id, 'Non git', 'plain-proj', [], undefined, [plain])).rejects.toMatchObject({ reason: 'worktree-not-git' })
    expect(tasks.list()).toHaveLength(2)
  })
  it('keeps omitted-projects ref retries idempotent after the conversation changes projects', async () => {
    const other = path.join(root, 'other'); mkdirSync(other)
    git(other, 'init', '-q'); writeFileSync(path.join(other, 'other.txt'), 'other'); commit(other)
    const call = await dispatch()
    await chats.setAdditionalProjects(parentId, [other])
    expect((await dispatch()).id).toBe(call.id)
    await expect(calls.dispatch(parentId, squad.id, 'Implement feature and verify', 'feature-1', [], undefined, [other])).rejects.toMatchObject({ reason: 'invalid-params' })
    await chats.setAdditionalProjects(parentId, [])
    expect((await dispatch()).id).toBe(call.id)
  })
  it('does not silently change a queued call to a newer source commit', async () => {
    chats.setCapacity({ maxConcurrentAgents: 1 }, () => calls.tick())
    const call = await dispatch()
    expect(store.get(call.id).state).toBe('queued')
    writeFileSync(path.join(repo, 'later.txt'), 'later'); commit(repo)
    chats.setCapacity({ maxConcurrentAgents: 20 }, () => calls.tick())
    await waitFor(() => store.get(call.id).state === 'failed')
    expect(store.get(call.id).error).toContain('提交已改变')
    expect(tasks.list()).toHaveLength(1)
    expect(taskService.get(call.taskId).repos[0]?.worktreePath).toBeNull()
  })
  it('downgrades queued permissions when the parent becomes more restrictive', async () => {
    chats.setCapacity({ maxConcurrentAgents: 1 }, () => calls.tick())
    const call = await dispatch()
    await chats.setOption(parentId, 'permissionMode', 'ask')
    chats.setCapacity({ maxConcurrentAgents: 20 }, () => calls.tick())
    await waitFor(() => store.get(call.id).state === 'running')
    expect(squads.runs(call.taskId)[0]?.permissionMode).toBe('ask')
    expect(store.get(call.id).permissionMode).toBe('ask')
  })
  it('runs a team in the mode its caller names, following the caller down but never back up past it', async () => {
    await expect(calls.dispatch(parentId, squad.id, 'Implement feature', 'wide', [], 'bypass')).rejects.toMatchObject({ reason: 'mode-wider-than-caller' })
    const parent = (await chats.create('claude', [repo], true, { permissionMode: 'bypass' })).id
    const call = await calls.dispatch(parent, squad.id, 'Implement feature', 'picked', [], 'acceptEdits')
    expect(call).toMatchObject({ permissionMode: 'acceptEdits', pickedMode: 'acceptEdits', allowBypass: false })
    await waitFor(() => store.get(call.id).state === 'running')
    expect(squads.runs(call.taskId)[0]?.permissionMode).toBe('acceptEdits')
    // The caller narrowing below it takes the team down; going wide again, no wider than named.
    await chats.setOption(parent, 'permissionMode', 'ask')
    await waitFor(() => store.get(call.id).permissionMode === 'ask')
    await chats.setOption(parent, 'permissionMode', 'bypass')
    await waitFor(() => store.get(call.id).permissionMode === 'acceptEdits')
    expect(squads.runs(call.taskId)[0]?.permissionMode).toBe('acceptEdits')
  })
  it.each(['ask', 'acceptEdits', 'bypass'])('passes the parent %s mode to developers and to the leader, which its brief keeps to coordinating', async (permissionMode) => {
    const parent = await chats.create('claude', [repo], true, { permissionMode })
    const call = await calls.dispatch(parent.id, squad.id, 'Implement feature', 'inherit')
    await waitFor(() => store.get(call.id).state === 'running')
    const run = squads.runs(call.taskId)[0]!
    const leader = chats.get(run.leaderConversationId!)
    expect(leader).toMatchObject({ workspaceReadOnly: true, readOnlyByInstruction: true, chatOptions: { permissionMode } })
    expect(chats.allowsBypass(leader.id)).toBe(permissionMode === 'bypass')
    await squads.dispatch(leader.id, squad.members[1]!.id, 'Implement the feature', 'develop')
    daemon.emit(leader.sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'delegated', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => squads.runs(call.taskId)[0]?.works[0]?.state === 'running')
    const work = squads.runs(call.taskId)[0]!.works[0]!
    const developer = chats.get(work.conversationId!)
    expect(developer.workspaceReadOnly).toBe(false)
    expect(developer.chatOptions?.permissionMode).toBe(permissionMode)
    expect(chats.allowsBypass(developer.id)).toBe(permissionMode === 'bypass')
    if (permissionMode === 'bypass') expect(daemon.spawns.at(-1)?.args).toEqual(expect.arrayContaining(['--allow-dangerously-skip-permissions', '--permission-mode', 'bypassPermissions']))
  })
  it('takes a running team along when the calling conversation switches mode, until the run is switched itself', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    const leader = chats.get(squads.runs(call.taskId)[0]!.leaderConversationId!)
    await squads.dispatch(leader.id, squad.members[1]!.id, 'Implement the feature', 'develop')
    daemon.emit(leader.sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'delegated', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => squads.runs(call.taskId)[0]?.works[0]?.state === 'running')
    const developer = squads.runs(call.taskId)[0]!.works[0]!.conversationId!
    expect(chats.get(developer).chatOptions?.permissionMode).toBe('acceptEdits')

    await chats.setOption(parentId, 'permissionMode', 'ask')
    await waitFor(() => chats.get(developer).chatOptions?.permissionMode === 'ask')
    expect(store.get(call.id).permissionMode).toBe('ask')
    expect(squads.runs(call.taskId)[0]?.permissionMode).toBe('ask')
    expect(chats.get(leader.id).workspaceReadOnly).toBe(true)

    expect(squads.runs(call.taskId)[0]?.canGrantBypass).toBeUndefined()
    await expect(squads.grantBypass(squads.runs(call.taskId)[0]!.id)).rejects.toMatchObject({ reason: 'squad-managed' })
    await squads.setPermissionMode(squads.runs(call.taskId)[0]!.id, 'acceptEdits')
    calls.tick()
    await calls.reconcile()
    expect(squads.runs(call.taskId)[0]?.permissionMode).toBe('acceptEdits')
  })
  it('leaves a developer with a mode of its own in it as the calling conversation switches', async () => {
    squad = await squads.update(squad.id, { ...squad, members: squad.members.map((member) => member.capability === 'develop' ? { ...member, permissionMode: 'ask' } : member) })
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    const run = () => squads.runs(call.taskId)[0]!
    expect(run()).toMatchObject({ permissionMode: call.permissionMode, memberModes: { [squad.members[1]!.id]: 'ask' } })
    const leader = chats.get(run().leaderConversationId!)
    await squads.dispatch(leader.id, squad.members[1]!.id, 'Implement the feature', 'develop')
    daemon.emit(leader.sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'delegated', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => run().works[0]?.state === 'running')
    const developer = run().works[0]!.conversationId!
    expect(chats.get(developer).chatOptions?.permissionMode).toBe('ask')

    await chats.setOption(parentId, 'permissionMode', 'acceptEdits')
    await waitFor(() => run().permissionMode === 'acceptEdits')
    expect(run().memberModes).toEqual({ [squad.members[1]!.id]: 'ask' })
    expect(chats.get(developer).chatOptions?.permissionMode).toBe('ask')
  })
  it('says which conversation called the team, and who of the team waits on the user, as that changes', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    const leader = chats.get(squads.runs(call.taskId)[0]!.leaderConversationId!)
    await squads.dispatch(leader.id, squad.members[1]!.id, 'Implement the feature', 'develop')
    daemon.emit(leader.sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'delegated', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => squads.runs(call.taskId)[0]?.works[0]?.state === 'running')
    const developer = chats.get(squads.runs(call.taskId)[0]!.works[0]!.conversationId!)
    expect(calls.handedOutBy(leader)).toBe(parentId)
    expect(calls.handedOutBy(developer)).toBe(parentId)
    expect(calls.handedOutBy(chats.get(parentId))).toBeNull()
    expect(calls.ownerWaits(parentId)).toBe(false)
    expect(calls.list(parentId)[0]?.waiting).toEqual([])

    daemon.emit(developer.sessionId!, { type: 'control_request', request_id: 'ask-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf build' }, tool_use_id: 'toolu_ask-1' } })
    await waitFor(() => calls.ownerWaits(parentId))
    const waiting = [{ conversationId: developer.id, memberId: squad.members[1]!.id }]
    expect(calls.list(parentId)[0]?.waiting).toEqual(waiting)
    await waitFor(() => JSON.stringify(told.at(-1)?.waiting) === JSON.stringify(waiting))
    expect(teamCallsWaitingOnUser(calls.list(parentId)).map(({ conversationId, member }) => [conversationId, member.name])).toEqual([[developer.id, 'Developer']])

    // The member goes on: nobody waits, and the clients are told so.
    daemon.emit(developer.sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'done', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => !calls.ownerWaits(parentId))
    await waitFor(() => JSON.stringify(told.at(-1)?.waiting) === '[]')
  })
  it('names a member the leader added when it waits on the user', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    const leader = chats.get(squads.runs(call.taskId)[0]!.leaderConversationId!)
    const added = await squads.addMember(leader.id, squad.members[1]!.id, 'Developer 2')
    await squads.dispatch(leader.id, added.id, 'Implement the feature', 'develop')
    daemon.emit(leader.sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'delegated', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => squads.runs(call.taskId)[0]?.works[0]?.state === 'running')
    const developer = chats.get(squads.runs(call.taskId)[0]!.works[0]!.conversationId!)
    daemon.emit(developer.sessionId!, { type: 'control_request', request_id: 'ask-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf build' }, tool_use_id: 'toolu_ask-1' } })
    await waitFor(() => calls.ownerWaits(parentId))
    expect(teamCallsWaitingOnUser(calls.list(parentId)).map(({ conversationId, member }) => [conversationId, member.name])).toEqual([[developer.id, 'Developer 2']])
    // The team as it was called is what a new run starts from.
    expect(store.get(call.id).squad.members.map((member) => member.name)).not.toContain('Developer 2')
  })

  it('propagates newly authorized bypass mode from the calling conversation to a running team, its leader included', async () => {
    const parent = await chats.create('claude', [repo], true, { permissionMode: 'acceptEdits' })
    const call = await calls.dispatch(parent.id, squad.id, 'Implement feature', 'running-bypass')
    await waitFor(() => store.get(call.id).state === 'running')
    expect(store.get(call.id)).toMatchObject({ permissionMode: 'acceptEdits', allowBypass: false })
    expect(squads.runs(call.taskId)[0]).toMatchObject({ permissionMode: 'acceptEdits', allowBypass: false })

    const leader = chats.get(squads.runs(call.taskId)[0]!.leaderConversationId!)
    await chats.setOption(parent.id, 'permissionMode', 'bypass')
    await waitFor(() => squads.runs(call.taskId)[0]?.permissionMode === 'bypass')
    expect(store.get(call.id)).toMatchObject({ permissionMode: 'bypass', allowBypass: true })
    expect(squads.runs(call.taskId)[0]).toMatchObject({ permissionMode: 'bypass', allowBypass: true })
    // A leader started without leave to bypass refuses the switch while it runs, and takes the
    // run's mode when it next goes on (resumeSquadLeader).
    expect(chats.get(leader.id).workspaceReadOnly).toBe(true)
    expect(chats.allowsBypass(leader.id)).toBe(true)

    // Subsequent develop work dispatched on the same run starts with bypass and allowBypass: true.
    await squads.dispatch(leader.id, squad.members[1]!.id, 'Implement the feature', 'develop')
    daemon.emit(leader.sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'delegated', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => squads.runs(call.taskId)[0]?.works[0]?.state === 'running')
    const developer = chats.get(squads.runs(call.taskId)[0]!.works[0]!.conversationId!)
    expect(developer.workspaceReadOnly).toBe(false)
    expect(developer.chatOptions?.permissionMode).toBe('bypass')
    expect(chats.allowsBypass(developer.id)).toBe(true)
  })
  it('grants a running team bypass only when the calling conversation switches to it', async () => {
    const parent = await chats.create('claude', [repo], true, { permissionMode: 'ask' })
    const call = await calls.dispatch(parent.id, squad.id, 'Implement feature', 'granted-not-chosen')
    await waitFor(() => store.get(call.id).state === 'running')
    await chats.setOption(parent.id, 'permissionMode', 'acceptEdits')
    await waitFor(() => squads.runs(call.taskId)[0]?.permissionMode === 'acceptEdits')
    expect(store.get(call.id)).toMatchObject({ permissionMode: 'acceptEdits', allowBypass: false })
    expect(squads.runs(call.taskId)[0]?.allowBypass).toBe(false)
  })
  it('inherits a newly selected bypass mode when a queued team starts', async () => {
    const parent = await chats.create('claude', [repo], true, { permissionMode: 'ask' })
    chats.setCapacity({ maxConcurrentAgents: 1 }, () => calls.tick())
    const call = await calls.dispatch(parent.id, squad.id, 'Implement feature', 'queued-bypass')
    expect(store.get(call.id).state).toBe('queued')
    await chats.setOption(parent.id, 'permissionMode', 'bypass')
    chats.setCapacity({ maxConcurrentAgents: 20 }, () => calls.tick())
    await waitFor(() => store.get(call.id).state === 'running')
    expect(store.get(call.id)).toMatchObject({ permissionMode: 'bypass', allowBypass: true })
    expect(squads.runs(call.taskId)[0]).toMatchObject({ permissionMode: 'bypass', allowBypass: true })
  })
  it('does not keep bypass permission after the parent allowance is revoked', async () => {
    const parent = await chats.create('claude', [repo], true, { permissionMode: 'bypass' })
    chats.setCapacity({ maxConcurrentAgents: 1 }, () => calls.tick())
    const call = await calls.dispatch(parent.id, squad.id, 'Implement feature', 'revoke-bypass')
    conversationStore.setChatOptions(parent.id, { allowBypass: false })
    chats.setCapacity({ maxConcurrentAgents: 20 }, () => calls.tick())
    await waitFor(() => store.get(call.id).state === 'running')
    expect(store.get(call.id)).toMatchObject({ permissionMode: 'acceptEdits', allowBypass: false })
    expect(squads.runs(call.taskId)[0]).toMatchObject({ permissionMode: 'acceptEdits', allowBypass: false })
  })
  it('runs review work in the parent\'s mode, read-only by its instructions', async () => {
    const parent = await chats.create('claude', [repo], true, { permissionMode: 'bypass' })
    const call = await calls.dispatch(parent.id, squad.id, 'Review feature', 'review-bypass')
    await waitFor(() => store.get(call.id).state === 'running')
    const run = squads.runs(call.taskId)[0]!
    const leader = chats.get(run.leaderConversationId!)
    await squads.dispatch(leader.id, squad.members[1]!.id, 'Review only', 'readOnly')
    daemon.emit(leader.sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'delegated', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => squads.runs(call.taskId)[0]?.works[0]?.state === 'running')
    const reviewer = chats.get(squads.runs(call.taskId)[0]!.works[0]!.conversationId!)
    expect(reviewer).toMatchObject({ workspaceReadOnly: true, readOnlyByInstruction: true })
    expect(reviewer.chatOptions?.permissionMode).toBe('bypass')
    expect(daemon.spawns.at(-1)?.args).toContain('--allow-dangerously-skip-permissions')
    expect(daemon.spawns.at(-1)?.args).not.toContain('--disallowedTools')
    expect(leader).toMatchObject({ workspaceReadOnly: true, readOnlyByInstruction: true, chatOptions: { permissionMode: 'bypass' } })
  })
  it('rejects untracked edits without leaving a task or a call', async () => {
    writeFileSync(path.join(repo, 'draft.txt'), 'uncommitted')
    await expect(dispatch()).rejects.toMatchObject({ reason: 'delegation-dirty' })
    expect(tasks.list()).toHaveLength(0); expect(store.list()).toHaveLength(0)
  })
  it('does not expand planning permissions or permit delegation from a channel', async () => {
    await chats.setOption(parentId, 'permissionMode', 'plan')
    expect(calls.targets(parentId)[0]?.reason).toContain('规划')
    await expect(dispatch()).rejects.toMatchObject({ reason: 'squad-call-forbidden' })
    conversationStore.setChannel(parentId, { channelId: squad.id, platform: 'slack', asker: 'u', place: 'p' })
    expect(calls.targets(parentId)).toEqual([])
    await expect(dispatch()).rejects.toMatchObject({ reason: 'squad-call-forbidden' })
  })
  it('requires an explicit team allow-list on a configured agent', async () => {
    const profile = profiles.save({ name: 'Role', agent: 'claude', capability: 'develop', audience: 'both' })
    const parent = await chats.create('claude', [repo], false, { profile, permissionMode: 'ask' })
    expect(calls.targets(parent.id)).toEqual([])
    const allowed = profiles.save({ ...profile, callableSquads: [squad.id] }, profile.id)
    const another = await chats.create('claude', [repo], false, { profile: allowed, permissionMode: 'ask' })
    expect(calls.targets(another.id).map((entry) => entry.squad.id)).toEqual([squad.id])
  })
  it('goes by the teams its agent is allowed now in a conversation already open', async () => {
    const profile = profiles.save({ name: 'Role', agent: 'claude', capability: 'develop' })
    const parent = await chats.create('claude', [repo], false, { profile, permissionMode: 'ask' })
    const allow = (callableSquads: string[]) => profiles.save({ ...profile, callableSquads }, profile.id)
    allow([squad.id])
    expect(calls.targets(parent.id).map((entry) => entry.squad.id)).toEqual([squad.id])
    const call = await calls.dispatch(parent.id, squad.id, 'Implement feature', 'live-1')
    allow([])
    expect(calls.targets(parent.id)).toEqual([])
    await expect(calls.dispatch(parent.id, squad.id, 'Implement more', 'live-2')).rejects.toMatchObject({ reason: 'squad-call-forbidden' })
    expect(store.get(call.id).parentId).toBe(parent.id)
  })
  it.each(['auto', 'plan', 'bypass'] as const)('previews the same teams and restrictions for a %s draft', async (permissionMode) => {
    const parent = await chats.create('claude', [repo], true, { permissionMode })
    const before = chats.listAll().length
    expect(calls.draftTargets({ permissionMode, allowBypass: true })).toEqual(calls.targets(parent.id))
    expect(chats.listAll()).toHaveLength(before)
    expect(tasks.list()).toHaveLength(0)
    exhausted = true
    expect(calls.draftTargets({ permissionMode, allowBypass: true })[0]?.reason).toBe('队长的额度已用完')
  })
  it('applies a draft profile team allow-list and read-only restriction', async () => {
    const profile = profiles.save({ name: 'Planner', agent: 'claude', capability: 'readOnly', callableSquads: [squad.id] })
    const parent = await chats.create('claude', [repo], false, { profile, permissionMode: 'ask' })
    expect(calls.draftTargets({ profileId: profile.id, permissionMode: 'ask' })).toEqual(calls.targets(parent.id))
    expect(calls.draftTargets({ profileId: profile.id })[0]?.reason).toContain('规划')
    profiles.save({ ...profile, callableSquads: [] }, profile.id)
    expect(calls.draftTargets({ profileId: profile.id })).toEqual([])
  })
  it('rejects exhausted leaders before creating a task', async () => {
    exhausted = true
    await expect(dispatch()).rejects.toMatchObject({ reason: 'squad-call-forbidden' })
    expect(tasks.list()).toHaveLength(0)
  })
  it('requires committed work before review and exposes real branches in the result', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    const task = taskService.get(call.taskId)
    const run = squads.runs(task.id)[0]!
    const workspace = task.repos[0]!.worktreePath!
    writeFileSync(path.join(workspace, 'result.txt'), 'implemented')
    await expect(calls.beforeFinish(run)).rejects.toMatchObject({ reason: 'squad-work-uncommitted' })
    commit(workspace)
    await squads.finish(run.leaderConversationId!, 'Implemented and tested')
    const session = chats.get(run.leaderConversationId!).sessionId!
    daemon.emit(session, { type: 'result', subtype: 'success', is_error: false, result: 'done', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => store.get(call.id).state === 'review')
    expect(store.get(call.id)).toMatchObject({ version: 1, deliveredVersion: 0, outcomes: [{ source: repo, outcome: { commits: 1, changes: 0 } }] })
    expect(taskService.get(task.id).status).toBe('review')
    expect(calls.deliverySource().pending(parentId)).toHaveLength(1)
    calls.list(parentId, true)
    expect(calls.deliverySource().pending(parentId)).toHaveLength(0)
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(call.sources[0]!.base)
    git(repo, 'merge', '--ff-only', store.get(call.id).outcomes[0]!.outcome.head!)
    expect(readFileSync(path.join(repo, 'result.txt'), 'utf8')).toBe('implemented')
    expect(taskService.get(task.id).status).toBe('review')
    await squads.complete(task.id)
    await calls.reconcile()
    expect(store.get(call.id)).toMatchObject({ completed: true, version: 1 })
    expect(calls.deliverySource().pending(parentId)).toEqual([])
  })
  it('reports manual completion after continuing a reviewed team, without replaying the old result', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    const run = squads.runs(call.taskId)[0]!
    const leader = run.leaderConversationId!
    await squads.finish(leader, 'First delivery')
    daemon.emit(chats.get(leader).sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'done', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => store.get(call.id).state === 'review')
    calls.list(parentId, true)
    await squads.resume(call.taskId)
    await waitFor(() => store.get(call.id).state !== 'review')
    await squads.complete(call.taskId)
    expect(taskService.get(call.taskId).status).toBe('done')
    await calls.reconcile()
    expect(calls.deliverySource().pending(parentId)).toMatchObject([{ version: 2, body: { state: 'completed', result: '用户已将团队任务标为完成。', outcomes: [] } }])
    expect(told.some((entry) => entry.state === 'cancelled')).toBe(false)
    calls.list(parentId, true)
    await calls.reconcile()
    expect(calls.deliverySource().pending(parentId)).toEqual([])
  })
  // Its leader hands the version in and ends its turn; the caller has read it.
  const handBack = async (call: SquadCall, summary: string, version: number) => {
    const leader = squads.runs(call.taskId)[0]!.leaderConversationId!
    await squads.finish(leader, summary)
    daemon.emit(chats.get(leader).sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'done', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => store.get(call.id).state === 'review' && store.get(call.id).version === version)
    return leader
  }
  const said = (id: string) => chats.messages(id).filter((message) => message.role === 'user').map((message) => message.text)
  it('has the same leader go on with a follow-up after a hand-back, and hands the next version back', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    const run = squads.runs(call.taskId)[0]!
    const leader = await handBack(call, 'First delivery', 1)
    await expect(calls.message(parentId, call.id, 'Add tests')).rejects.toMatchObject({ reason: 'squad-call-message-undelivered' })
    calls.list(parentId, true)
    const states = told.length
    expect(await calls.message(parentId, call.id, 'Add tests')).toMatchObject({ id: call.id, taskId: call.taskId, state: 'running' })
    expect(told.slice(states).some((entry) => entry.state === 'awaiting')).toBe(false)
    expect(squads.runs(call.taskId)).toHaveLength(1)
    expect(squads.runs(call.taskId)[0]).toMatchObject({ id: run.id, state: 'running', summary: null, leaderConversationId: leader })
    expect(tasks.list()).toHaveLength(1)
    expect(taskService.get(call.taskId).status).toBe('running')
    expect(said(leader).at(-1)).toContain('Add tests')
    await handBack(call, 'Second delivery', 2)
    expect(calls.deliverySource().pending(parentId)).toMatchObject([{ version: 2, body: { result: expect.stringContaining('Second delivery') } }])
  })
  it('takes a follow-up on a team whose work the user has accepted', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    const leader = await handBack(call, 'First delivery', 1)
    calls.list(parentId, true)
    await squads.complete(call.taskId)
    await calls.reconcile()
    expect(store.get(call.id).completed).toBe(true)
    expect(calls.recentlyDone(parentId).map((entry) => entry.id)).toEqual([call.id])
    await calls.message(parentId, call.id, 'One more thing')
    expect(taskService.get(call.taskId).status).toBe('running')
    expect(store.get(call.id)).toMatchObject({ state: 'running' })
    expect(store.get(call.id).completed).toBeUndefined()
    expect(calls.recentlyDone(parentId)).toEqual([])
    expect(said(leader).at(-1)).toContain('One more thing')
  })
  it('queues a follow-up behind the leader\'s turn, which is not handed in before the leader has read it', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    const leader = squads.runs(call.taskId)[0]!.leaderConversationId!
    const before = said(leader).length
    await calls.message(parentId, call.id, 'Mind the dark theme')
    expect(said(leader)).toHaveLength(before)
    await expect(squads.finish(leader, 'Too early')).rejects.toMatchObject({ reason: 'squad-message-waiting' })
    daemon.emit(chats.get(leader).sessionId!, { type: 'result', subtype: 'success', is_error: false, result: 'done', terminal_reason: 'completed', duration_ms: 5 })
    await waitFor(() => said(leader).length > before)
    expect(said(leader).at(-1)).toContain('Mind the dark theme')
    await handBack(call, 'With the theme', 1)
    expect(store.get(call.id).result).toContain('With the theme')
  })
  it('goes on no wider than the caller is now, and not for a caller that may not call the team', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    await handBack(call, 'First delivery', 1)
    calls.list(parentId, true)
    const stranger = await chats.create('claude', [repo], false, { permissionMode: 'auto' })
    await expect(calls.message(stranger.id, call.id, 'Mine now')).rejects.toMatchObject({ reason: 'squad-call-forbidden' })
    exhausted = true
    await expect(calls.message(parentId, call.id, 'Go on')).rejects.toMatchObject({ reason: 'agent-quota-exhausted' })
    exhausted = false
    await chats.setOption(parentId, 'permissionMode', 'plan')
    await expect(calls.message(parentId, call.id, 'Go on')).rejects.toMatchObject({ reason: 'squad-call-forbidden' })
    expect(store.get(call.id).state).toBe('review')
    await chats.setOption(parentId, 'permissionMode', 'ask')
    await calls.message(parentId, call.id, 'Go on')
    expect(squads.runs(call.taskId)[0]).toMatchObject({ state: 'running', permissionMode: 'ask' })
    expect(store.get(call.id).permissionMode).toBe('ask')
  })
  it('refuses a follow-up on a team that was cancelled or has not started', async () => {
    chats.setCapacity({ maxConcurrentAgents: 1 }, () => calls.tick())
    const call = await dispatch()
    await expect(calls.message(parentId, call.id, 'More')).rejects.toMatchObject({ reason: 'squad-call-message-not-started' })
    await calls.cancel(parentId, call.id)
    await expect(calls.message(parentId, call.id, 'More')).rejects.toMatchObject({ reason: 'squad-call-message-cancelled' })
  })
  it('still reports cancellation when the user cancels a team task', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    await taskService.cancel(call.taskId, 'stop')
    await calls.reconcile()
    expect(calls.deliverySource().pending(parentId)).toMatchObject([{ body: { state: 'cancelled' } }])
  })
  it('keeps the team task alive when the source conversation is archived or deleted', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    await chats.setArchived(parentId, true)
    expect(taskService.get(call.taskId).status).toBe('running')
    await chats.delete(parentId)
    expect(taskService.get(call.taskId).status).toBe('running')
    expect(squads.runs(call.taskId)[0]?.state).toBe('running')
  })
  it('names the conversation that called a team, so what its saved agents note down is held as that conversation\'s would be', async () => {
    const reviewer = profiles.save({ name: 'Reviewer', agent: 'claude', capability: 'readOnly' })
    const led = await squads.create({ name: 'Led', leaderId: '33333333-3333-4333-8333-333333333333', members: [
      { id: '33333333-3333-4333-8333-333333333333', name: 'Lead reviewer', agent: 'claude', capability: 'readOnly', profileId: reviewer.id },
      { id: '44444444-4444-4444-8444-444444444444', name: 'Builder', agent: 'claude', capability: 'develop' }
    ] })
    const memoryStore = new AgentMemoryStore(db)
    const memories = new AgentMemoryService(memoryStore, { chats, profiles, taskFromOutside: () => false, squadRun: (id) => squads.runOf(id), teamCaller: (taskId) => calls.callerOf(taskId), changed: () => {} })
    try {
      const call = await calls.dispatch(parentId, led.id, 'Review the feature', 'review-1')
      await waitFor(() => store.get(call.id).state === 'running')
      const leader = squads.runs(call.taskId)[0]!.leaderConversationId!
      expect(calls.callerOf(call.taskId)).toBe(parentId)
      expect(calls.callerOf(randomUUID())).toBeNull()
      expect(await memories.of(leader)).toMatchObject({ profileId: reviewer.id })
      const status = async (text: string) => (await memories.remember(leader, { text })).memory.status
      expect(await status('调用者有人看着')).toBe('active')
      // A scheduled run called it: nobody watches the team either.
      chats.markUnattended(parentId, 'acceptEdits', 'acceptEdits')
      expect(await status('调用者无人值守')).toBe('pending')
      chats.attend(parentId)
      expect(await status('调用者又有人看着')).toBe('active')
      // The caller read a page, and wrote the team's instructions from it.
      memories.readOutside(parentId)
      expect(await status('调用者读过网页')).toBe('pending')
      // The caller deleted, the team works on, with nothing left to say what it was told.
      memories.forgetConversation(parentId)
      expect(await status('标记去掉后')).toBe('active')
      await chats.delete(parentId)
      expect(calls.callerOf(call.taskId)).toBe(parentId)
      expect(await status('调用者已删除')).toBe('pending')
    } finally { memoryStore.close() }
  })
  it('cancels the task while retaining its worktree and branch', async () => {
    const call = await dispatch()
    await waitFor(() => store.get(call.id).state === 'running')
    const workspace = taskService.get(call.taskId).repos[0]!.worktreePath!
    await calls.cancel(parentId, call.id)
    expect(taskService.get(call.taskId).status).toBe('abandoned')
    expect(readFileSync(path.join(workspace, 'feature.txt'), 'utf8')).toBe('current feature')
    expect(store.get(call.id).state).toBe('cancelled')
  })
})
