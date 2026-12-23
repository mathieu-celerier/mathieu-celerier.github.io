// @ts-check
import fs from 'node:fs'
import path from 'node:path'
import yaml from 'js-yaml'

/**
 * @typedef {{ heading: string, source?: string, items: string[] }} DraftSection
 * @typedef {{ title: string, updated: string, sections: DraftSection[] }} PrivateDraft
 */

/**
 * Load an unpublished draft from `private/`, a separate private repository that
 * this public one ignores. Returns null unless the dev server is running AND
 * SHOW_PRIVATE=1, so a production build can never include a draft.
 * @param {string} name
 * @param {{ dev: boolean, env?: Record<string, string | undefined>, root?: string }} options
 * @returns {PrivateDraft | null}
 */
export function loadPrivateDraft(name, { dev, env = process.env, root = process.cwd() }) {
  if (dev !== true || env.SHOW_PRIVATE !== '1') return null
  const file = path.join(root, 'private', `${name}.yaml`)
  if (!fs.existsSync(file)) return null
  return /** @type {PrivateDraft} */ (yaml.load(fs.readFileSync(file, 'utf8')))
}
