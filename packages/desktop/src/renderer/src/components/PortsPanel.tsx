import { t, tr } from '../i18n'
import { useAgentIdentity } from '../agent-identity'
import { useCallback, useEffect, useState } from 'react'
import type { Conversation, ListeningPort } from '@antumi/protocol'
import { useCore, useHostKey } from '../core-store'
import { setPortsMaximized, showTerminal, togglePortsPanel, useWindow } from '../window-store'
import { openPort, portGroups, portKey, stopPorts, stopTargets, usePorts } from '../port-state'
import { RowHostMark } from './HostMark'
import { ChatPicker } from './ChatPicker'
import { Popover } from './Popover'
import { ProfileAvatar } from './AgentAvatar'
import { AgentIcon, CloseIcon, GlobeIcon, MaximizeIcon, PortsIcon, PowerIcon, RestoreIcon, TerminalIcon } from './icons'
import './ports-panel.css'

function StopServices({ ports, single }: { ports: ListeningPort[]; single?: ListeningPort }) {
  const host = useHostKey()
  const [confirm, setConfirm] = useState(false)
  const close = useCallback(() => setConfirm(false), [])
  const connected = useCore((s) => s.connection === 'connected')
  const { stopping, loading } = usePorts()
  const targets = stopTargets(ports)
  const disabled = stopping || loading || !connected || !targets.length
  const label = single ? t('PortsPanel.stopServiceOnPort', { value1: single.port }) : t('PortsPanel.stopAll')
  return (
    <span className="menu-anchor">
      <button type="button" className={single ? 'tool-button port-stop' : 'button ghost small port-stop'}
        aria-label={label} aria-haspopup="dialog" aria-expanded={confirm} disabled={disabled}
        data-tooltip={single && !single.canStop ? t('PortsPanel.thisIsAnAgentProcessAndCannotBe') : single ? label : undefined}
        onClick={() => setConfirm(!confirm)}>
        <PowerIcon />{!single && (stopping ? t('ConversationChat.stopping') : label)}
      </button>
      {confirm && !disabled && (
        <Popover label={label} onClose={close} align="end" side={single ? 'above' : 'below'}>
          <div className="port-confirm">
            <strong>{single
              ? tr('PortsPanel.stop', { value1: single.label ?? t('PortsPanel.service'), value2: single.port })
              : t('PortsPanel.confirmAll', { count: targets.length })}</strong>
            {(!single || ports.length > 1) && <span className="port-confirm-list">{[...new Set(ports.map(p => p.port))].join(' · ')}</span>}
            <span className="muted">{t('PortsPanel.theTerminalTabWillBeKept')}</span>
            <div>
              <button type="button" className="button ghost small" onClick={close}>{t('ChatCommandSettings.cancel')}</button>
              <button type="button" className="button danger small" onClick={() => { close(); void stopPorts(host, ports) }}>
                {single ? t('PortsPanel.stopService') : label}
              </button>
            </div>
          </div>
        </Popover>
      )}
    </span>
  )
}

function PortRow({ port, siblings }: { port: ListeningPort; siblings: ListeningPort[] }) {
  const host = useHostKey()
  const busy = usePorts(s => s.stopping)
  const browserSupported = useCore((s) => s.rpc?.features.includes('browser') ?? false)
  const connected = useCore((s) => s.connection === 'connected')
  const processName = port.command.split(/[\\/]/).at(-1) ?? port.command
  const terminalExists = useCore((s) => s.terminals.some((each) => each.id === port.terminalId))
  return (
    <div className="port-row">
      <div className="port-details">
        <div className="port-row-title">
          <span className="port-number"><span className="port-listening-dot" role="img" aria-label={t('PortsPanel.listening')} />{port.port}</span>
          <span className="port-name" data-tooltip={port.command}>{port.label ?? processName}</span>
        </div>
        <div className="port-process">{port.address} · PID {port.pid}{port.label && port.label !== processName && ` · ${processName}`}</div>
      </div>
      <div className="port-actions">
        {browserSupported && <button type="button" className="link-button" disabled={busy || !connected} onClick={() => void openPort(host, port)}>{tr('PortsPanel.openPage', { value1: <GlobeIcon /> })}</button>}
        {port.terminalId && <button type="button" className="link-button" disabled={busy || !terminalExists} onClick={() => port.terminalId && showTerminal(port.terminalId)}>{tr('PortsPanel.terminal', { value1: <TerminalIcon /> })}</button>}
        <StopServices key={JSON.stringify(siblings.map(portKey))} ports={siblings} single={port} />
      </div>
    </div>
  )
}

export function PortsPanel() {
  const host = useHostKey()
  const { list, loading } = usePorts()
  const tasks = useCore((s) => s.tasks)
  const conversations = useCore((s) => s.conversations)
  const terminals = useCore((s) => s.terminals)
  const section = useWindow((s) => s.section)
  const selectedTask = useWindow((s) => s.selectedId)
  const selectedConversation = useWindow((s) => s.selectedConversationId)
  const maximized = useWindow((s) => s.portsMaximized)
  const [scope, setScope] = useState('all')
  const current = section === 'tasks' ? selectedTask : selectedConversation
  useEffect(() => { if (!current) setScope('all') }, [current])
  const ports = list.ports.filter((port) => scope === 'all' || (section === 'tasks' ? port.taskId === selectedTask : port.conversationId === selectedConversation))
  const eligible = ports.filter(p => p.canStop)
  const byProcess = new Map<number, ListeningPort[]>()
  for (const port of eligible) {
    const same = byProcess.get(port.pid) ?? []
    same.push(port)
    byProcess.set(port.pid, same)
  }
  const groups = portGroups(ports, tasks, conversations, terminals)
  return (
    <aside className="side-panel ports-panel" aria-label={t('PortsPanel.ports')} data-maximized={maximized || undefined}>
      <header className="terminal-panel-header ports-panel-header"><h2 className="port-panel-title">{tr('PortsPanel.port', { value1: <PortsIcon />, value2: <span className="count">{list.ports.length}</span> })}<RowHostMark /></h2><button type="button" className="tool-button" aria-label={maximized ? t('BrowserSidePanel.restore') : t('BrowserSidePanel.maximize')} data-tooltip={maximized ? t('BrowserSidePanel.restore') : t('BrowserSidePanel.maximize')} onClick={() => setPortsMaximized(!maximized)}>{maximized ? <RestoreIcon /> : <MaximizeIcon />}</button><button type="button" className="tool-button" aria-label={t('PortsPanel.hidePorts')} data-tooltip={t('PortsPanel.hidePorts')} onClick={togglePortsPanel}><CloseIcon /></button></header>
      <div className="ports-toolbar">
        <ChatPicker label={t('PortsPanel.portScope')} placement="below" value={scope} placeholder={t('PortsPanel.allTasksAndConversations')} onChange={setScope} options={[{ value: 'all', label: t('PortsPanel.allTasksAndConversations') }, { value: 'current', label: section === 'tasks' ? t('PortsPanel.currentTask') : t('PortsPanel.currentConversation'), disabled: !current }]} />
        {!list.problem && ports.length > 0 && <StopServices key={JSON.stringify([host, scope, eligible.map(portKey)])} ports={eligible} />}
      </div>
      <div className="ports-panel-body">
        {list.problem ? <p className="port-problem" role="alert">{list.problem}</p> : groups.length === 0 ? (
          <p className="inspector-empty muted">{loading ? t('PortsPanel.findingListeningPorts') : t('PortsPanel.noListeningPortsFoundStartADevelopmentService')}</p>
        ) : groups.map((group) => (
          <section key={group.id} className="port-group">
            <div className="port-group-title">
              <span>{group.title}</span>
              {group.conversation && <PortOwner conversation={group.conversation} />}
            </div>
            {group.ports.map((port) => <PortRow key={host + portKey(port)} port={port} siblings={port.canStop ? byProcess.get(port.pid) ?? [] : []} />)}
          </section>
        ))}
      </div>
      <footer className="ports-panel-footer">
        <span>{tr('PortsPanel.listeningPortsGroups', { value1: ports.length, value2: groups.length })}</span>
        <span>{loading ? t('PortsPanel.discovering') : t('PortsPanel.updatesEvery2Seconds')}</span>
      </footer>
    </aside>
  )
}

function PortOwner({ conversation }: { conversation: Conversation }) {
  const { label, icon } = useAgentIdentity(conversation)
  return <span className="port-owner">
    {conversation.profile ? <ProfileAvatar profile={conversation.profile} /> : <AgentIcon agent={conversation.agent} icon={icon} />}
    {conversation.profile?.name ?? label}
  </span>
}
