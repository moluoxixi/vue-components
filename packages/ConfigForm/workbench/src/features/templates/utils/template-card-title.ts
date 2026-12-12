export function templateCardTitle(name: string): string {
  return name.replace(/^(?:Element Plus|Ant Design Vue)\s+/u, '').replace(/^[a-z]/u, letter => letter.toUpperCase())
}
