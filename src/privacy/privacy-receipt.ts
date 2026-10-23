import { newDeletionReceipt, validReceipt } from './privacy-service'
const key = 'beyuno.account-deletion.receipt.v1'
export function readDeletionReceipt() {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    return value && typeof value.owner === 'string' && validReceipt(value.receipt) ? value.receipt as string : ''
  } catch { return '' }
}
export function prepareDeletionReceipt(owner: string, storage: Pick<Storage, 'getItem' | 'setItem'> = sessionStorage) {
  const saved = storage.getItem(key)
  if (saved) {
    const value = JSON.parse(saved)
    if (value?.owner !== owner || typeof value.receipt !== 'string' || !validReceipt(value.receipt)) throw Error('privacy_receipt_identity_changed')
    return value.receipt as string
  }
  const receipt = newDeletionReceipt()
  storage.setItem(key, JSON.stringify({ owner, receipt }))
  return receipt
}
