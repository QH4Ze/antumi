import { useHostPreferences, type HostPreferences } from '../host-preferences'
import { useEachHost } from '../host-scope'
import { useLocale } from '../i18n'
import { useWindow } from '../window-store'
import { ErrorToast } from './ErrorToast'
import { EachHost, ItemScope } from './HostScopes'
import { OverviewView } from './OverviewView'
import { ProjectTrustDialog } from './ProjectTrustDialog'
import { TaskLaunchDialog } from './TaskLaunchDialog'

const projectNames = (state: HostPreferences) => state.projectNames

// The overview and nothing else, filling a window beside the main one, with the questions that what
// is started or answered here may ask.
export function OverviewOwnWindow() {
  useLocale((state) => state.language)
  // projectName reads them outside React, as t reads the language.
  useEachHost(useHostPreferences.of, projectNames)
  const error = useWindow((s) => s.error)
  const chatOpen = useWindow((s) => s.overviewChat !== null)
  const taskLaunchId = useWindow((s) => s.taskLaunchId)
  return (
    <div className="app overview-window">
      <main className="workspace"><OverviewView /></main>
      {taskLaunchId && <ItemScope id={taskLaunchId}><TaskLaunchDialog key={taskLaunchId} taskId={taskLaunchId} /></ItemScope>}
      <EachHost><ProjectTrustDialog /></EachHost>
      {error && !chatOpen && !taskLaunchId && <ErrorToast message={error} />}
    </div>
  )
}
