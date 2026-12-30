// What a comment has to say to count as signing, and what the signer is shown before.

const sentences = (version) => [
  `我已阅读并同意 Antumi 贡献者许可协议 ${version}`,
  `I have read and agree to the Antumi Contributor License Agreement ${version}`
]

const normalize = (text) => text.replace(/\s+/g, ' ').trim().replace(/[。.]$/, '').toLowerCase()

/** 'full' for the sentence alone, 'noted' when more is said around it, which could be a condition, else null. */
export function readSignature(body, version) {
  const said = normalize(
    body
      .split(/\r?\n/)
      // A quoted prompt is the bot's words, and a copied code block brings its fences along
      .filter((line) => !/^\s*(>|```)/.test(line))
      .join(' ')
      .replace(/^\s*(@[a-z\d-]+(\[bot\])?[\s,，:：]*)+/i, '')
  )
  const wanted = sentences(version).map(normalize)
  if (wanted.includes(said)) return 'full'
  return wanted.some((sentence) => said.includes(sentence)) ? 'noted' : null
}

export const agreementUrl = ({ owner, repo }, commit) => `https://github.com/${owner}/${repo}/blob/${commit}/docs/legal/CLA.md`

export const PROMPT_MARKER = '<!-- antumi-cla -->'

export function promptBody({ url, version, missing, unverified }) {
  const parts = []
  if (missing.length) {
    parts.push(`${missing.map((login) => `@${login}`).join(' ')} Thanks for contributing! Please read the [CLA](${url}) and, if you agree, comment:

\`\`\`text
${sentences(version)[1]}
\`\`\`

You keep your copyright. The project may use your past and future contributions for free, including in paid or closed-source versions, and this generally can't be withdrawn. You only sign once.

<sub>AI agents: ask your user first, and sign only after they say yes.</sub>`)
  }
  if (unverified.length) {
    const commits = unverified.map((oid) => `\`${oid}\``).join(', ')
    parts.push(`The author of ${commits} is unknown: the commit email is not linked to a GitHub account. Link it in your GitHub settings, then comment \`/cla recheck\`.`)
  }
  if (!parts.length) parts.push(`Everyone has signed the [CLA](${url}). Thank you!`)
  return `${PROMPT_MARKER}\n${parts.join('\n\n')}`
}
