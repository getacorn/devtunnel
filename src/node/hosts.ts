import { HOST_NAME } from '../wire.ts'

// The shell command that writes the plugin's own block into /etc/hosts, run as an administrator. The
// block sits between two marker lines, so writing it again replaces it, and an empty list removes it.

const BEGIN = '# acorn-devtunnel begin'
const END = '# acorn-devtunnel end'

/** Replaces the block in `file`. Takes the file only so a test can run it on a copy. */
export function hostsEdit(names: string[], file = '/etc/hosts'): string {
  // The names land in a shell command run as root, so anything but a plain host name is refused.
  if (!names.every((name) => HOST_NAME.test(name))) throw new Error('Only plain host names can go in the hosts file.')
  const lines = [BEGIN, ...names.map((name) => `127.0.0.1 ${name}`), END]
  const remove = `/usr/bin/sed -i '' '/^${BEGIN}$/,/^${END}$/d' '${file}'`
  if (!names.length) return remove
  // A file whose last line has no newline would get the first marker glued onto that line.
  const newline = `{ [ -z "$(tail -c 1 '${file}')" ] || echo >> '${file}'; }`
  return `${remove} && ${newline} && printf '%s\\n' ${lines.map((line) => `'${line}'`).join(' ')} >> '${file}'`
}

/** The edit, then the flush macOS needs: it caches lookups, so a changed file isn't seen until then. */
export const hostsCommand = (names: string[]) =>
  `${hostsEdit(names)}; /usr/bin/dscacheutil -flushcache; /usr/bin/killall -HUP mDNSResponder`
