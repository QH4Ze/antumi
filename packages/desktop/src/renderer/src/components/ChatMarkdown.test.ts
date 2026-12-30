import { createElement } from 'react'
import Markdown from 'react-markdown'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRpcClient, Task, type RpcConnection } from '@antumi/protocol'
import { ChatFilesContext } from './ChatContextMenu'
import { ChatMarkdown, ChatRoots, streamingRehypePlugins } from './ChatMarkdown'
import { ChatRunScope } from './ChatCodeRun'
import { ChatBoxDiagram } from './ChatBoxDiagram'
import { parseSvgDimensions } from './ChatDiagram'
import { TaskPlanCard } from './TaskPlanCard'
import { FileMarkdown } from './FileMarkdown'
import { usePreferences } from '../preferences'
import { MARKDOWN_THEMES } from '../markdown-themes'
import { MarkdownThemePack } from '../markdown-theme-packs'
import { testCore, renderToStaticMarkup } from '../test-host'
import { HostScope } from '../host-scope'
import { previewOrigin } from '../../../shared/file-preview'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})

// Read the live fixture rather than Zustand's server-rendering initial snapshot.
vi.mock('../preferences', async (load) => {
  const actual = await load<typeof import('../preferences')>()
  const useLivePreferences = <T>(select: (state: ReturnType<typeof actual.usePreferences.getState>) => T) => select(actual.usePreferences.getState())
  return { ...actual, usePreferences: Object.assign(useLivePreferences, actual.usePreferences) }
})
vi.mock('../core-store', async (load) => {
  const actual = await load<typeof import('../core-store')>()
  const { coreOf } = await import('../hosts')
  return { ...actual, useCore: <T>(select: (state: import('../core-store').CoreState) => T) => select(coreOf('local').getState()) }
})

const originalPreferences = usePreferences.getState()
afterEach(() => usePreferences.setState(originalPreferences))

const render = (text: string) => renderToStaticMarkup(createElement(ChatMarkdown, { text, highlight: false }))
const url = 'https://example.com/design'

it('shows a picture on a server, which no file manager here can', () => {
  const { antumi } = window
  Object.assign(window, { antumi: {} })
  try {
    const html = renderToStaticMarkup(createElement(HostScope, { host: 'ssh:box' }, createElement(ChatRoots.Provider, { value: ['/code/app'] }, createElement(ChatMarkdown, { text: '![](shots/a.png)', highlight: false }))))
    expect(html).toContain(`src="${previewOrigin('ssh:box')}/code/app/shots/a.png"`)
  } finally {
    Object.assign(window, { antumi })
  }
})

describe('HTML and math in replies', () => {
  it('renders line breaks in table cells and basic HTML in prose', () => {
    const text = '| Steps |\n| --- |\n| First<br>Second<br/>Third |\n\nH<sub>2</sub>O, e<sup>2</sup>, <kbd>Enter</kbd>.\n\n<details><summary>More</summary>Extra text</details>'
    const html = render(text)
    expect(html).toContain('<td>First<br/>Second<br/>Third</td>')
    expect(html).toContain('H<sub>2</sub>O, e<sup>2</sup>, <kbd>Enter</kbd>')
    expect(html).toContain('<details><summary>More</summary>Extra text</details>')
  })

  it('keeps other tags, generics and code as text beside supported HTML', () => {
    const html = render('Vec<T> and a < b<br>Continue.\n\n`<br>`\n\n<iframe title="Example"></iframe>')
    expect(html).toContain('Vec&lt;T&gt; and a &lt; b<br/>Continue.')
    expect(html).toContain('<code>&lt;br&gt;</code>')
    expect(html).not.toContain('<iframe')
  })

  it('renders inline and display math beside prices and code', () => {
    const text = 'It costs $100 or $200. Let $K$ be a constant.\n\n$$E = mc^2$$\n\n$$\n\\frac{1}{2}\n$$\n\n`$K$`'
    const html = render(text)
    expect(html).toContain('It costs $100 or $200. Let <span class="katex">')
    expect(html.match(/display="block"/g)).toHaveLength(2)
    expect(html).toContain('<code>$K$</code>')
    expect(render('价格是 $100 或 $200，设$x_1$和$x_2$。')).toContain('价格是 $100 或 $200，设<span class="katex">')
  })

  it('keeps links and prose after an unclosed display formula', () => {
    const html = render('Before\n$$\ntext\n\n[Read the docs](https://example.com/docs)')
    expect(html).toContain('$$<br/>')
    expect(html).toContain('href="https://example.com/docs"')
    expect(html).not.toContain('<math')
  })

  it('keeps math code fences and overlong formulas readable as text', () => {
    const source = 'x'.repeat(4097)
    const html = render('```math\nx^2\n```\n\n$' + source + '$')
    expect(html).toContain('<code class="language-math">x^2')
    expect(html).toContain(source)
    expect(html).not.toContain('<math')
  })

  it('leaves escaped closing dollars and attributes on unsupported HTML literal', () => {
    const html = render('A calculation: $x\\$y$.\n\n<br title="a &amp; b">')
    expect(html).toContain('A calculation: $x$y$.')
    expect(html).toContain('&lt;br title=&quot;a &amp;amp; b&quot;&gt;')
    expect(html).not.toContain('<math')
  })
})

describe('inline visualization replies', () => {
  const text = '\uE200visualize\uE202{"path":"/work/status-preview.html"}\uE201'
  it('leaves the marker as text outside an opted-in assistant reply', () => {
    expect(render(text)).toContain('visualize')
    expect(render(text)).not.toContain('chat-visualization')
  })
  it('renders opted-in references as independent blocks while code examples stay code', () => {
    const html = renderToStaticMarkup(createElement(ChatMarkdown, { text: `Before\n\n${text}\n\nAfter\n\n\`\`\`text\n${text}\n\`\`\``, visualization: { conversationId: 'chat', stageId: 'stage' } }))
    expect(html).toContain('chat-visualization')
    expect(html).toContain('<p>Before</p>')
    expect(html).toContain('<p>After</p>')
    expect(html).toContain('code__pre')
    expect(html.match(/visualize/g)?.length).toBe(1)
  })
})

describe('code wrapping', () => {
  it('gives every code block its own toggle beside Copy, off to begin with', () => {
    const html = render('Inline `sample`.\n\n```js\nconst a = 1\n```\n\n```\nplain\n```\n\n>   ~~~\n>   quoted\n>   ~~~')
    expect(html.match(/<button type="button" class="chat-code-wrap" aria-pressed="false">[^<]+<\/button><button type="button" class="copy-button"/g)).toHaveLength(3)
    expect(html.match(/data-wrap="false"/g)).toHaveLength(3)
    expect(html).toContain('<code>sample</code>')
  })

  it('keeps Run and its menu before Wrap and Copy for a runnable shell block', () => {
    const html = renderToStaticMarkup(createElement(ChatRunScope.Provider, { value: { key: 'chat', cwd: '/work' } },
      createElement(ChatMarkdown, { text: '```bash\nprintf sample\n```', runnable: true })))
    expect(html).toMatch(/class="chat-code-run-button".*class="chat-code-run-more".*class="chat-code-wrap".*class="copy-button"/)
  })
})

describe('Markdown themes in conversations and plans', () => {
  it.each(MARKDOWN_THEMES)('applies %s to chat replies while keeping GFM, code actions and safe links', (theme) => {
    usePreferences.setState({ markdownTheme: theme })
    const html = renderToStaticMarkup(createElement(ChatMarkdown, { text: '# Heading\n\n- [x] Read\n\n```js\nconst ready = true\n```\n\n[Design](https://example.com)\n\n<script>alert(1)</script>' }))
    expect(html).toContain(`data-md-theme="${theme}"`)
    expect(html).not.toContain('file-markdown')
    expect(html).toContain('<h1>Heading</h1>')
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('hljs-keyword')
    expect(html).toContain('chat-code-actions')
    expect(html).toContain('class="code__pre"')
    expect(html).toContain('target="_blank" rel="noreferrer"')
    expect(html).not.toContain('<script')
  })

  it('shares reading settings across replies, plans and files instead of using legacy theme typography', () => {
    const pack = MarkdownThemePack.parse({ format: 'antumi-markdown-theme', version: 1, id: '5dde10ce-045e-42d5-b2d7-3510edf38fc1', name: 'Shared', base: 'neon', fontSize: 16, css: 'h2 { border-left: 3px solid var(--md-primary-color); }' })
    usePreferences.setState({ markdownTheme: `user:${pack.id}`, markdownThemePacks: [pack], chatFontSize: 18, chatLineHeight: 2, chatParagraphSpacing: 0.8, chatWidth: 'medium' })
    const task = Task.parse({ id: 'saved-plan', title: 'Saved plan', details: '', status: 'pending', repos: [], dependsOn: [], agent: 'claude', createdAt: 1, updatedAt: 1, plan: { markdown: '## Plan\n\n- [ ] Implement', agent: 'claude', approved: false, stageId: null, requestId: null, createdAt: 1 } })
    const plan = () => renderToStaticMarkup(createElement(TaskPlanCard, { task }))
    const file = renderToStaticMarkup(createElement(FileMarkdown, { text: '## File', theme: `user:${pack.id}`, packs: [pack], file: { path: '/file.md', kind: 'file', root: null, relative: null }, scope: { conversationId: null, roots: [] } }))
    for (const html of [render('## Reply'), plan(), file]) {
      expect(html).toContain('data-md-theme="neon"')
      expect(html).toContain('@scope')
      expect(html).toContain('data-md-scope=')
      expect(html).toContain('--reading-size:18px')
      expect(html).toContain('--reading-line-height:2')
      expect(html).toContain('--reading-paragraph-spacing:0.8em')
      expect(html).toContain('--reading-width:1200px')
      expect(html).not.toContain('--md-font-size')
    }
    expect(plan()).toContain('<h2>Plan</h2>')
    expect(plan()).toContain('aria-label="已保存的计划"')
    usePreferences.setState({ markdownThemePacks: [] })
    for (const html of [render('## Reply'), plan()]) {
      expect(html).toContain('data-md-theme="default"')
      expect(html).not.toContain('@scope')
    }
  })
})

describe('chat link presentation', () => {
  it.each([false, true])('renders Codex file citations as named file links (highlight: %s)', (highlight) => {
    const desktop = window.antumi
    Object.assign(window, { antumi: { platform: 'darwin', revealFile: vi.fn() } })
    try {
      const path = '/Users/me/Library/Application Support/Kingsoft/WPS Cloud Files/季度报表 (1).xlsx'
      const text = `文件　:codex-file-citation{path="${path}" artifact_kind="workbook" purpose="source"}，另见**:codex-file-citation{purpose="source" path="D:\\Docs\\A%20B.pdf"}**。`
      const html = renderToStaticMarkup(createElement(ChatMarkdown, { text, highlight }))
      expect(html).toContain('文件　<button')
      expect(html).toContain(`data-file-path="${path}">季度报表 (1).xlsx</button>，另见`)
      expect(html).toContain('data-file-path="D:\\Docs\\A%20B.pdf">A%20B.pdf</button></strong>。')
      expect(html).not.toContain('codex-file-citation')
      expect(html).not.toContain('artifact_kind')
    } finally {
      Object.assign(window, { antumi: desktop })
    }
  })

  it('keeps a Windows path whose backslashes Markdown would read as escapes', () => {
    const desktop = window.antumi
    Object.assign(window, { antumi: { platform: 'win32', revealFile: vi.fn() } })
    try {
      const path = 'C:\\Users\\me\\.codex\\[draft] (1).xlsx'
      const html = render(`> 见 :codex-file-citation{path="${path}"} 和 :codex-file-citation{path="D:\\a\\_x_.md"}`)
      expect(html).toContain(`data-file-path="${path}">[draft] (1).xlsx</button>`)
      expect(html).toContain('data-file-path="D:\\a\\_x_.md">_x_.md</button>')
    } finally {
      Object.assign(window, { antumi: desktop })
    }
  })

  it('shows multiple file names in place when file actions are unavailable', () => {
    const html = render('See :codex-file-citation{path="/a/first.pdf"} and :codex-file-citation{path="/b/second.xlsx"}.')
    expect(html).toContain('<p>See first.pdf and second.xlsx.</p>')
  })

  it('keeps citation examples, incomplete markers and invalid targets literal', () => {
    const marker = ':codex-file-citation{path="/work/source.xlsx"}'
    const examples = [
      `\`${marker}\``,
      `\`\`\`\n${marker}\n\`\`\``,
      `[${marker}](/work/doc.md)`,
      ':codex-file-citation{path="javascript:alert(1)"}',
      ':codex-file-citation{path="//server/share/file.xlsx"}',
      ':codex-file-citation{path="/a" path="/b"}',
      ':codex-file-citation{path="/work/a'
    ]
    expect(render(examples.join('\n\n')).match(/:codex-file-citation/g)).toHaveLength(examples.length)
  })

  it.each([
    ['web', true, 'C:/Users/me/Downloads/Antumi-Mi-Setup-v4.cmd', true],
    ['web', true, '/tmp/报表%201.zip', true],
    ['web', true, 'C:/Users/me/app/main.ts:12', false],
    ['web', true, '/code/app/main.ts#L12', false],
    ['web', true, 'https://example.com/file.zip', false],
    ['web', false, 'C:/Users/me/Downloads/app.cmd', false],
    ['win32', true, 'C:/Users/me/Downloads/app.cmd', false]
  ] as const)('offers downloads only for web file links with byte reads (%s, %s, %s)', (platform, bytes, path, expected) => {
    const rpc: RpcConnection = {
      ...createRpcClient(() => {}), features: bytes ? ['file-preview', 'file-bytes'] : ['file-preview'],
      closed: Promise.resolve(), close: () => {}
    }
    testCore.setState({ rpc })
    const desktop = window.antumi
    Object.assign(window, { antumi: { platform } })
    try {
      const html = renderToStaticMarkup(createElement(ChatFilesContext.Provider, {
        value: { conversationId: 'chat', inspector: 'conversation', roots: ['/project'] }
      }, createElement(ChatMarkdown, { text: '[下载文件](' + path + ')', highlight: false })))
      expect(html.includes('chat-file-download')).toBe(expected)
      if (expected) expect(html).toContain('data-file-path=')
    } finally {
      Object.assign(window, { antumi: desktop })
      testCore.setState({ rpc: null })
    }
  })

  it.each([true, false])('resolves drive links using the connected backend platform (Windows: %s)', (windows) => {
    const rpc: RpcConnection = {
      ...createRpcClient(() => {}), home: { path: windows ? 'D:/Users/me' : '/home/me', windows },
      features: ['file-preview'], closed: Promise.resolve(), close: () => {}
    }
    testCore.setState({ rpc })
    const desktop = window.antumi
    Object.assign(window, { antumi: { platform: windows ? 'darwin' : 'win32', revealFile: vi.fn() } })
    try {
      const path = 'D:/MyCode/github/antumi/dist/android/Antumi-0.1.6-arm64-v8a.apk'
      const html = renderToStaticMarkup(createElement(ChatRoots.Provider, { value: ['/project'] }, createElement(ChatMarkdown, {
        text: `[APK](/${path}) · [源文件](/D:/My%20Code/文件.ts#L12) · [Win](C:\\project\\README.md) · [Docker](Dockerfile:12)`,
        highlight: false
      })))
      const prefix = windows ? '' : '/'
      expect(html).toContain(`data-file-path="${prefix}${path}"`)
      expect(html).toContain(`data-file-path="${prefix}D:/My Code/文件.ts" data-file-line="12"`)
      expect(html).toContain('data-file-path="C:\\project\\README.md"')
      expect(html).toContain('data-file-path="Dockerfile" data-file-line="12"')
    } finally {
      Object.assign(window, { antumi: desktop })
      testCore.setState({ rpc: null })
    }
  })

  it('names pictures on a Windows drive without the slash of a file URL', () => {
    const desktop = window.antumi
    Object.assign(window, { antumi: { platform: 'win32' } })
    try {
      for (const text of ['[图](/C:/shots/a.png)', '- [图](/C:/shots/a.png)', '![图](/C:/shots/a.png)']) {
        const html = render(text)
        expect(html).toContain('class="chat-image-button" data-file-path="C:/shots/a.png"')
        expect(html).not.toContain('data-file-path="/C:')
      }
    } finally {
      Object.assign(window, { antumi: desktop })
    }
  })

  it('spaces links beside Chinese through emphasis without inserting text or inline icons', () => {
    const html = render(`参见**[设计方案](${url})**写好了。`)
    expect(html).toContain('chat-link-space-before chat-link-space-after')
    expect(html).not.toContain('<svg')
    expect(html.replace(/<[^>]+>/g, '')).toBe('参见设计方案写好了。')
    expect(html).toContain(`title="${url}"`)
    expect(html).toContain('target="_blank" rel="noreferrer"')
  })

  it('keeps punctuation, existing whitespace and English spacing intact', () => {
    for (const text of [`「[方案](${url})」，已完成。`, `查看 [方案](${url}) 后继续。`, `Read [the design](${url})before editing.`]) {
      const html = render(text)
      expect(html).not.toContain('chat-link-space-')
      expect(html).not.toContain('<svg')
    }
    expect(render(`[方案](${url})写好了`)).toContain('chat-link-space-after')
    expect(render(`查看[方案](${url})。`)).toContain('chat-link-space-before')
  })

  it('adds an accessible decorative icon only to web links on their own line', () => {
    for (const text of [`[设计方案](${url})`, `说明\n[设计方案](${url})\n下一行`, `- **[设计方案](${url})**`]) {
      const html = render(text)
      expect(html).toContain('chat-link-standalone')
      expect(html).toContain('<svg')
      expect(html).toContain('aria-hidden="true"')
      expect(html).toContain('class="chat-web-link-label">设计方案</span>')
    }
    for (const text of ['[章节](#section)', '[源文件](src/app.ts)', '`[代码](https://example.com)`', '[危险](javascript:alert(1))']) {
      expect(render(text)).not.toContain('chat-web-link')
      expect(render(text)).not.toContain('chat-link-standalone')
    }
  })

  it('keeps the plain code header when a box cannot be drawn', () => {
    const html = renderToStaticMarkup(createElement(ChatBoxDiagram, { language: null, source: '', code: 'fallback' }))
    expect(html).toContain('class="chat-code-language"></span>')
    expect(html).toContain('fallback')
    expect(html).not.toContain('chat-diagram')
  })

  it('renders settled box-drawing diagrams and case-insensitive mermaid fences while keeping streaming replies plain', () => {
    const box = '┌──────────┐\n│ 中文框图 │\n└──────────┘'
    const settled = renderToStaticMarkup(createElement(ChatMarkdown, {
      text: `\`\`\`text\n${box}\n\`\`\`\n\n\`\`\`Mermaid\nflowchart LR\n  A --> B\n\`\`\``,
      highlight: true
    }))
    expect(settled).toContain('class="chat-code chat-diagram chat-box-diagram"')
    expect(settled).toContain('class="box-diagram-svg"')
    expect(settled).toContain('class="chat-code chat-diagram"')
    expect(settled).toContain('<span class="chat-code-language">mermaid</span>')
    expect(settled).not.toContain('class="chat-code-wrap"')

    // While streaming (highlight: false), box diagrams stay plain code blocks so partial frames do not flicker.
    const streaming = render(`\`\`\`text\n${box}\n\`\`\`\n\n\`\`\`mermaid\nflowchart LR\n  A --> B\n\`\`\``)
    expect(streaming).not.toContain('box-diagram-svg')
    expect(streaming).not.toContain('class="chat-code-wrap"')
    expect(streaming).toContain('中文框图')

    expect(parseSvgDimensions('<svg viewBox="0 0 1240.4 680.2" width="100%"></svg>')).toEqual({ width: 1241, height: 681 })
    expect(parseSvgDimensions('<svg width="640" height="320"></svg>')).toEqual({ width: 640, height: 320 })
    expect(parseSvgDimensions('<svg></svg>')).toEqual({ width: 800, height: 480 })
  })

  it('sanitizes raw HTML tags and attributes in the rehype pipeline even without remarkChatHtml', () => {
    const html = renderToStaticMarkup(createElement(Markdown, {
      rehypePlugins: streamingRehypePlugins
    }, '<script>alert(1)</script><iframe src="https://evil.invalid"></iframe><details open onclick="alert(1)"><summary onmouseover="alert(1)">info</summary><a href="javascript:alert(1)" data-chat-href="file:///etc/passwd">bad</a><img src="x" onerror="alert(1)"></details>'))
    expect(html).toContain('<details open="">')
    expect(html).toContain('<summary>info</summary>')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('onclick')
    expect(html).not.toContain('onmouseover')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('data-chat-href')
  })
})

describe('skill code blocks', () => {
  const text = '```skill\n---\nname: notes\ndescription: Takes notes.\n---\nUse it.\n```'
  const connect = (features: string[]) => {
    const rpc: RpcConnection = {
      ...createRpcClient(() => {}),
      features,
      close: () => {},
      closed: new Promise(() => {})
    }
    testCore.setState({ rpc })
  }

  it('gives the card the whole SKILL.md when its own code block uses fewer backticks than the fence around it', () => {
    // An outer fence longer than any run in the body, as the ask requires, so the ``` a skill writes is part of
    // the body rather than the end of it.
    const wrapped = ['````skill', '---', 'name: notes', 'description: Takes notes.', '---', '```bash', 'pnpm test', '```', '````'].join('\n')
    try {
      connect(['skills-learned'])
      const html = renderToStaticMarkup(createElement(ChatMarkdown, { text: wrapped, highlight: true, conversationId: '11111111-1111-4111-8111-111111111111' }))
      expect(html).toContain('class="chat-skill-card"')
      expect(html).toContain('>notes</span>')
      expect(html).toContain('<p class="chat-skill-card-description">Takes notes.</p>')
      // The body reaches the card whole, its own fence and all; only the outer fence is gone.
      expect(html).toContain('```bash')
      expect(html).toContain('pnpm test')
      expect(html).not.toContain('````')
    } finally {
      testCore.setState({ rpc: null })
    }
  })

  it('turns a settled skill block into a card in a conversation, and leaves it code elsewhere', () => {
    try {
      connect(['skills-learned'])
      const card = renderToStaticMarkup(createElement(ChatMarkdown, { text, highlight: true, conversationId: '11111111-1111-4111-8111-111111111111' }))
      expect(card).toContain('class="chat-skill-card"')
      expect(card).toContain('>notes</span>')
      expect(card).toContain('Use it.')
      expect(card).not.toContain('class="chat-code"')

      expect(renderToStaticMarkup(createElement(ChatMarkdown, { text, highlight: false, conversationId: '11111111-1111-4111-8111-111111111111' }))).not.toContain('chat-skill-card')
      expect(renderToStaticMarkup(createElement(ChatMarkdown, { text, highlight: true }))).not.toContain('chat-skill-card')
      connect([])
      expect(renderToStaticMarkup(createElement(ChatMarkdown, { text, highlight: true, conversationId: '11111111-1111-4111-8111-111111111111' }))).not.toContain('chat-skill-card')
    } finally {
      testCore.setState({ rpc: null })
    }
  })
})
