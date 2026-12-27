// The project every scenario starts from: small enough to read in a turn, with a test that runs on
// plain Node.
export const SHOP: Readonly<Record<string, string>> = {
  'package.json': `${JSON.stringify({ name: 'shop', version: '1.0.0', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`,
  'README.md': '# shop\n\n一个小购物车。`src/cart.js` 算总价，`src/discount.js` 存折扣码。运行测试：`node --test`。\n',
  'src/cart.js': `import { rateOf } from './discount.js'

// 总价（分）。items: [{ price, count }]，code: 折扣码，可选。
export function total(items, code) {
  const sum = items.reduce((all, item) => all + item.price * item.count, 0)
  return Math.round(sum * (1 - rateOf(code)))
}
`,
  'src/discount.js': `// 折扣码和减掉的比例。
const RATES = { WELCOME: 0.1, VIP: 0.2 }

export function rateOf(code) {
  return RATES[code] ?? 0
}
`,
  'src/cart.test.js': `import assert from 'node:assert/strict'
import test from 'node:test'
import { total } from './cart.js'

test('adds up', () => assert.equal(total([{ price: 100, count: 2 }]), 200))
test('takes the discount off', () => assert.equal(total([{ price: 100, count: 2 }], 'VIP'), 160))
`
}

// The discount left out, which one of the tests catches.
export const BROKEN_CART: Readonly<Record<string, string>> = {
  ...SHOP,
  'src/cart.js': `// 总价（分）。items: [{ price, count }]，code: 折扣码，可选。
export function total(items, code) {
  return items.reduce((all, item) => all + item.price * item.count, 0)
}
`
}
