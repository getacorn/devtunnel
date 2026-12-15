import { createSignal, For, Show } from 'solid-js'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmButton,
  Fold,
  IconButton,
  Inline,
  Input,
  Log,
  SettingsSection,
  Stack,
  Text,
} from 'acorn-plugin-sdk/remote'
import { HOST_PATH, TUNNELS_PATH, type Run, type State, type Tunnel } from '../wire.ts'
import { parsePorts, STATUS_LABEL, STATUS_TONE, WIDE_PORTS } from './model.ts'
import type { Model } from './SettingsPage.tsx'

// Share from this Node: make a private tunnel, name its ports, and host it. Only tunnels made here
// can be changed here; the rest of the account's tunnels are listed so nothing is a surprise.

const STOPPED: Omit<Run, 'tunnelId'> = { status: 'stopped', error: null, autostart: false, log: [] }

export function HostSection(props: { model: Model; signedIn: boolean }) {
  const { api } = props.model.bridge
  const [name, setName] = createSignal('')
  const [ports, setPorts] = createSignal('')
  const [formError, setFormError] = createSignal<string | null>(null)

  const tunnels = () => props.model.state()?.tunnels ?? []
  const managed = () => tunnels().filter((tunnel) => tunnel.managed)
  const others = () => tunnels().filter((tunnel) => !tunnel.managed)
  const run = (id: string): Run => props.model.state()?.hosting.find((entry) => entry.tunnelId === id) ?? { tunnelId: id, ...STOPPED }

  const create = () => {
    const id = name().trim().toLowerCase()
    const list = parsePorts(ports())
    if (!/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(id)) return setFormError('Use 3 to 60 lowercase letters, digits and dashes.')
    if (!list) return setFormError('Ports are numbers from 1 to 65535, split by commas or spaces.')
    setFormError(null)
    void props.model.ask(() => api.post<State>(TUNNELS_PATH, { id, ports: list })).then(() => {
      setName('')
      setPorts('')
    })
  }

  return (
    <SettingsSection
      id="host"
      label="Share from this Node"
      description="Host a private tunnel on this Node, so another machine signed in to the same account can reach its ports."
    >
      <Show when={props.signedIn} fallback={<Text tone="muted">Sign in first.</Text>}>
        <Stack gap="row">
          <Show when={props.model.state()?.tunnelsError}>{(text) => <Alert tone="warn">{text()}</Alert>}</Show>
          <For each={managed()}>{(tunnel) => <TunnelCard model={props.model} tunnel={tunnel} run={run(tunnel.id)} />}</For>

          <Text emphasis="eyebrow">New tunnel</Text>
          <Inline>
            <Input label="Name" placeholder="my-app" value={name()} onChange={setName} onSubmit={create} />
            <Input label="Ports" placeholder="443, 5100" value={ports()} onChange={setPorts} onSubmit={create} />
            <Button variant="solid" disabled={props.model.busy()} onPress={create}>
              Create
            </Button>
          </Inline>
          <Show when={formError()}>{(text) => <Text tone="danger">{text()}</Text>}</Show>

          <Show when={others().length}>
            <Text tone="muted" wrap>{`Made elsewhere, so left alone here: ${others().map((tunnel) => tunnel.id).join(', ')}.`}</Text>
          </Show>
        </Stack>
      </Show>
    </SettingsSection>
  )
}

function TunnelCard(props: { model: Model; tunnel: Tunnel; run: Run }) {
  const { api } = props.model.bridge
  const [port, setPort] = createSignal('')
  const id = () => encodeURIComponent(props.tunnel.id)
  const live = () => props.run.status === 'starting' || props.run.status === 'running'
  const wide = () => props.tunnel.ports.filter((entry) => WIDE_PORTS.has(entry))
  const ask = props.model.ask

  const addPort = () => {
    const list = parsePorts(port())
    if (!list || list.length !== 1) return
    setPort('')
    void ask(() => api.post<State>(`${TUNNELS_PATH}/${id()}/ports`, { port: list[0] }))
  }

  return (
    <Card pad="sm" stripe={props.run.status === 'failed' ? 'danger' : live() ? 'ok' : undefined}>
      <Stack gap="row">
        <Inline spread>
          <Inline>
            <Text emphasis="strong">{props.tunnel.id}</Text>
            <Badge tone={STATUS_TONE[props.run.status]} shape="pill" size="xs">
              {STATUS_LABEL[props.run.status]}
            </Badge>
          </Inline>
          <Inline>
            <Show
              when={live()}
              fallback={
                <Button size="sm" variant="solid" disabled={props.model.busy() || props.tunnel.ports.length === 0} onPress={() => void ask(() => api.post<State>(`${HOST_PATH}/${id()}`))}>
                  Start
                </Button>
              }
            >
              <Button size="sm" onPress={() => void ask(() => api.del<State>(`${HOST_PATH}/${id()}`))}>
                Stop
              </Button>
            </Show>
            <ConfirmButton
              size="sm"
              variant="ghost"
              tone="danger"
              confirmLabel="Delete it?"
              tip="Removes the tunnel from Microsoft's service too"
              disabled={props.model.busy()}
              onConfirm={() => void ask(() => api.del<State>(`${TUNNELS_PATH}/${id()}`))}
            >
              Delete
            </ConfirmButton>
          </Inline>
        </Inline>

        <Text tone="muted">Private: only your account can connect.</Text>

        <Inline>
          <For each={props.tunnel.ports} fallback={<Text tone="muted">No ports yet. Add one to start hosting.</Text>}>
            {(entry) => (
              <Inline>
                <Badge size="sm">{String(entry)}</Badge>
                <IconButton
                  icon="x"
                  label={`Remove port ${entry}`}
                  variant="ghost"
                  size="sm"
                  disabled={props.model.busy()}
                  onPress={() => void ask(() => api.del<State>(`${TUNNELS_PATH}/${id()}/ports/${entry}`))}
                />
              </Inline>
            )}
          </For>
        </Inline>
        <Inline>
          <Input label="Add a port" placeholder="5100" value={port()} onChange={setPort} onSubmit={addPort} />
          <Button size="sm" disabled={props.model.busy()} onPress={addPort}>
            Add
          </Button>
        </Inline>
        <Show when={wide().length}>
          <Alert tone="warn">
            <Text wrap>{`Port ${wide().join(' and ')} shares this Node's whole web server, not one app, with anyone signed in to your account.`}</Text>
          </Alert>
        </Show>

        <Checkbox
          size="sm"
          label="Start with this Node"
          checked={props.run.autostart}
          onChange={(on: boolean) => void ask(() => api.put<State>(`${HOST_PATH}/${id()}/autostart`, { on }))}
        />
        <Show when={props.run.error}>{(text) => <Alert tone="danger">{text()}</Alert>}</Show>
        <Show when={props.run.log.length}>
          <Fold label="Log" level="sub" defaultOpen={props.run.status === 'failed'}>
            <Log lines={props.run.log} follow={live()} ariaLabel={`devtunnel host ${props.tunnel.id}`} />
          </Fold>
        </Show>
      </Stack>
    </Card>
  )
}
