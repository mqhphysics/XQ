import { openMessaging } from '../../components/messaging-drawer/index.weapp'
import { productRepository } from '../product/product.repository'

/** Open the official notices DM thread so reporters/users can appeal or request match fixes. */
export async function openOfficialAppeal() {
  try {
    const result = await productRepository.getConversations()
    const noticeAccount = result.officialAccounts?.find(
      (account) => account.username === 'xiaoqiu_notices',
    )
    if (noticeAccount) {
      await openMessaging({
        id: noticeAccount.id,
        displayName: noticeAccount.displayName,
        avatarUrl: noticeAccount.avatarUrl,
        official: true,
        bio: noticeAccount.bio,
      })
      return
    }
  } catch {
    // Fallback to message center when conversation metadata is unavailable.
  }
  await openMessaging()
}
