import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SshHost } from '@antumi/protocol/node'
import { ExecutionEnvironmentService } from './environment-service'
import { readSshConfigHosts } from './ssh-config-reader'

function fakeSshHost(handler: (args: string[]) => { code: number; stdout?: string; stderr?: string }): SshHost {
  return {
    platform: 'linux',
    env: {},
    isFile: (file) => file === '/usr/bin/ssh',
    controlDir: null,
    spawn: (_file, args) => {
      const child = new EventEmitter() as ChildProcess
      const stdout = new PassThrough()
      const stderr = new PassThrough()
      const stdin = new PassThrough()
      Object.assign(child, { stdout, stderr, stdin, kill: () => true })
      queueMicrotask(() => {
        const res = handler(args)
        if (res.stdout) stdout.write(res.stdout)
        if (res.stderr) stderr.write(res.stderr)
        stdout.end()
        stderr.end()
        child.emit('exit', res.code)
      })
      return child
    }
  }
}

describe('readSshConfigHosts & ExecutionEnvironmentService', () => {
  let tmp: string

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'antumi-env-test-'))
  })

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true })
  })

  it('parses ~/.ssh/config aliases, skips wildcards, and follows wildcard Include', async () => {
    const confDir = path.join(tmp, 'config.d')
    await mkdir(confDir, { recursive: true })
    await writeFile(path.join(confDir, 'a.conf'), 'Host gpu-box\n  HostName 10.0.0.9\n  User ml\n  Port 2222\n')
    const main = path.join(tmp, 'config')
    await writeFile(main, [
      'Include config.d/*.conf',
      'Host *',
      '  ServerAliveInterval 30',
      'Host prod-api staging-api !bad-host',
      '  HostName api.example.com',
      '  User deploy'
    ].join('\n'))

    const hosts = await readSshConfigHosts(main)
    expect(hosts).toEqual([
      { host: 'gpu-box', source: 'ssh-config', hostname: '10.0.0.9', user: 'ml', port: 2222 },
      { host: 'prod-api', source: 'ssh-config', hostname: 'api.example.com', user: 'deploy' },
      { host: 'staging-api', source: 'ssh-config', hostname: 'api.example.com', user: 'deploy' }
    ])
  })

  it('merges saved SSH hosts and config hosts, tests host, lists remote dir, and manages cloud envs', async () => {
    const configPath = path.join(tmp, 'ssh_config')
    await writeFile(configPath, 'Host dev-box\n  HostName 192.168.1.50\n  User dev\n')

    const sshHost = fakeSshHost((args) => {
      const cmd = args.at(-1) ?? ''
      const decoded = Buffer.from(/echo ([A-Za-z0-9+/=]+)/.exec(cmd)?.[1] ?? '', 'base64').toString('utf8')
      if (decoded.includes('antumi-test')) {
        return { code: 0, stdout: 'HOME\t/home/dev\nAGENT\t1\n' }
      }
      if (decoded.includes('antumi-ls')) {
        return { code: 0, stdout: 'PATH\t/home/dev/code\nENTRY\tdirectory\t0\tapp\nENTRY\tfile\t0\tREADME.md\n' }
      }
      return { code: 1, stderr: 'unexpected' }
    })

    const svc = new ExecutionEnvironmentService({
      sshHostsFile: path.join(tmp, 'ssh-hosts.json'),
      cloudEnvironmentsFile: path.join(tmp, 'cloud-envs.json'),
      sshConfigPath: configPath,
      sshHost
    })

    await svc.saveSshHost({ host: 'dev-box', label: 'Dev Machine', defaultPath: '/home/dev/code' })
    const listed = await svc.sshHosts()
    expect(listed.sshAvailable).toBe(true)
    expect(listed.hosts).toEqual([
      { host: 'dev-box', label: 'Dev Machine', defaultPath: '/home/dev/code', source: 'saved', hostname: '192.168.1.50', user: 'dev' }
    ])

    const tested = await svc.testSshHost('dev-box', 'codex')
    expect(tested).toEqual({ ok: true, home: '/home/dev', agentFound: true })

    const dir = await svc.listSshDir('dev-box', '~/code')
    expect(dir.path).toBe('/home/dev/code')
    expect(dir.entries.map((e) => `${e.kind}:${e.name}`)).toEqual(['directory:app', 'file:README.md'])

    const initialCloud = await svc.cloudEnvironments('antigravity')
    expect(initialCloud.items).toHaveLength(1)
    expect(initialCloud.items[0]?.id).toBeNull()

    await svc.saveCloudEnvironment({ agent: 'antigravity', id: 'proj-alpha', label: 'Alpha Project' })
    await expect(svc.saveCloudEnvironment({ agent: 'antigravity', id: '--bad-flag' })).rejects.toThrow()
    const updatedCloud = await svc.cloudEnvironments('antigravity')
    expect(updatedCloud.items.map((i) => i.id)).toEqual([null, 'proj-alpha'])

    expect((await svc.removeCloudEnvironment('antigravity', 'proj-alpha')).removed).toBe(true)
    expect((await svc.removeSshHost('dev-box')).removed).toBe(true)
  })
})
