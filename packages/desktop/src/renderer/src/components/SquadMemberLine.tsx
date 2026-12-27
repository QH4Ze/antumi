import { squadWorkActive, type SquadRun } from '@antumi/protocol'
import { useCore } from '../core-store'
import { t } from '../i18n'
import { memberProgress, type MemberProgress } from '../squad-progress'
import { useNow } from '../usage-format'
import { ProfileAvatar } from './AgentAvatar'
import { AgentIcon, ArrowLeftIcon } from './icons'
import { StateMark } from './SquadWorkPanel'

// Whose chat is open and how its work there stands: the member's own state while it works in this
// chat, else how the last work done in it ended.
function Member({ run, conversationId, progress }: { run: SquadRun; conversationId: string; progress: MemberProgress }) {
  const now = useNow(1000)
  const { member, leader } = progress
  const work = run.works.findLast((each) => each.conversationId === conversationId)
  const here = leader || (progress.conversationId === conversationId && run.works.some((each) => each.conversationId === conversationId && squadWorkActive(each)))
  const state = here ? progress.state : work?.state
  return (
    <>
      <span className="squad-member-who">
        {member.profileId ? <ProfileAvatar profile={{ id: member.profileId, agent: member.agent }} /> : <AgentIcon agent={member.agent} />}
        <strong>{member.name}</strong>
        {leader && <span className="muted">{t('SquadWorkPanel.leader')}</span>}
      </span>
      {state && <StateMark state={state} since={here && (state === 'running' || state === 'starting') ? progress.since : null} now={now} />}
      {member.role && member.role !== member.name && <span className="squad-member-duty" title={member.role}>{member.role}</span>}
    </>
  )
}

// A task header's second line while a member's chat is open: the way back, then who this is.
export function SquadMemberLine({ runs, conversationId, onBack }: { runs: readonly SquadRun[]; conversationId: string; onBack: () => void }) {
  const conversations = useCore((state) => state.conversations)
  const run = runs.find((each) => each.leaderConversationId === conversationId || each.works.some((work) => work.conversationId === conversationId))
  const memberId = run?.leaderConversationId === conversationId ? run.squad.leaderId : run?.works.findLast((work) => work.conversationId === conversationId)?.memberId
  const progress = run && memberProgress(run, conversations).find((each) => each.member.id === memberId)
  return (
    <>
      <button type="button" className="squad-member-back" onClick={onBack}><ArrowLeftIcon />{t('TaskChat.backToLeader')}</button>
      {run && progress
        ? <Member run={run} conversationId={conversationId} progress={progress} />
        : <span className="squad-member-duty">{conversations[conversationId]?.title ?? t('TaskChat.loadingMemberConversation')}</span>}
    </>
  )
}
