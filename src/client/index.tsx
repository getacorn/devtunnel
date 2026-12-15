import { mountTree } from 'acorn-plugin-sdk'
import { solidTree } from 'acorn-plugin-sdk/remote'
import { SettingsPage } from './SettingsPage.tsx'

// One entry: the body of Settings > Machines > Dev tunnels.
mountTree({ settings: solidTree(SettingsPage) })
