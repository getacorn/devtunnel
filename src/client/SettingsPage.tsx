import { createSignal, Match, onCleanup, Show, Switch } from 'solid-js'
import type { AcornBridge } from 'acorn-plugin-sdk'
import { Alert, Button, CodeBlock, ConfirmButton, Inline, SettingsSection, Spinner, Stack, Text } from 'acorn-plugin-sdk/remote'
import { CHANGED_CHANNEL, LOGIN_PATH, LOGOUT_PATH, REFRESH_PATH, STATE_PATH, type State } from '../wire.ts'
import { ConnectSection } from './ConnectSection.tsx'
import { HostSection } from './HostSection.tsx'
import { message } from './model.ts'
import { NamesSection } from './NamesSection.tsx'

// Settings > Machines > Dev tunnels, for the Node picked in Settings. The node half owns devtunnel
// and its processes; this page reads its state and asks. Each Node is set up on its own: share from
// one, connect from another.

export type Model = {
  bridge: AcornBridge
  state: () => State | null
  busy: () => boolean
  /** Runs a call that answers the new state, and shows its failure. */
  ask: (work: () => Promise<State>) => Promise<void>
}

export function SettingsPage(props: { bridge: AcornBridge }) {
  const [state, setState] = createSignal<State | null>(null)
  const [failure, setFailure] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const api = props.bridge.api

  const ask = async (work: () => Promise<State>) => {
    setFailure(null)
    setBusy(true)
    try {
      setState(await work())
    } catch (error) {
      setFailure(message(error))
    } finally {
      setBusy(false)
    }
  }
  // A frame from the node half re-reads quietly, so the buttons don't flicker while a tunnel talks.
  const reread = () => void api.get<State>(STATE_PATH).then(setState, (error) => setFailure(message(error)))
  void ask(() => api.get<State>(STATE_PATH))
  onCleanup(props.bridge.events.on(CHANGED_CHANNEL, reread))

  const model: Model = { bridge: props.bridge, state, busy, ask }
  const install = () => {
    const cli = state()?.cli
    return cli && !cli.installed ? cli.install : null
  }
  const version = () => {
    const cli = state()?.cli
    return cli?.installed ? cli.version : ''
  }
  const signingIn = () => {
    const account = state()?.account
    return account?.state === 'signing-in' ? account : null
  }
  const signedInAs = () => {
    const account = state()?.account
    return account?.state === 'signed-in' ? account.label : null
  }
  const login = (provider: 'github' | 'microsoft') => void ask(() => api.post<State>(LOGIN_PATH, { provider }))

  return (
    <>
      <SettingsSection
        id="account"
        label="Sign-in"
        description="Dev tunnels is Microsoft's tunnel service. Both Nodes sign in to the same Microsoft or GitHub account, and only that account can reach the tunnels made here."
      >
        <Stack gap="row">
          <Show when={failure()}>{(text) => <Alert tone="danger">{text()}</Alert>}</Show>
          <Switch fallback={<Spinner />}>
            <Match when={install()}>
              {(command) => (
                <Stack gap="row">
                  <Alert tone="warn" title="devtunnel isn't installed on this Node">
                    <Text wrap>Install Microsoft's devtunnel command on this machine, then check again.</Text>
                  </Alert>
                  <CodeBlock copy size="sm">{command()}</CodeBlock>
                  <Inline>
                    <Button busy={busy()} onPress={() => void ask(() => api.post<State>(REFRESH_PATH))}>
                      Check again
                    </Button>
                  </Inline>
                </Stack>
              )}
            </Match>
            <Match when={signingIn()}>
              {(prompt) => (
                <Show when={prompt().code && prompt().url} fallback={<Inline><Spinner /><Text tone="muted">Starting the sign-in…</Text></Inline>}>
                  <Stack gap="row">
                    <Text wrap>{`Open ${prompt().url} on any device and enter this code. This page moves on once you're signed in.`}</Text>
                    <CodeBlock copy size="sm">{prompt().code ?? ''}</CodeBlock>
                    <Inline>
                      <Button variant="solid" onPress={() => void props.bridge.ui.openUrl(prompt().url ?? '')}>
                        Open the sign-in page
                      </Button>
                      <Button variant="ghost" onPress={() => void ask(() => api.del<State>(LOGIN_PATH))}>
                        Cancel
                      </Button>
                    </Inline>
                  </Stack>
                </Show>
              )}
            </Match>
            <Match when={signedInAs()}>
              {(label) => (
                <Inline spread>
                  <Text>{`Signed in as ${label()}. devtunnel ${version()}.`}</Text>
                  <ConfirmButton
                    size="sm"
                    variant="outline"
                    confirmLabel="Sign out?"
                    tip="Stops every tunnel this Node hosts or connects to"
                    disabled={busy()}
                    onConfirm={() => void ask(() => api.post<State>(LOGOUT_PATH))}
                  >
                    Sign out
                  </ConfirmButton>
                </Inline>
              )}
            </Match>
            <Match when={state()}>
              <Inline>
                <Button variant="solid" disabled={busy()} onPress={() => login('github')}>
                  Sign in with GitHub
                </Button>
                <Button disabled={busy()} onPress={() => login('microsoft')}>
                  Sign in with Microsoft
                </Button>
              </Inline>
            </Match>
          </Switch>
        </Stack>
      </SettingsSection>

      <HostSection model={model} signedIn={signedInAs() !== null} />
      <ConnectSection model={model} signedIn={signedInAs() !== null} />
      <NamesSection model={model} />
    </>
  )
}
