// Only revoke URLs created here. Online archives use ordinary relative links.
export function saveFile(filename: string, source: Blob | string, lifetime = 3000) {
  const link = document.createElement('a')
  link.download = filename
  link.href = typeof source === 'string' ? source : URL.createObjectURL(source)
  document.body.append(link)
  link.click()
  link.remove()
  if (typeof source !== 'string') setTimeout(() => URL.revokeObjectURL(link.href), lifetime)
}
