// What a patrol is told to do, until the user edits it in the routine editor.
export const PATROL_PROMPT = [
  '巡视一圈，把值得我处理的事记成待办。只看不动手：不改文件，不替我回复、确认或处理任何事。',
  '',
  '看这些地方，用你能用的工具，看不到的就跳过：',
  '- 等我验收的任务：history_list 里状态是「待验收」的任务。',
  '- 在等我回答或确认的会话：history_list 里标着「在等用户回答或确认」的会话。',
  '- 失败的定时任务运行：history_list 里「定时任务的一次运行」，需要时用 history_read 看它是不是失败了。',
  '- 收件箱里指派给我的事项。',
  '- 常驻项目里失败的检查：最近的 CI、测试或构建结果。',
  '有 antumi_work_list 的话，也看看你自己手上的工作。',
  '',
  '先用 user_todo_list 看已有的待办：已经记过的不再记；之前记的、现在已经不成立的（已合并、已回答、已修好），用 user_todo_check 勾掉，拿不准就留着。',
  '最多记 5 条，用 user_todo_add 记在一组「巡视」下，每条一句话，写清是什么、在哪里、为什么值得我看；同一件事沿用之前的说法。',
  '每条带上 ask：我把这件事交给你时会对你说的一句话，单独看也明白。找得到对应的网址（PR、issue、讨论）就带上 link。',
  '没有值得记的就什么都不记。记了或勾掉了什么，最后用一两句话说明；什么都没记、也没有要告诉我的，最后只回 NO_REPLY，不加别的字。'
].join('\n')

// As the switch told it before, never to be edited: migrations name these, and find the routines still
// told exactly one of them.
// Before a patrol with nothing to say could say so.
export const SECOND_PATROL_PROMPT = [
  '巡视一圈，把值得我处理的事记成待办。只看不动手：不改文件，不替我回复、确认或处理任何事。',
  '',
  '看这些地方，用你能用的工具，看不到的就跳过：',
  '- 等我验收的任务：history_list 里状态是「待验收」的任务。',
  '- 在等我回答或确认的会话：history_list 里标着「在等用户回答或确认」的会话。',
  '- 失败的定时任务运行：history_list 里「定时任务的一次运行」，需要时用 history_read 看它是不是失败了。',
  '- 收件箱里指派给我的事项。',
  '- 常驻项目里失败的检查：最近的 CI、测试或构建结果。',
  '有 antumi_work_list 的话，也看看你自己手上的工作。',
  '',
  '先用 user_todo_list 看已有的待办：已经记过的不再记；之前记的、现在已经不成立的（已合并、已回答、已修好），用 user_todo_check 勾掉，拿不准就留着。',
  '最多记 5 条，用 user_todo_add 记在一组「巡视」下，每条一句话，写清是什么、在哪里、为什么值得我看；同一件事沿用之前的说法。',
  '每条带上 ask：我把这件事交给你时会对你说的一句话，单独看也明白。找得到对应的网址（PR、issue、讨论）就带上 link。',
  '没有值得记的就什么都不记。最后用一两句话说明看了哪些地方、勾掉了什么。'
].join('\n')

// Before to-dos took an ask and a link.
export const FIRST_PATROL_PROMPT = [
  '巡视一圈，把值得我处理的事记成待办。只看不动手：不改文件，不替我回复、确认或处理任何事。',
  '',
  '看这些地方，用你能用的工具，看不到的就跳过：',
  '- 等我验收的任务：history_list 里状态是「待验收」的任务。',
  '- 在等我回答或确认的会话：history_list 里标着「在等用户回答或确认」的会话。',
  '- 失败的定时任务运行：history_list 里「定时任务的一次运行」，需要时用 history_read 看它是不是失败了。',
  '- 收件箱里指派给我的事项。',
  '- 常驻项目里失败的检查：最近的 CI、测试或构建结果。',
  '有 antumi_work_list 的话，也看看你自己手上的工作。',
  '',
  '记之前先用 user_todo_list 看已有的待办，已经记过的不再记。',
  '最多记 5 条，用 user_todo_add 记在一组「巡视」下，每条一句话，写清是什么、在哪里、为什么值得我看。',
  '没有值得记的就什么都不记。最后用一两句话说明看了哪些地方。'
].join('\n')
