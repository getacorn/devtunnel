import { createSignal, For, onMount, Show } from 'solid-js'
import {
  Alert,
  Button,
  CodeBlock,
  IconButton,
  Inline,
  Input,
  SettingsSection,
  Stack,
  StatusDot,
  Table,
  TableCell,
  TableHead,
  TableRow,
  Text,
} from 'acorn-plugin-sdk/remote'
import { CHECKS_PATH, NAMES_PATH, type Check, type HostName, type HostNameCheck, type State } from '../wire.ts'
import { checkTone, hostsLine, message, openable, parseHostName, siteUrl } from './model.ts'
import type { Model } from './SettingsPage.tsx'

// Host names: the names a browser on this machine should reach through a connection, each with four
// checks and the fix for whichever fails. The plugin never edits the hosts file or the trust store;
// both need an administrator, and a copied line is easy to check and to undo.

const CHECKS: { key: 'resolves' | 'portOpen' | 'certificate' | 'app'; label: string }[] = [
  { key: 'resolves', label: 'Points here' },
  { key: 'portOpen', label: 'Port open' },
  { key: 'certificate', label: 'Certificate' },
  { key: 'app', label: 'App' },
]

export function NamesSection(props: { model: Model }) {
  const { api } = props.model.bridge
  const [entry, setEntry] = createSignal('')
  const [entryError, setEntryError] = createSignal<string | null>(null)
  const [checks, setChecks] = createSignal<HostNameCheck[]>([])
  const [checking, setChecking] = createSignal(false)
  const [checkError, setCheckError] = createSignal<string | null>(null)

  const names = () => props.model.state()?.hostNames ?? []
  const hostsFile = () => props.model.state()?.hostsFile ?? '/etc/hosts'
  const resultFor = (name: HostName) => checks().find((check) => check.name === name.name && check.port === name.port)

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

  const save = (next: HostName[]) => props.model.ask(() => api.put<State>(NAMES_PATH, { names: next })).then(runChecks)
  const add = () => {
    const parsed = parseHostName(entry())
    if (!parsed) return setEntryError('Type a host name, with :port when it isn’t 443.')
    setEntryError(null)
    setEntry('')
    void save([...names(), parsed])
  }

  return (
    <SettingsSection
      id="names"
      label="Host names"
      description="The names you open in a browser on this machine. Each one has to point at 127.0.0.1, reach a forwarded port, and show a certificate this machine trusts."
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
                    <Text emphasis="mono">{name.port === 443 ? name.name : `${name.name}:${name.port}`}</Text>
                  </TableCell>
                  <For each={CHECKS}>
                    {(check) => (
                      <TableCell>
                        <Show when={resultFor(name)} fallback={<Text tone="muted">-</Text>}>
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
                        onPress={() => void save(names().filter((other) => other.name !== name.name || other.port !== name.port))}
                      />
                    </Inline>
                  </TableCell>
                </TableRow>
              )}
            </For>
          </Table>
        </Show>

        <For each={checks()}>{(check) => <Fixes check={check} hostsFile={hostsFile()} />}</For>
        <Show when={checkError()}>{(text) => <Alert tone="danger">{text()}</Alert>}</Show>

        <Inline>
          <Input label="Host name" placeholder="app.example.test or app.example.test:5100" value={entry()} onChange={setEntry} onSubmit={add} width="full" />
          <Button onPress={add}>Add</Button>
          <Show when={names().length}>
            <Button busy={checking()} onPress={() => void runChecks()}>
              Check again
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

/** The fix for each failed check on one name, in the order they need doing. */
function Fixes(props: { check: HostNameCheck; hostsFile: string }) {
  const label = () => (props.check.port === 443 ? props.check.name : `${props.check.name}:${props.check.port}`)
  return (
    <>
      <Show when={props.check.resolves.ok === false}>
        <Alert tone="warn" title={`${label()} doesn't point at this machine`}>
          <Stack gap="inline">
            <Text wrap>{`Add this line to ${props.hostsFile} as an administrator, then check again:`}</Text>
            <CodeBlock copy size="sm">{hostsLine(props.check.name)}</CodeBlock>
          </Stack>
        </Alert>
      </Show>
      <Show when={props.check.resolves.ok !== false && props.check.portOpen.ok === false}>
        <Alert tone="warn" title={`Nothing answers on port ${props.check.port}`}>
          <Text wrap>Connect to the tunnel above, and make sure the Node hosting it shares this port.</Text>
        </Alert>
      </Show>
      <Show when={props.check.certificate.ok === false}>
        <Alert tone="warn" title={`This machine doesn't trust ${label()}'s certificate`}>
          <Text wrap>
            {`${props.check.certificate.text}. Export the certificate that signed it from the Node running the app, and add it to this machine's trusted certificates. On a Mac, open it in Keychain Access and set it to Always Trust.`}
          </Text>
        </Alert>
      </Show>
    </>
  )
}
