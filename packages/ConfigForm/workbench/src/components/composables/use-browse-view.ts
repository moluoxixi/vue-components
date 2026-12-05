import { useWorkspacePreference } from '../../storage'

export function useBrowseView(scope: string, initial: 'cards' | 'list' = 'list') {
  return useWorkspacePreference(`config-form.workbench.browse.${scope}`, value => value === 'cards' || value === 'list' ? value : initial, value => value)
}
