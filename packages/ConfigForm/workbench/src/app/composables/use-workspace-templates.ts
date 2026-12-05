import { createUserTemplateStore } from '../../project'
import { useWorkspaceStorage } from '../../storage'

export function useWorkspaceTemplates() {
  const storage = useWorkspaceStorage()
  return createUserTemplateStore(async () => (await storage.ensureStorage()).records)
}
