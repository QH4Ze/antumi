import { describe, expect, it } from 'vitest'
import { decodePreviewRequestPath, isNetworkSharePath, replyImagePath } from './preview-path'

describe('local reply image destinations', () => {
  it.each([
    ['file:///C:/brain/a%20b.png', 'C:/brain/a b.png'], ['file:///work/x.JPG', '/work/x.JPG'],
    ['C:\\shots\\x.jpeg', 'C:\\shots\\x.jpeg'], ['./%E5%9B%BE.gif', './图.gif'], ['a%2520b.webp', 'a%20b.webp']
  ])('decodes %s once', (href, file) => expect(replyImagePath(href)).toBe(file))

  it.each([
    'https://example.org/a.png', 'file://host/share/a.png', 'file:////host/share/a.png', '%5C%5Chost/a.png',
    'data:image/png;base64,x.png', 'abc%00.png', 'file.txt:other.png', 'foo.svg', 'bad%a.png', 'a.png?b.png'
  ])('does not offer %s', (href) => expect(replyImagePath(href)).toBeNull())
})

describe('preview path decoding', () => {
  it('detects UNC paths across forward, back, and mixed Windows separators', () => {
    for (const share of ['//server/share/a.png', '\\\\server\\share\\a.png', '/\\server/share/a.png', '\\/server\\share\\a.png']) {
      expect(isNetworkSharePath(share)).toBe(true)
    }
    for (const local of ['/Users/me/a.png', 'C:/Users/me/a.png', 'C:\\Users\\me\\a.png', '\\\\wsl$\\Ubuntu\\a.png', '//wsl.localhost/Ubuntu/a.png']) {
      expect(isNetworkSharePath(local)).toBe(false)
    }
  })

  it('decodes valid local POSIX and Windows preview URLs including escaped characters', () => {
    expect(decodePreviewRequestPath('antumi-preview://file/Users/me/My%20Shots/%231.png', false)).toBe('/Users/me/My Shots/#1.png')
    expect(decodePreviewRequestPath('antumi-preview://file/C:/Users/me/My%20Shots/%231.png', true)).toBe('C:/Users/me/My Shots/#1.png')
    expect(decodePreviewRequestPath('antumi-preview://file/home/me/a.png', true)).toBe('/home/me/a.png')
    expect(decodePreviewRequestPath('antumi-preview://file//wsl.localhost/Ubuntu/home/me/a.png', true)).toBe('//wsl.localhost/Ubuntu/home/me/a.png')
  })

  it('rejects preview URLs that normalize or decode into UNC paths', () => {
    const blocked = [
      'antumi-preview://other/Users/me/a.png',
      'antumi-preview://file//evil.example/share/a.png',
      'antumi-preview://file/%2Fevil.example/share/a.png',
      'antumi-preview://file/%5Cevil.example/share/a.png',
      'antumi-preview://file/a/..//evil.example/share/a.png',
      'antumi-preview://file/a/../%5Cevil.example/share/a.png',
      'antumi-preview://file/a/%2e%2e//evil.example/share/a.png',
      'antumi-preview://file/a/..%2F/evil.example/share/a.png',
      'antumi-preview://file/a/..%5C/evil.example/share/a.png',
      'antumi-preview://file/%23dir/..//evil.example/share/a.png',
      'antumi-preview://file/C:/../..//evil.example/share/a.png',
      'antumi-preview://file/%E0%A4%A.png'
    ]
    for (const url of blocked) {
      expect(decodePreviewRequestPath(url, false)).toBeNull()
      expect(decodePreviewRequestPath(url, true)).toBeNull()
    }
  })
})
