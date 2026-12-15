import { For, Show } from 'solid-js'
import { Alert, Badge, Button, Card, Checkbox, Fold, Inline, Log, SettingsSection, Stack, Text } from 'acorn-plugin-sdk/remote'
import { CONNECT_PATH, type Connection, type State, type Tunnel } from '../wire.ts'
import { forwardText, misplaced, STATUS_LABEL, STATUS_TONE } from './model.ts'
import { NotYet, signedIn } from './HostSection.tsx'
import type { Model } from './SettingsPage.tsx'

// Connect from this Node: pick any tunnel the account can see, and its ports appear on this
// machine's 127.0.0.1. On a Mac, a port under 1024 is bridged, because macOS keeps those from
// ordinary users on 127.0.0.1.

const STOPPED: Omit<Connection, 'tunnelId'> = { status: 'stopped', error: null, autostart: false, log: [], forwards: [] }

export function ConnectSection(props: { model: Model }) {
  // Not the ones this Node hosts: their ports are already here.
  const ids = () => {
    const state = props.model.state()
    const hostedHere = new Set((state?.hosting ?? []).filter((run) => run.status !== 'stopped' && run.status !== 'failed').map((run) => run.tunnelId))
    const all = new Set([...(state?.tunnels ?? []).map((tunnel) => tunnel.id), ...(state?.connections ?? []).map((entry) => entry.tunnelId)])
    return [...all].filter((id) => !hostedHere.has(id)).sort()
  }
  const tunnel = (id: string) => props.model.state()?.tunnels.find((entry) => entry.id === id)
  const connection = (id: string): Connection =>
    props.model.state()?.connections.find((entry) => entry.tunnelId === id) ?? { tunnelId: id, ...STOPPED }

  return (
    <SettingsSection
      id="connect"
      label="Connect from this Node"
      description="Bring a tunnel's ports to 127.0.0.1 on this machine."
    >
      <Show when={signedIn(props.model)} fallback={<NotYet model={props.model} />}>
        <Stack gap="row">
          <For each={ids()} fallback={<Text tone="muted">No tunnels to connect to. Share one from the Node that runs the app.</Text>}>
            {(id) => <ConnectionCard model={props.model} connection={connection(id)} tunnel={tunnel(id)} />}
          </For>
        </Stack>
      </Show>
    </SettingsSection>
  )
}

function ConnectionCard(props: { model: Model; connection: Connection; tunnel: Tunnel | undefined }) {
  const { api } = props.model.bridge
  const { pending, ask, failure } = props.model
  const id = () => encodeURIComponent(props.connection.tunnelId)
  const key = (action: string) => `connect:${props.connection.tunnelId}:${action}`
  const live = () => props.connection.status === 'starting' || props.connection.status === 'running'
  const moved = () => props.connection.forwards.filter(misplaced)

  return (
    <Card pad="sm" stripe={props.connection.status === 'failed' ? 'danger' : live() ? 'ok' : undefined}>
      <Stack gap="row">
        <Inline spread>
          <Inline>
            <Text emphasis="strong">{props.connection.tunnelId}</Text>
            <Show when={props.connection.status !== 'stopped'}>
              <Badge tone={STATUS_TONE[props.connection.status]} shape="pill" size="xs">
                {STATUS_LABEL[props.connection.status]}
              </Badge>
            </Show>
            <Show when={!live() && props.tunnel && !props.tunnel.hosted}>
              <Text tone="muted">Not hosted right now</Text>
            </Show>
          </Inline>
          <Show
            when={live()}
            fallback={
              <Button
                size="sm"
                variant="solid"
                busy={pending() === key('connect')}
                disabled={pending() !== null}
                onPress={() => void ask(key('connect'), () => api.post<State>(`${CONNECT_PATH}/${id()}`))}
              >
                Connect
              </Button>
            }
          >
            <Button
              size="sm"
              busy={pending() === key('disconnect')}
              disabled={pending() !== null}
              onPress={() => void ask(key('disconnect'), () => api.del<State>(`${CONNECT_PATH}/${id()}`))}
            >
              Disconnect
            </Button>
          </Show>
        </Inline>

        <Show when={props.connection.forwards.length}>
          <For each={props.connection.forwards}>{(forward) => <Text emphasis="mono">{forwardText(forward)}</Text>}</For>
        </Show>
        <Show when={moved().length}>
          <Alert tone="warn">
            <Text wrap>
              {`Port ${moved().map((forward) => forward.remotePort).join(', ')} is in use here, so it landed on another port. Links that name it won't work until it's free.`}
            </Text>
          </Alert>
        </Show>

        <Checkbox
          size="sm"
          label="Connect when this Node starts"
          checked={props.connection.autostart}
          disabled={pending() !== null}
          onChange={(on: boolean) => void ask(key('autostart'), () => api.put<State>(`${CONNECT_PATH}/${id()}/autostart`, { on }))}
        />
        <Show when={failure(`connect:${props.connection.tunnelId}:`) ?? props.connection.error}>{(text) => <Alert tone="danger">{text()}</Alert>}</Show>
        <Show when={props.connection.log.length}>
          <Fold label="Log" level="sub" defaultOpen={props.connection.status === 'failed'}>
            <Log lines={props.connection.log} follow={live()} ariaLabel={`devtunnel connect ${props.connection.tunnelId}`} />
          </Fold>
        </Show>
      </Stack>
    </Card>
  )
}
