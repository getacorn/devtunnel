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
  Spinner,
  Stack,
  Text,
} from 'acorn-plugin-sdk/remote'
import { HOST_PATH, TUNNELS_PATH, type Run, type State, type Tunnel } from '../wire.ts'
import { parsePorts, STATUS_LABEL, STATUS_TONE, WIDE_PORTS } from './model.ts'
import type { Model } from './SettingsPage.tsx'

// Share from this Node: make a private tunnel, name its ports, and host it. Tunnels belong to the
// account, so every signed-in Node lists the ones Acorn made, wherever they're hosted. Tunnels made
// outside Acorn are named but left alone.

const STOPPED: Omit<Run, 'tunnelId'> = { status: 'stopped', error: null, autostart: false, log: [] }

export function HostSection(props: { model: Model }) {
  const { api } = props.model.bridge
  const { pending, ask, failure } = props.model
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
    void ask('create', () => api.post<State>(TUNNELS_PATH, { id, ports: list })).then((ok) => {
      if (!ok) return
      setName('')
      setPorts('')
    })
  }

  return (
    <SettingsSection
      id="host"
      label="Share from this Node"
      description="Share ports from this Node through a private tunnel. Only your account can connect."
    >
      <Show when={signedIn(props.model)} fallback={<NotYet model={props.model} />}>
        <Stack gap="row">
          <Show when={props.model.state()?.tunnelsError}>{(text) => <Alert tone="warn">{text()}</Alert>}</Show>
          <For each={managed()}>{(tunnel) => <TunnelCard model={props.model} tunnel={tunnel} run={run(tunnel.id)} />}</For>

          <Text emphasis="eyebrow">New tunnel</Text>
          <Inline>
            <Input label="Name" placeholder="my-app" value={name()} onChange={setName} onSubmit={create} />
            <Input label="Ports" placeholder="443, 5100" value={ports()} onChange={setPorts} onSubmit={create} />
            <Button variant="solid" busy={pending() === 'create'} disabled={pending() !== null} onPress={create}>
              Create
            </Button>
          </Inline>
          <Show when={formError() ?? failure('create')}>{(text) => <Text tone="danger">{text()}</Text>}</Show>

          <Show when={others().length}>
            <Text tone="muted" wrap>{`Not made in Acorn, so left alone: ${others().map((tunnel) => tunnel.id).join(', ')}`}</Text>
          </Show>
        </Stack>
      </Show>
    </SettingsSection>
  )
}

/** Before the state arrives, a spinner. After, the reason there's nothing here. */
export function NotYet(props: { model: Model }) {
  return (
    <Show when={props.model.state()} fallback={<Spinner />}>
      <Text tone="muted">Sign in first.</Text>
    </Show>
  )
}

export const signedIn = (model: Model) => model.state()?.account.state === 'signed-in'

function TunnelCard(props: { model: Model; tunnel: Tunnel; run: Run }) {
  const { api } = props.model.bridge
  const { pending, ask, failure } = props.model
  const [port, setPort] = createSignal('')
  const id = () => encodeURIComponent(props.tunnel.id)
  const key = (action: string) => `host:${props.tunnel.id}:${action}`
  const busy = (action: string) => pending() === key(action)
  const live = () => props.run.status === 'starting' || props.run.status === 'running'
  const elsewhere = () => !live() && props.tunnel.hosted
  const wide = () => props.tunnel.ports.filter((entry) => WIDE_PORTS.has(entry))

  const addPort = () => {
    const list = parsePorts(port())
    if (!list || list.length !== 1) return
    void ask(key('port'), () => api.post<State>(`${TUNNELS_PATH}/${id()}/ports`, { port: list[0] })).then((ok) => ok && setPort(''))
  }

  return (
    <Card pad="sm" stripe={props.run.status === 'failed' ? 'danger' : live() ? 'ok' : undefined}>
      <Stack gap="row">
        <Inline spread>
          <Inline>
            <Text emphasis="strong">{props.tunnel.id}</Text>
            <Show when={props.run.status !== 'stopped'}>
              <Badge tone={STATUS_TONE[props.run.status]} shape="pill" size="xs">
                {STATUS_LABEL[props.run.status]}
              </Badge>
            </Show>
            <Show when={elsewhere()}>
              <Badge shape="pill" size="xs">
                Hosted elsewhere
              </Badge>
            </Show>
          </Inline>
          <Inline>
            <Show
              when={live()}
              fallback={
                <Button
                  size="sm"
                  variant="solid"
                  busy={busy('start')}
                  disabled={pending() !== null || props.tunnel.ports.length === 0 || elsewhere()}
                  tip={elsewhere() ? 'Another machine hosts this tunnel' : undefined}
                  onPress={() => void ask(key('start'), () => api.post<State>(`${HOST_PATH}/${id()}`))}
                >
                  Start
                </Button>
              }
            >
              <Button size="sm" busy={busy('stop')} disabled={pending() !== null} onPress={() => void ask(key('stop'), () => api.del<State>(`${HOST_PATH}/${id()}`))}>
                Stop
              </Button>
            </Show>
            <ConfirmButton
              size="sm"
              variant="ghost"
              tone="danger"
              confirmLabel="Delete it?"
              tip="Deletes it from your account, for every Node"
              disabled={pending() !== null}
              onConfirm={() => void ask(key('delete'), () => api.del<State>(`${TUNNELS_PATH}/${id()}`))}
            >
              Delete
            </ConfirmButton>
          </Inline>
        </Inline>

        <Inline>
          <For each={props.tunnel.ports} fallback={<Text tone="muted">No ports yet</Text>}>
            {(entry) => (
              <Inline>
                <Badge size="sm">{String(entry)}</Badge>
                <IconButton
                  icon="x"
                  label={`Remove port ${entry}`}
                  variant="ghost"
                  size="sm"
                  disabled={pending() !== null}
                  onPress={() => void ask(key('port'), () => api.del<State>(`${TUNNELS_PATH}/${id()}/ports/${entry}`))}
                />
              </Inline>
            )}
          </For>
        </Inline>
        <Inline>
          <Input label="Add a port" placeholder="5100" value={port()} onChange={setPort} onSubmit={addPort} />
          <Button size="sm" busy={busy('port')} disabled={pending() !== null} onPress={addPort}>
            Add
          </Button>
        </Inline>
        <Show when={wide().length}>
          <Alert tone="warn">
            <Text wrap>{`Port ${wide().join(' and ')} shares this Node's whole web server, not one app.`}</Text>
          </Alert>
        </Show>

        <Checkbox
          size="sm"
          label="Start with this Node"
          checked={props.run.autostart}
          disabled={pending() !== null}
          onChange={(on: boolean) => void ask(key('autostart'), () => api.put<State>(`${HOST_PATH}/${id()}/autostart`, { on }))}
        />
        <Show when={failure(`host:${props.tunnel.id}:`) ?? props.run.error}>{(text) => <Alert tone="danger">{text()}</Alert>}</Show>
        <Show when={props.run.log.length}>
          <Fold label="Log" level="sub" defaultOpen={props.run.status === 'failed'}>
            <Log lines={props.run.log} follow={live()} ariaLabel={`devtunnel host ${props.tunnel.id}`} />
          </Fold>
        </Show>
      </Stack>
    </Card>
  )
}
