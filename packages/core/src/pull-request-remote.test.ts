import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PullRequestRepo } from '@antumi/protocol'
import { CnbClient } from './cnb-client'
import { parseGitHubRemote } from './github-remote'
import { GitLabClient } from './gitlab-client'
import { parseRemoteLocation, pullRequestRemote, type PullRequestRemotes, type RemoteLocation } from './pull-request-remote'

describe('parseRemoteLocation', () => {
  it('reads ssh, ssh:// and http(s) forms, ports and nested groups', () => {
    expect(parseRemoteLocation('git@gitlab.com:group/sub/project.git')).toEqual({ host: 'gitlab.com', port: null, scheme: 'ssh', path: ['group', 'sub', 'project'] })
    expect(parseRemoteLocation('ssh://git@gitlab.example.com:2222/group/project.git')).toEqual({ host: 'gitlab.example.com', port: 2222, scheme: 'ssh', path: ['group', 'project'] })
    expect(parseRemoteLocation('https://oauth2:token@Git.Example.com:8443/gitlab/group/sub/project.git/')).toEqual({ host: 'git.example.com', port: 8443, scheme: 'https', path: ['gitlab', 'group', 'sub', 'project'] })
    expect(parseRemoteLocation('http://git.lan/group/project')).toEqual({ host: 'git.lan', port: null, scheme: 'http', path: ['group', 'project'] })
  })

  it('refuses what names no project', () => {
    for (const url of ['https://gitlab.com/group', 'git@gitlab.com:group/..', 'git@gitlab.com:-bad/x', '/Users/me/repo', 'file:///tmp/repo.git', 'https://h:99999/a/b', '']) {
      expect(parseRemoteLocation(url), url).toBeNull()
    }
  })
})

describe('the repository schema', () => {
  // A link the schema refuses fails the whole list it is read or sent in.
  it('takes every repository a remote can name', async () => {
    const none = { credentialsFor: () => [], instanceSettings: () => null }
    const hosts = { gitlab: new GitLabClient(none, { glab: async () => null }), cnb: new CnbClient(none) }
    for (const name of ['app', '.github', '...', '..app', '_app', 'a--b', 'app.', '-app', '0']) {
      const github = parseGitHubRemote(`https://github.com/flyhero/${name}`)
      if (!github) throw new Error(`not read: ${name}`)
      expect(PullRequestRepo.safeParse(github).success, name).toBe(true)
      for (const [host, client] of [['gitlab.com', hosts.gitlab], ['cnb.cool', hosts.cnb]] as const) {
        const location = parseRemoteLocation(`https://${host}/_team/.sub/${name}`)
        if (!location) { expect(name).toBe('-app'); continue }
        expect(PullRequestRepo.safeParse(await client.repoFor(location)).success, `${host} ${name}`).toBe(true)
      }
    }
  })
})

describe('pullRequestRemote', () => {
  const repoWith = (url: string) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-remote-'))
    execFileSync('git', ['init', '-q', dir])
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', url])
    return dir
  }
  const gitlab = (answer: (location: RemoteLocation) => PullRequestRepo | null) => {
    const repoFor = vi.fn(async (location: RemoteLocation) => answer(location))
    const remotes: PullRequestRemotes = { repoFor }
    return { remotes, repoFor }
  }

  it('reads GitHub as before, alias and all, without asking GitLab', async () => {
    const dir = repoWith('git@github-personal:flyhero/antumi.git')
    const { remotes, repoFor } = gitlab(() => null)
    try {
      expect(await pullRequestRemote(dir, remotes, 'origin', async (alias) => (alias === 'github-personal' ? 'github.com' : null))).toEqual({ host: 'github', owner: 'flyhero', name: 'antumi' })
      expect(repoFor).not.toHaveBeenCalled()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('hands GitLab the host an ssh alias resolves to, with the nested path', async () => {
    const dir = repoWith('git@work-gitlab:team/sub/app.git')
    const { remotes, repoFor } = gitlab((location) => (location.host === 'git.example.com' ? { host: 'gitlab', owner: 'team/sub', name: 'app', origin: 'https://git.example.com' } : null))
    try {
      expect(await pullRequestRemote(dir, remotes, 'origin', async () => 'git.example.com')).toEqual({ host: 'gitlab', owner: 'team/sub', name: 'app', origin: 'https://git.example.com' })
      expect(repoFor).toHaveBeenCalledWith({ host: 'git.example.com', port: null, scheme: 'ssh', path: ['team', 'sub', 'app'] })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('recognizes public CNB over SSH without resolving an alias', async () => {
    const dir = repoWith('git@cnb.cool:team/sub/app.git')
    try {
      const remotes = { repoFor: async () => ({ host: 'cnb', owner: 'team/sub', name: 'app' } as const) }
      expect(await pullRequestRemote(dir, remotes, 'origin', async () => { throw new Error('asked ssh') })).toEqual({ host: 'cnb', owner: 'team/sub', name: 'app' })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('never asks ssh about gitlab.com or an https host, and an unknown host is none', async () => {
    const dir = repoWith('https://code.other.com/o/r.git')
    const noSsh = async () => { throw new Error('asked') }
    try {
      expect(await pullRequestRemote(dir, gitlab(() => null).remotes, 'origin', noSsh)).toBeNull()
      expect(await pullRequestRemote(dir, null, 'origin', noSsh)).toBeNull()
      execFileSync('git', ['-C', dir, 'remote', 'set-url', 'origin', 'git@gitlab.com:group/sub/project.git'])
      expect(await pullRequestRemote(dir, gitlab((location) => ({ host: 'gitlab', owner: location.path.slice(0, -1).join('/'), name: location.path.at(-1) ?? '' })).remotes, 'origin', noSsh)).toEqual({ host: 'gitlab', owner: 'group/sub', name: 'project' })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
