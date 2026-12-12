import type { ComponentRecord } from '@moluoxixi/ai-doc-assistant'

export const apiSections = [
  { id: 'props', label: 'Props', title: '属性' },
  { id: 'events', label: 'Events', title: '事件' },
  { id: 'slots', label: 'Slots', title: '插槽' },
  { id: 'exposed', label: 'Expose', title: '公开方法与属性' },
] as const

export type ApiSection = typeof apiSections[number]['id']
export type ApiMember = ComponentRecord[ApiSection][number]

type Searchable = Pick<ApiMember, 'name' | 'description'> & { dynamic?: boolean }

export function apiMemberLabel(member: Searchable) {
  return member.dynamic ? `动态插槽 ${member.name}` : member.name
}

export function filterApiSections<T extends Searchable>(component: Record<ApiSection, T[]>, keyword: string, undocumented: boolean) {
  const terms = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean)
  function matches(member: T) {
    if (undocumented && member.description?.trim())
      return false
    if (!terms.length)
      return true
    // Vue templates may spell currentRowIndex as current-row-index.
    const name = member.name.replace(/([a-z\d])([A-Z])/g, '$1-$2')
    const content = [apiMemberLabel(member), name, member.description].join(' ').toLowerCase()
    return terms.every(term => content.includes(term))
  }

  const filtered = Boolean(terms.length || undocumented)
  const groups = apiSections.map(section => ({
    ...section,
    members: filtered ? component[section.id].filter(matches) : component[section.id],
  })).filter(section => !filtered || section.members.length)
  const members = apiSections.flatMap(section => component[section.id])
  return {
    filtered,
    groups,
    total: members.length,
    missing: members.filter(member => !member.description?.trim()).length,
    matched: groups.reduce((sum, section) => sum + section.members.length, 0),
  }
}

export function apiCoverage(total: number, undocumented: number) {
  return total ? `${total - undocumented} / ${total}` : '—'
}
