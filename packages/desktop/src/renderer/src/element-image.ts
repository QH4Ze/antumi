// Drawing an element as a picture needs no library: its markup goes into an SVG, which the browser
// paints onto a canvas. That SVG is a document of its own, so the element has to bring everything
// it needs: its own <style>, pictures as data: URLs, and the page's variables, copied in here.

// 'whole': as tall as the element is laid out, for one with no height of its own.
export type ElementImage = { width: number; height: number | 'whole'; scale: number; variables: readonly string[] }

function elementSvg(element: HTMLElement, { width, height, scale, variables }: ElementImage & { height: number }): string {
  const computed = getComputedStyle(element)
  const copy = element.cloneNode(true)
  if (!(copy instanceof HTMLElement)) throw new Error('cannot copy the element')
  for (const name of variables) copy.style.setProperty(name, computed.getPropertyValue(name))
  const markup = new XMLSerializer().serializeToString(copy)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}"><foreignObject width="${width}" height="${height}">${markup}</foreignObject></svg>`
}

export async function elementPng(element: HTMLElement, asked: ElementImage): Promise<Blob> {
  const options = { ...asked, height: asked.height === 'whole' ? element.offsetHeight : asked.height }
  const image = new Image()
  // A blob: URL would taint the canvas; a data: URL does not.
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(elementSvg(element, options))}`
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = options.width * options.scale
  canvas.height = options.height * options.scale
  const context = canvas.getContext('2d')
  if (!context) throw new Error('cannot create an image canvas')
  context.drawImage(image, 0, 0)
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('cannot encode the image')), 'image/png'))
}
