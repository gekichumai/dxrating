import { z } from 'zod'
import { persisted } from '@/utils/persisted'

export const COMMENT_IMAGES_STORAGE_KEY = 'comment-images'

/**
 * Whether images in comments load without asking, in this browser. Unset, each image waits for the reader: a remote
 * image tells its host the reader's IP address, and comments are written by anyone.
 */
export const commentImagesPreference = persisted(COMMENT_IMAGES_STORAGE_KEY, z.literal('always'), null, {
  format: 'text',
})