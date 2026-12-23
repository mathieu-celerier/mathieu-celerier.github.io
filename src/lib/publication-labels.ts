import type { CollectionEntry } from 'astro:content'

type Publication = CollectionEntry<'publications'>['data']

export const typeLabels: Record<Publication['type'], string> = {
  journal: 'Journal',
  conference: 'Conference',
  workshop: 'Workshop',
  preprint: 'Preprint',
  thesis: 'Thesis',
  demo: 'Demo',
  other: 'Other'
}

export const statusLabels: Record<Publication['status'], string> = {
  published: 'Published',
  accepted: 'Accepted',
  submitted: 'Submitted',
  'in-revision': 'In revision',
  ongoing: 'Ongoing work'
}

/** A paper that is not out yet is a manuscript, whatever its BibTeX entry type. */
export function recordType(data: Publication): string {
  return data.status === 'in-revision' ? 'Manuscript' : typeLabels[data.type]
}

/** Where a paper appeared, or its status while it has no venue to show. */
export function venueLabel(data: Publication): string {
  if (data.status === 'published') return data.venue || typeLabels[data.type]
  const status = `${recordType(data)}, ${statusLabels[data.status].toLowerCase()}`
  return data.venue ? `${data.venue} (${statusLabels[data.status].toLowerCase()})` : status
}

/** Venue plus year, without repeating a year the venue name already carries. */
export function venueWithYear(data: Publication, separator = ', '): string {
  const venue = venueLabel(data)
  return venue.includes(String(data.year)) ? venue : `${venue}${separator}${data.year}`
}
