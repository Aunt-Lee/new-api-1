/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type {
  AccessTokenCatalog,
  AccessTokenGroup,
  AccessTokenResourceDef,
} from '../types'

/** Granted cells of the permission picker, keyed `resource -> action`. */
export type AccessTokenPermissionMatrix = Record<
  string,
  Record<string, boolean>
>

export interface AccessTokenPermissionGroup {
  key: AccessTokenGroup
  labelKey: string
  resources: AccessTokenResourceDef[]
}

const GROUP_LABELS: Record<AccessTokenGroup, string> = {
  personal: 'Personal',
  admin: 'Administration',
  system: 'System',
}

/** accessTokenPermissionGroups lists the catalog groups that offer resources. */
export function accessTokenPermissionGroups(
  catalog: AccessTokenCatalog
): AccessTokenPermissionGroup[] {
  return catalog.groups
    .filter((group) => group.resources.length > 0)
    .map((group) => ({
      key: group.group,
      labelKey: GROUP_LABELS[group.group],
      resources: group.resources,
    }))
}

/** permissionMatrixToScopes lists the granted cells as sorted `resource:action` keys. */
export function permissionMatrixToScopes(
  matrix: AccessTokenPermissionMatrix
): string[] {
  const scopes: string[] = []
  for (const [resource, actions] of Object.entries(matrix)) {
    for (const [action, granted] of Object.entries(actions)) {
      if (granted) scopes.push(`${resource}:${action}`)
    }
  }
  return scopes.sort()
}

/** scopesToPermissionMatrix is the inverse; keys without a separator are ignored. */
export function scopesToPermissionMatrix(
  scopes: readonly string[]
): AccessTokenPermissionMatrix {
  const matrix: AccessTokenPermissionMatrix = {}
  for (const scope of scopes) {
    const separator = scope.indexOf(':')
    if (separator <= 0) continue
    const resource = scope.slice(0, separator)
    const action = scope.slice(separator + 1)
    matrix[resource] = { ...matrix[resource], [action]: true }
  }
  return matrix
}

/** offeredScopes collects every `resource:action` the catalog still offers. */
export function offeredScopes(
  groups: AccessTokenPermissionGroup[]
): Set<string> {
  const offered = new Set<string>()
  for (const group of groups) {
    for (const resource of group.resources) {
      for (const option of resource.actions) {
        offered.add(`${resource.resource}:${option.action}`)
      }
    }
  }
  return offered
}

/** resourceLabels maps resource keys to their catalog label keys. */
export function resourceLabelMap(
  catalog: AccessTokenCatalog | undefined
): Map<string, string> {
  return new Map(
    catalog?.groups.flatMap((group) =>
      group.resources.map(
        (resource) => [resource.resource, resource.label_key] as const
      )
    ) ?? []
  )
}

// ---------------------------------------------------------------------------
// Expiry presets
// ---------------------------------------------------------------------------

export const ACCESS_TOKEN_EXPIRY_DAYS = {
  '30d': 30,
  '90d': 90,
  '180d': 180,
  '1y': 365,
} as const

export const ACCESS_TOKEN_EXPIRY_OPTIONS = [
  { value: '30d', labelKey: '30 days' },
  { value: '90d', labelKey: '90 days' },
  { value: '180d', labelKey: '180 days' },
  { value: '1y', labelKey: '1 year' },
  { value: 'custom', labelKey: 'Custom' },
  { value: 'never', labelKey: 'Never expires' },
] as const

export type AccessTokenExpiryPreset =
  (typeof ACCESS_TOKEN_EXPIRY_OPTIONS)[number]['value']

/** resolveAccessTokenExpiry converts a preset to Unix-seconds; 0 = never. */
export function resolveAccessTokenExpiry(
  preset: AccessTokenExpiryPreset,
  customExpiresAt: Date | undefined,
  nowMs: number
): number {
  if (preset === 'never') return 0
  if (preset === 'custom') {
    return Math.floor((customExpiresAt?.getTime() ?? 0) / 1000)
  }
  const days = ACCESS_TOKEN_EXPIRY_DAYS[preset]
  return Math.floor(nowMs / 1000) + days * 24 * 60 * 60
}
