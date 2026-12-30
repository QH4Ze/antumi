import { describe, expect, it } from 'vitest'
import {
  agentCloudEnvironment,
  agentSupportsEnvironment,
  canAddConversationProject,
  canForkConversation,
  canHaveHelper,
  checkMoveConversationProject,
  CORE_FEATURES,
  ExecutionEnvironment,
  executionEnvironmentKind,
  isLocalEnvironment,
  MOBILE_METHODS,
  validCloudEnvironmentId,
  type Conversation
} from './index'
import { remoteCommandInDir } from './node/ssh-command'

const BASE_CONVERSATION: Conversation = {
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Test',
  titleLocked: false,
  agent: 'claude',
  workspacePath: '/tmp/workspace',
  projectPaths: [],
  managedWorkspace: true,
  sessionId: null,
  createdAt: 1,
  updatedAt: 1
}

describe('ExecutionEnvironment protocol & guards', () => {
  it('exposes feature flag and keeps environments.* off mobile', () => {
    expect(CORE_FEATURES).toContain('execution-environment')
    for (const method of [
      'environments.sshHosts',
      'environments.saveSshHost',
      'environments.removeSshHost',
      'environments.testSshHost',
      'environments.listSshDir',
      'environments.cloudEnvironments',
      'environments.saveCloudEnvironment',
      'environments.removeCloudEnvironment'
    ]) {
      expect(Object.hasOwn(MOBILE_METHODS, method), method).toBe(false)
    }
  })

  it('declares cloud and ssh capabilities for claude, codex, and antigravity', () => {
    for (const agent of ['claude', 'codex', 'antigravity'] as const) {
      expect(agentSupportsEnvironment(agent, 'local')).toBe(true)
      expect(agentSupportsEnvironment(agent, 'cloud')).toBe(true)
      expect(agentSupportsEnvironment(agent, 'ssh')).toBe(true)
      expect(agentCloudEnvironment(agent)).not.toBeNull()
    }
    expect(agentCloudEnvironment('antigravity')?.targetKind).toBe('project')
    expect(agentCloudEnvironment('antigravity')?.permissionModes).toContain('auto')
    expect(agentCloudEnvironment('codex')?.permissionModes).toEqual([])
    expect(agentSupportsEnvironment('doubao', 'cloud')).toBe(false)
    expect(agentSupportsEnvironment('doubao', 'ssh')).toBe(false)
  })

  it('parses environments and evaluates helpers accurately', () => {
    const cloud = ExecutionEnvironment.parse({ kind: 'cloud', environmentId: 'env_123', environmentLabel: 'Prod' })
    const ssh = ExecutionEnvironment.parse({ kind: 'ssh', host: 'dev@box', remotePath: '~/repo' })
    expect(executionEnvironmentKind(undefined)).toBe('local')
    expect(executionEnvironmentKind(cloud)).toBe('cloud')
    expect(executionEnvironmentKind(ssh)).toBe('ssh')
    expect(isLocalEnvironment(null)).toBe(true)
    expect(isLocalEnvironment({ kind: 'local' })).toBe(true)
    expect(isLocalEnvironment(cloud)).toBe(false)
    expect(isLocalEnvironment(ssh)).toBe(false)
    expect(validCloudEnvironmentId('env_123')).toBe(true)
    expect(validCloudEnvironmentId('--inject')).toBe(false)
    expect(validCloudEnvironmentId('bad\nid')).toBe(false)
    expect(ExecutionEnvironment.safeParse({ kind: 'cloud', environmentId: '--flag' }).success).toBe(false)
  })

  it('blocks local-only conversation operations on non-local environments', () => {
    expect(canAddConversationProject(BASE_CONVERSATION)).toBe(true)
    expect(canHaveHelper(BASE_CONVERSATION)).toBe(true)
    expect(canForkConversation(BASE_CONVERSATION)).toBe(true)
    expect(checkMoveConversationProject(BASE_CONVERSATION)).toBeNull()

    const sshConv: Conversation = { ...BASE_CONVERSATION, executionEnvironment: { kind: 'ssh', host: 'dev@box', remotePath: '/srv/app' } }
    expect(canAddConversationProject(sshConv)).toBe(false)
    expect(canHaveHelper(sshConv)).toBe(false)
    expect(canForkConversation(sshConv)).toBe(false)
    expect(checkMoveConversationProject(sshConv)).toBe('non-local-environment')

    const cloudConv: Conversation = { ...BASE_CONVERSATION, executionEnvironment: { kind: 'cloud', environmentId: null } }
    expect(canAddConversationProject(cloudConv)).toBe(false)
    expect(canHaveHelper(cloudConv)).toBe(false)
    expect(canForkConversation(cloudConv)).toBe(false)
    expect(checkMoveConversationProject(cloudConv)).toBe('non-local-environment')
  })

  it('encodes remoteCommandInDir safely for ~, leading-dash, and absolute paths', () => {
    const homeCmd = remoteCommandInDir('~/my project', ['codex', 'app-server'])
    const decodedHome = Buffer.from(/echo ([A-Za-z0-9+/=]+)/.exec(homeCmd)![1]!, 'base64').toString('utf8')
    expect(decodedHome).toContain('cd -- "$HOME/"\'my project\' || exit 1')
    expect(decodedHome).toContain("exec 'codex' 'app-server'")

    const dashCmd = remoteCommandInDir('-work', ['claude', '-p'])
    const decodedDash = Buffer.from(/echo ([A-Za-z0-9+/=]+)/.exec(dashCmd)![1]!, 'base64').toString('utf8')
    expect(decodedDash).toContain("cd -- '-work' || exit 1")

    const absCmd = remoteCommandInDir('/srv/work', ['claude', '-p'])
    const decodedAbs = Buffer.from(/echo ([A-Za-z0-9+/=]+)/.exec(absCmd)![1]!, 'base64').toString('utf8')
    expect(decodedAbs).toContain("cd -- '/srv/work' || exit 1")
    expect(decodedAbs).toContain("exec 'claude' '-p'")
  })
})
