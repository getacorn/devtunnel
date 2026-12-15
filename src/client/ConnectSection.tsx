import { For, Show } from 'solid-js'
import { Alert, Badge, Button, Card, Checkbox, Fold, Inline, Log, SettingsSection, Stack, Text } from 'acorn-plugin-sdk/remote'
import { CONNECT_PATH, type Connection, type State } from '../wire.ts'
import { forwardText, misplaced, STATUS_LABEL, STATUS_TONE } from './model.ts'
import type { Model } from './SettingsPage.tsx'

// Connect from this Node: pick any tunnel the account can see, and its ports appear on this
// machine's 127.0.0.1. On a Mac, a port under 1024 is bridged, because macOS keeps those from
// ordinary users on 127.0.0.1.

const STOPPED: Omit<Connection, 'tunnelId'> = { status: 'stopped', error: null, autostart: false, log: [], forwards: [] }

export function ConnectSection(props: { model: Model; signedIn: boolean }) {
  const ids = () => {
    const state = props.model.state()
    const all = new Set([...(state?.tunnels ?? []).map((tunnel) => tunnel.id), ...(state?.connections ?? []).map((entry) => entry.tunnelId)])
    return [...all].sort()
  }
  const connection = (id: string): Connection =>
    props.model.state()?.connections.find((entry) => entry.tunnelId === id) ?? { tunnelId: id, ...STOPPED }

  return (
    <SettingsSection
      id="connect"
      label="Connect from this Node"
      description="Connect to a tunnel another Node hosts. Its ports appear on this machine at 127.0.0.1, under the same numbers where the system allows it."
    >
      <Show when={props.signedIn} fallback={<Text tone="muted">Sign in first.</Text>}>
        <Stack gap="row">
          <For each={ids()} fallback={<Text tone="muted">No tunnels on this account yet. Make one on the Node that runs the app.</Text>}>
            {(id) => <ConnectionCard model={props.model} connection={connection(id)} />}
          </For>
        </Stack>
      </Show>
    </SettingsSection>
  )
}

function ConnectionCard(props: { model: Model; connection: Connection }) {
  const { api } = props.model.bridge
  const ask = props.model.ask
  const id = () => encodeURIComponent(props.connection.tunnelId)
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
          </Inline>
          <Show
            when={live()}
            fallback={
              <Button size="sm" variant="solid" disabled={props.model.busy()} onPress={() => void ask(() => api.post<State>(`${CONNECT_PATH}/${id()}`))}>
                Connect
              </Button>
            }
          >
            <Button size="sm" onPress={() => void ask(() => api.del<State>(`${CONNECT_PATH}/${id()}`))}>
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
              {`${moved().map((forward) => forward.remotePort).join(', ')} landed on another port here, because something on this machine already uses it. Links that name the port won't reach it until that's free.`}
            </Text>
          </Alert>
        </Show>

        <Checkbox
          size="sm"
          label="Connect when this Node starts"
          checked={props.connection.autostart}
          onChange={(on: boolean) => void ask(() => api.put<State>(`${CONNECT_PATH}/${id()}/autostart`, { on }))}
        />
        <Show when={props.connection.error}>{(text) => <Alert tone="danger">{text()}</Alert>}</Show>
        <Show when={props.connection.log.length}>
          <Fold label="Log" level="sub" defaultOpen={props.connection.status === 'failed'}>
            <Log lines={props.connection.log} follow={live()} ariaLabel={`devtunnel connect ${props.connection.tunnelId}`} />
          </Fold>
        </Show>
      </Stack>
    </Card>
  )
}
