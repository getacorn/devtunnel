import { createSignal, For, onMount, Show } from 'solid-js'
import {
  Alert,
  Button,
  CodeBlock,
  ConfirmButton,
  IconButton,
  Inline,
  Input,
  SettingsSection,
  Spinner,
  Stack,
  StatusDot,
  Table,
  TableCell,
  TableHead,
  TableRow,
  Text,
} from 'acorn-plugin-sdk/remote'
import { CHECKS_PATH, HOSTS_PATH, NAMES_PATH, TRUST_PATH, type Certificate, type Check, type HostName, type HostNameCheck, type State } from '../wire.ts'
import { certificateText, checkTone, fixesFor, hostsLine, message, nameLabel, openable, parseHostName, siteUrl } from './model.ts'
import type { Model } from './SettingsPage.tsx'

// Host names: the names a browser on this machine should reach through a connection, each with four
// checks, and one alert per fix the failures call for. On a Mac the plugin makes the two fixes that
// need a password, the hosts file and a trusted certificate, behind macOS's own prompt. Elsewhere it
// shows what to change by hand.

const CHECKS: { key: 'resolves' | 'portOpen' | 'certificate' | 'app'; label: string }[] = [
  { key: 'resolves', label: 'Points here' },
  { key: 'portOpen', label: 'Port open' },
  { key: 'certificate', label: 'Certificate' },
  { key: 'app', label: 'App' },
]

export function NamesSection(props: { model: Model }) {
  const { api } = props.model.bridge
  const { pending, ask, failure, state } = props.model
  const [entry, setEntry] = createSignal('')
  const [entryError, setEntryError] = createSignal<string | null>(null)
  const [checks, setChecks] = createSignal<HostNameCheck[]>([])
  const [checking, setChecking] = createSignal(false)
  const [checkError, setCheckError] = createSignal<string | null>(null)

  const names = () => state()?.hostNames ?? []
  const hostsFile = () => state()?.hostsFile ?? '/etc/hosts'
  const trusted = () => state()?.trusted ?? []
  const mac = () => state()?.platform === 'darwin'
  const fixes = () => fixesFor(checks(), mac())
  const resultFor = (name: HostName) => checks().find((check) => check.name === name.name && check.port === name.port)
  const busy = (action: string) => pending() === `names:${action}`
  const locked = () => pending() !== null

  const runChecks = async () => {
    setChecking(true)
    setCheckError(null)
    try {
      setChecks(await api.post<HostNameCheck[]>(CHECKS_PATH))
    } catch (error) {
      setCheckError(message(error))
    } finally {
      setChecking(false)
    }
  }
  onMount(() => void runChecks())

  // Every change here can change what the checks find, so they run again after one works.
  const act = async (action: string, work: () => Promise<State>) => {
    const ok = await ask(`names:${action}`, work)
    if (ok) await runChecks()
    return ok
  }
  const save = (next: HostName[]) => act('save', () => api.put<State>(NAMES_PATH, { names: next }))
  const updateHosts = () => void act('hosts', () => api.post<State>(HOSTS_PATH))
  const trust = (name: HostName, sha256: string) => void act('trust', () => api.post<State>(TRUST_PATH, { ...name, sha256 }))
  const add = async () => {
    const parsed = parseHostName(entry())
    if (!parsed) return setEntryError("That isn't a host name. Add :port when it isn't 443.")
    setEntryError(null)
    if (await save([...names(), parsed])) setEntry('')
  }

  return (
    <SettingsSection
      id="names"
      label="Host names"
      description="Names you open in a browser here. Each needs to point at this machine, reach a forwarded port, and have a trusted certificate."
    >
      <Stack gap="row">
        <Show when={names().length}>
          <Table size="sm">
            <TableHead>
              <TableRow>
                <TableCell header>Host name</TableCell>
                <For each={CHECKS}>{(check) => <TableCell header>{check.label}</TableCell>}</For>
                <TableCell header>{''}</TableCell>
              </TableRow>
            </TableHead>
            <For each={names()}>
              {(name) => (
                <TableRow>
                  <TableCell>
                    <Text emphasis="mono">{nameLabel(name.name, name.port)}</Text>
                  </TableCell>
                  <For each={CHECKS}>
                    {(check) => (
                      <TableCell>
                        <Show when={resultFor(name)} fallback={checking() ? <Spinner label="Checking" /> : <Text tone="muted">-</Text>}>
                          {(result) => <CheckDot check={result()[check.key]} />}
                        </Show>
                      </TableCell>
                    )}
                  </For>
                  <TableCell align="end">
                    <Inline>
                      <Show when={resultFor(name) && openable(resultFor(name)!)}>
                        <Button size="xs" onPress={() => void props.model.bridge.ui.openUrl(siteUrl(name.name, name.port))}>
                          Open
                        </Button>
                      </Show>
                      <IconButton
                        icon="x"
                        label={`Remove ${name.name}`}
                        variant="ghost"
                        size="sm"
                        disabled={locked()}
                        onPress={() => void save(names().filter((other) => other.name !== name.name || other.port !== name.port))}
                      />
                    </Inline>
                  </TableCell>
                </TableRow>
              )}
            </For>
          </Table>
        </Show>

        <Show when={fixes().unresolved.length}>
          <Alert tone="warn" title={`Not pointing at this machine: ${fixes().unresolved.join(', ')}`}>
            <Stack gap="inline">
              <Text wrap>{mac() ? 'Update the hosts file, or add these lines yourself.' : `Add these lines to ${hostsFile()} as an administrator.`}</Text>
              <CodeBlock copy size="sm">{fixes().unresolved.map(hostsLine).join('\n')}</CodeBlock>
              <Show when={mac()}>
                <Inline>
                  <Button size="sm" variant="solid" busy={busy('hosts')} disabled={locked()} tip="macOS asks for your password" onPress={updateHosts}>
                    Update hosts file
                  </Button>
                </Inline>
              </Show>
            </Stack>
          </Alert>
        </Show>

        <Show when={fixes().closedPorts.length}>
          <Alert tone="warn" title={`Nothing answers on port ${fixes().closedPorts.join(', ')}`}>
            <Text wrap>Connect to its tunnel above, and check the host shares the port.</Text>
          </Alert>
        </Show>

        <For each={fixes().trust}>
          {(group) => (
            <Alert tone="warn" title={`Certificate not trusted: ${group.names.map((name) => nameLabel(name.name, name.port)).join(', ')}`}>
              <TrustOffer cert={group.cert} busy={busy('trust')} disabled={locked()} onTrust={() => trust(group.names[0]!, group.cert.sha256)} />
            </Alert>
          )}
        </For>
        <For each={fixes().untrusted}>
          {(item) => (
            <Alert tone="warn" title={`Certificate not trusted: ${item.label}`}>
              <Text wrap>{`${item.text}. Add the certificate that signed it to this machine's trusted certificates.`}</Text>
            </Alert>
          )}
        </For>

        <Show when={checkError() ?? failure('names')}>{(text) => <Alert tone="danger">{text()}</Alert>}</Show>

        <Show when={trusted().length}>
          <Stack gap="inline">
            <Text emphasis="eyebrow">Trusted by Dev tunnels</Text>
            <For each={trusted()}>
              {(cert) => (
                <Inline spread>
                  <Text wrap>{certificateText(cert)}</Text>
                  <ConfirmButton
                    size="xs"
                    variant="ghost"
                    tone="danger"
                    confirmLabel="Stop trusting?"
                    tip="macOS asks for your password"
                    disabled={locked()}
                    onConfirm={() => void act('untrust', () => api.del<State>(`${TRUST_PATH}/${cert.sha256}`))}
                  >
                    {busy('untrust') ? 'Removing…' : 'Stop trusting'}
                  </ConfirmButton>
                </Inline>
              )}
            </For>
          </Stack>
        </Show>

        <Inline>
          <Input label="Host name" placeholder="app.example.test or app.example.test:5100" value={entry()} onChange={setEntry} onSubmit={() => void add()} width="full" />
          <Button busy={busy('save')} disabled={locked()} onPress={() => void add()}>
            Add
          </Button>
          <Show when={names().length}>
            <Button busy={checking()} disabled={checking()} onPress={() => void runChecks()}>
              Check again
            </Button>
          </Show>
          <Show when={mac() && !fixes().unresolved.length}>
            <Button variant="ghost" busy={busy('hosts')} disabled={locked()} tip="Also takes out names you removed. macOS asks for your password." onPress={updateHosts}>
              Update hosts file
            </Button>
          </Show>
        </Inline>
        <Show when={entryError()}>{(text) => <Text tone="danger">{text()}</Text>}</Show>
      </Stack>
    </SettingsSection>
  )
}

function CheckDot(props: { check: Check }) {
  return (
    <Show when={props.check.text} fallback={<Text tone="muted">-</Text>}>
      <StatusDot tone={checkTone(props.check)} label={props.check.text} tip={props.check.text} />
    </Show>
  )
}

/** What trusting means for this certificate, said before macOS asks for the password. */
function TrustOffer(props: { cert: Certificate; busy: boolean; disabled: boolean; onTrust: () => void }) {
  return (
    <Stack gap="inline">
      <Text wrap>{`It's ${certificateText(props.cert)}. Trusting it lets anyone with its private key pose as those sites to this Mac, so stop trusting it when you're done.`}</Text>
      <Show when={props.cert.authority}>
        <Text wrap tone="danger">It's a certificate authority, so this Mac would trust any site it signs for.</Text>
      </Show>
      <Inline>
        <ConfirmButton size="sm" confirmLabel="Trust it?" tip="Adds it to your login keychain. macOS asks for your password." disabled={props.disabled} onConfirm={props.onTrust}>
          {props.busy ? 'Trusting…' : 'Trust this certificate'}
        </ConfirmButton>
      </Inline>
    </Stack>
  )
}
