// Stable IDs are shared with the server's versioned curated catalog.
export const INTERESTS_VERSION = 'curated-interests-v1'
export const INTERESTS_LIMIT = 8
export const INTERESTS = [
 ['music', 'Music', 'Music & stories'], ['live_music', 'Live music', 'Music & stories'],
 ['concerts', 'Concerts', 'Music & stories'], ['cinema', 'Cinema', 'Music & stories'],
 ['series', 'Series', 'Music & stories'], ['reading', 'Reading', 'Music & stories'],
 ['podcasts', 'Podcasts', 'Music & stories'], ['board_games', 'Board games', 'Play & discovery'],
 ['video_games', 'Video games', 'Play & discovery'], ['technology', 'Technology', 'Play & discovery'],
 ['puzzles', 'Puzzles', 'Play & discovery'], ['learning', 'Learning new things', 'Play & discovery'],
 ['travel', 'Travel', 'Outdoors'], ['hiking', 'Hiking', 'Outdoors'],
 ['nature', 'Nature', 'Outdoors'], ['gardening', 'Gardening', 'Outdoors'],
 ['camping', 'Camping', 'Outdoors'], ['cycling', 'Cycling', 'Movement'],
 ['running', 'Running', 'Movement'], ['swimming', 'Swimming', 'Movement'],
 ['fitness', 'Fitness', 'Movement'], ['yoga', 'Yoga', 'Movement'],
 ['dancing', 'Dancing', 'Movement'], ['tennis', 'Tennis', 'Movement'],
 ['cooking', 'Cooking', 'Food & creativity'], ['baking', 'Baking', 'Food & creativity'],
 ['coffee', 'Coffee', 'Food & creativity'], ['food_discovery', 'Trying new food', 'Food & creativity'],
 ['photography', 'Photography', 'Food & creativity'], ['art', 'Art', 'Food & creativity'],
 ['drawing', 'Drawing', 'Food & creativity'], ['crafts', 'Crafts', 'Food & creativity'],
 ['museums', 'Museums', 'Days together'], ['theatre', 'Theatre', 'Days together'],
 ['volunteering', 'Volunteering', 'Days together'], ['picnics', 'Picnics', 'Days together'],
] as const
export type InterestId = typeof INTERESTS[number][0]
export const interestLabel = (id: InterestId) => INTERESTS.find(item => item[0] === id)![1]
export function readInterestIds(value: unknown): InterestId[] {
 if (!Array.isArray(value) || value.length > INTERESTS_LIMIT || new Set(value).size !== value.length ||
  !value.every(id => typeof id === 'string' && INTERESTS.some(item => item[0] === id))) throw new Error('Invalid interests.')
 return [...value] as InterestId[]
}
export interface InterestSelection { catalog_version: typeof INTERESTS_VERSION; ids: InterestId[]; revision: number }
export function readInterestSelection(value: unknown): InterestSelection {
 const v = value as Partial<InterestSelection> | null
 if (!v || v.catalog_version !== INTERESTS_VERSION || !Number.isSafeInteger(v.revision) || v.revision! < 0) throw new Error('Interests unavailable.')
 return { catalog_version: INTERESTS_VERSION, ids: readInterestIds(v.ids), revision: v.revision! }
}
