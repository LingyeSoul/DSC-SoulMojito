/** Saves bytes as a file through a temporary object URL. */
export const downloadBytes = (fileName: string, bytes: Uint8Array, mimeType: string): void => {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  // The download starts before the timeout fires; revoking at once can cancel it.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const downloadJson = (fileName: string, json: unknown): void =>
  downloadBytes(fileName, new TextEncoder().encode(`${JSON.stringify(json, null, 2)}\n`), 'application/json')
