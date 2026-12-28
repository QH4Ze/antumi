export type IpcSenderEvent<Sender = unknown, Frame = unknown> = {
  sender: Sender & { mainFrame: Frame }
  senderFrame: Frame | null
}

export type IpcSenderGuards<Sender> = {
  isMainFrame: <Frame>(event: IpcSenderEvent<Sender, Frame>) => boolean
  isMainWindow: <Frame>(event: IpcSenderEvent<Sender, Frame>) => boolean
  isAppWindow: <Frame>(event: IpcSenderEvent<Sender, Frame>) => boolean
}

// Main-process IPC authorization by window role and frame: rejects subframes, request-popup,
// desktop-pet, and unknown WebContents from invoking privileged main/panel handlers.
export function createIpcSenderGuards<Sender>(roles: {
  isMain: (sender: Sender) => boolean
  isPanel: (sender: Sender) => boolean
}): IpcSenderGuards<Sender> {
  const isMainFrame = <Frame>(event: IpcSenderEvent<Sender, Frame>): boolean =>
    event.senderFrame !== null && event.senderFrame === event.sender.mainFrame
  return {
    isMainFrame,
    isMainWindow: (event) => isMainFrame(event) && roles.isMain(event.sender),
    isAppWindow: (event) => isMainFrame(event) && (roles.isMain(event.sender) || roles.isPanel(event.sender))
  }
}
