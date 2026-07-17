import { useQuery } from '@tanstack/react-query'
import { getContext } from '@microsoft/power-apps/app'
import { Office365UsersService } from '@/generated'
import { MASK_PII, SAMPLE_USER } from '@/lib/mask'

export const useUser = () => {
  return useQuery({
    queryKey: ['user'],
    queryFn: async () => {
      const context = await getContext()
      // For demos/screenshots (VITE_MASK_PII=true), show a sample identity
      // instead of the real signed-in user.
      if (MASK_PII) {
        return { ...context.user, ...SAMPLE_USER }
      }
      return context.user
    },
  })
}

/**
 * Fetches the signed-in user's profile photo from the Office 365 Users
 * connector and returns it as an `<img>`-ready data URI, or `null` when the
 * user has no photo / the call fails (callers should fall back to initials).
 */
export const useUserPhoto = () => {
  return useQuery({
    queryKey: ['user-photo'],
    retry: false,
    staleTime: 1000 * 60 * 60,
    queryFn: async (): Promise<string | null> => {
      // Suppress the real profile photo when masking so screenshots fall back
      // to neutral initials.
      if (MASK_PII) return null
      const context = await getContext()
      const userId = context.user?.objectId
      if (!userId) return null

      const result = await Office365UsersService.UserPhoto_V2(userId)
      if (!result.success || !result.data) return null

      const photo = result.data
      return photo.startsWith('data:') ? photo : `data:image/jpeg;base64,${photo}`
    },
  })
}

